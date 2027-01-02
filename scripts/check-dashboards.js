#!/usr/bin/env node
/*
 * Opens every tab of both dashboards in a headless browser, against the real
 * server and a fake TV, and fails on any script error.
 *
 * Unit tests run the server's code, not the pages': a function the page calls
 * that is gone, or an element it reaches for that has moved, shows only when
 * that tab opens in a browser. The server runs as in the start-up test
 * (test/mocks/boot-server.js), with LG's luna-send answered by
 * test/mocks/fake-luna-send.js, as a B8 answers.
 *
 * Needs Playwright and its Chromium, which CI installs for this job alone:
 *
 *   npm install --no-save playwright && npx playwright install chromium
 *   node scripts/check-dashboards.js
 *
 * BROWSER_CHANNEL=chrome uses an installed Chrome instead, with playwright-core
 * alone, as CI does: its runners have Chrome, which saves the download.
 *
 * CPU_SLOWDOWN=4 runs every page on a CPU slowed four times, as Chrome's
 * devtools can, to find a check that waits on time rather than on the page:
 * CI's runners, shared and slower, fail those now and then.
 *
 * A check that finds a problem runs once more on its own before the run fails.
 * One that passes the second time is reported as flaky, by name, and does not
 * fail the run; one that fails twice does.
 */
'use strict';
const child = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require('playwright-core').chromium; }

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'server', 'assets');

// The tabs as each page declares them, so a new tab is opened without editing this.
function webTabs() {
  const src = fs.readFileSync(path.join(ASSETS, 'ui', 'tabs.js'), 'utf8');
  const block = src.slice(src.indexOf('const TABS = {'), src.indexOf('};', src.indexOf('const TABS = {')));
  return [...block.matchAll(/^\s*(\w+):\s*'/gm)].map(m => m[1]);
}
function tvTabs() {
  const src = fs.readFileSync(path.join(ASSETS, 'dashboard.html'), 'utf8');
  const block = src.slice(src.indexOf('var TABS = ['), src.indexOf('];', src.indexOf('var TABS = [')));
  return [...block.matchAll(/\{\s*key:\s*'(\w+)'/g)].map(m => m[1]);
}

function freePort() {
  return new Promise(resolve => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function answers(port) {
  return new Promise(resolve => {
    http.get({ host: '127.0.0.1', port, path: '/api/stats' }, res => { res.resume(); resolve(res.statusCode === 200); })
      .on('error', () => resolve(false));
  });
}


/*
 * Waits for what should happen, up to a few seconds, rather than a fixed time:
 * replies arrive in real time, after a faked clock has moved on, and a slow CI
 * runner can take longer than a wait that is enough on a laptop.
 */
async function waitUntil(page, ready, ms = 4000) {
  const until = Date.now() + ms;
  while (!(await ready()) && Date.now() < until) await page.waitForTimeout(20);
  return ready();
}

async function startServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glasshouse-dashboards-'));
  const files = require(path.join(ROOT, 'test', 'mocks', 'mock-env')).createMockEnv().files;
  for (const f of Object.keys(files)) {
    if (files[f] === null) continue;
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), files[f]);
  }
  for (const d of ['var/run', 'var/luna/preferences', 'var/lib/tvweb']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'var/luna/preferences/paneltype_oled'), '');
  const port = await freePort();
  const cfg = path.join(root, 'var/lib/tvweb/config.json');
  // Installing from a file is allowed here, as it would be with the TV's remote.
  fs.writeFileSync(cfg, JSON.stringify({ port, host: '127.0.0.1', apps: { sideload: true } }));
  const fake = path.join(ROOT, 'test', 'mocks', 'fake-luna-send.js');
  fs.chmodSync(fake, 0o755);
  // Each app the fake TV lists gets its folder, with an appinfo.json and an
  // icon, so the dashboards' icons load as on a TV instead of answering 404.
  const listed = JSON.parse(child.execFileSync(process.execPath,
    [fake, '-n', '1', 'luna://com.webos.applicationManager/listApps', '{}'],
    { encoding: 'utf8', env: Object.assign({}, process.env, { FAKE_LUNA_CHAOS: '' }) }));
  for (const app of listed.apps || []) {
    if (!app.folderPath) continue;
    const dir = path.join(root, app.folderPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'appinfo.json'), JSON.stringify({ id: app.id, title: app.title, icon: 'icon.png' }));
    fs.copyFileSync(path.join(ASSETS, 'dashboard-app/assets/icon80.png'), path.join(dir, 'icon.png'));
  }
  let out = '';
  const srv = child.spawn(process.execPath, [path.join(ROOT, 'test', 'mocks', 'boot-server.js'), '--config', cfg], {
    env: Object.assign({}, process.env, { FAKE_ROOT: root, TVWEB_LUNA_SEND: fake, FAKE_LAUNCH_GAP_MS: '0' })
  });
  srv.stdout.on('data', d => { out += d; });
  srv.stderr.on('data', d => { out += d; });
  process.on('exit', () => { try { srv.kill('SIGKILL'); } catch (e) {} fs.rmSync(root, { recursive: true, force: true }); });
  for (let i = 0; i < 60; i++) {
    if (await answers(port)) return { port, output: () => out };
    if (srv.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('the server did not start:\n' + out.slice(-3000));
}

/*
 * Done once each address the tab has asked for has answered once and no new
 * one has started for QUIET_MS - a tab's script runs when its data arrives,
 * which is where it breaks - or after MAX_MS, so a slow tab cannot hold the
 * run up. An address asked for again is the tab polling, which never stops:
 * counted, nearly every tab ran to MAX_MS.
 */
const QUIET_MS = 500, MAX_MS = 4000;

async function visit(browser, url, label, problems) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', e => problems.push(label + ': ' + e.message));
  // A failed request is reported with its address, which Chrome's console
  // line leaves out. Chrome, unlike the bundled browser, asks for a favicon
  // the server does not have. A 404 for an app's icon is the server saying the
  // app has none, which the page hides; the fake TV's installed apps have no
  // icon files, and the Apps tab asks for them only when its list arrives in
  // time.
  page.on('console', m => {
    if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) problems.push(label + ': console: ' + m.text());
  });
  page.on('response', r => {
    const expected = /\/favicon\.ico$/.test(r.url()) || (r.status() === 404 && /\/api\/apps\/icon\?/.test(r.url()));
    if (r.status() >= 400 && !expected) problems.push(label + ': ' + r.status() + ' for ' + r.url());
  });
  let open = 0, last = Date.now();
  const asked = new Set(), first = new Set();
  page.on('request', r => {
    if (asked.has(r.url())) return;
    asked.add(r.url());
    first.add(r);
    open++;
    last = Date.now();
  });
  const done = r => {
    if (!first.delete(r)) return;
    open = Math.max(0, open - 1);
    last = Date.now();
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  await page.goto(url, { waitUntil: 'load' });
  const until = Date.now() + MAX_MS;
  while (Date.now() < until && (open > 0 || Date.now() - last < QUIET_MS)) await page.waitForTimeout(100);
  await page.close();
}

// A few tabs at a time: each is its own page, so they cannot affect each other.
async function visitAll(browser, jobs, problems) {
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const j = jobs[next++];
      const once = (b, base, found) => visit(b, j.url, j.label, found);
      Object.defineProperty(once, 'name', { value: j.label });
      await runVisit(once, browser, null, problems);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
}

async function visitHomePicture(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home picture: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  const hdmi4 = { ok: true, range: 'hdr', mode: { display: 'HDR Filmmaker' }, light: 100, oled: true,
    signal: { width: 3840, height: 2160, hz: 24, chroma: 'YCbCr 4:4:4', bits: 10, hdr: 'hdr10' } };
  const netflix = { ok: true, range: 'dolbyHdr', mode: { display: 'Dolby Vision Cinema Bright' }, light: 100, oled: true,
    signal: { width: 3840, height: 2160, hz: 23.98, hdr: 'dolby_vision', played: true } };
  const asleep = { ok: true, range: null, mode: null, light: null, oled: true, signal: null };
  let source = { kind: 'input', port: 4, title: 'HDMI 4' };
  let releaseCatalogue = null, latePicture = null, holdPicture = false, pictureReads = 0;
  const topLine = {};
  const reply = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/catalogue')) {
      const body = { ok: true, layout, apps: [], devices: [], channels: [], sources: { channels: 0 },
        order: { app: ['lg-home'], dev: [], ch: [] } };
      if (!releaseCatalogue) {
        const snapshot = JSON.parse(JSON.stringify(body));
        releaseCatalogue = () => reply(route, snapshot);
        return;
      }
      return reply(route, body);
    }
    if (url.pathname.endsWith('/now')) return reply(route, source);
    if (url.pathname.endsWith('/picture')) {
      pictureReads++;
      const body = url.searchParams.get('kind') === 'app' ? netflix : url.searchParams.get('port') === '2' ? asleep : hdmi4;
      if (holdPicture) {
        holdPicture = false;
        latePicture = () => reply(route, body);
        return;
      }
      return reply(route, body);
    }
    return reply(route, Object.assign({ ok: true, build: 'one' }, url.pathname.endsWith('/beat') ? topLine : {}));
  });
  async function returned() {
    const catalogue = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    const now = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/now');
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await Promise.all([catalogue, now]);
    await page.waitForTimeout(100);
  }
  async function delayPicture() {
    latePicture = null;
    holdPicture = true;
    await page.clock.fastForward(15000);
    const until = Date.now() + 4000;
    while (!latePicture && Date.now() < until) await page.waitForTimeout(20);
    if (!latePicture) throw new Error('Home picture: no refresh to delay');
  }
  try {
    await page.clock.install();
    const firstNow = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/now');
    await page.goto(base + '/assets/home.html');
    await firstNow;
    await page.waitForTimeout(50);
    if (pictureReads) problems.push('Home picture: fetched a plate before the layout was known');
    await releaseCatalogue();
    await page.waitForSelector('.tile');
    await page.waitForTimeout(100);
    if (await page.locator('#plate').isVisible()) problems.push('Home picture: a layout without picture details showed a plate');
    layout.picture = true;
    await returned();
    await page.waitForFunction(() => document.getElementById('plMode').textContent === 'HDR Filmmaker');
    if (await page.locator('#plStrip > div').count() !== 1) problems.push('Home picture: the strip held more than the OLED light');
    source = { kind: 'input', port: 2, title: 'HDMI 2' };
    await returned();
    await page.waitForFunction(() => document.getElementById('plSig').textContent === 'No picture coming in');
    const level = await page.evaluate(() => {
      const top = id => document.getElementById(id).getBoundingClientRect().top;
      return { shown: document.getElementById('plMode').textContent + document.getElementById('plStrip').textContent,
        off: Math.abs(top('plSig') - top('srcKind')) };
    });
    if (level.shown) problems.push('Home picture: no signal still showed a mode or OLED light');
    if (level.off > 1) problems.push('Home picture: no signal left its line off the source\'s first line');
    source = { kind: 'input', port: 4, title: 'HDMI 4' };
    Object.assign(hdmi4.signal, { vrr: true, allm: true });
    await returned();
    await page.waitForFunction(() => document.getElementById('plMode').textContent === 'HDR Filmmaker');
    // The top line filling up: the signal gives way, then all the picture details.
    const fit = async lines => {
      topLine.weather = lines === null ? null : { ok: true, temp: 9, condition: 'rainy', city: 'London', source: 'internet', unit: 'C' };
      topLine.info = Array.from({ length: lines || 0 }, (_, i) => ({ icon: 'thermometer', label: 'Room ' + i, value: '21 °C' }));
      const beat = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/beat');
      await page.clock.fastForward(5000);
      await beat;
      await page.waitForFunction(n => document.querySelectorAll('#info .info-line').length === n, lines || 0);
      return page.evaluate(() => {
        const seen = id => { const el = document.getElementById(id); return !!el.offsetWidth && getComputedStyle(el).visibility === 'visible'; };
        const now = document.getElementById('now');
        return 'mode ' + seen('plMode') + ', signal ' + seen('plSig') + ', fits ' + (now.scrollWidth <= now.clientWidth);
      });
    };
    for (const [lines, want] of [[4, 'mode false, signal false, fits true'], [0, 'mode true, signal false, fits true'], [null, 'mode true, signal true, fits true']]) {
      const got = await fit(lines);
      if (got !== want) problems.push('Home picture: beside ' + lines + ' lines: ' + got);
    }
    await delayPicture();
    source = { kind: 'app', appId: 'netflix', title: 'Netflix' };
    await returned();
    await page.waitForFunction(() => document.getElementById('plMode').textContent === 'Dolby Vision Cinema Bright');
    await latePicture();
    await page.waitForTimeout(100);
    if (await page.locator('#plMode').textContent() !== 'Dolby Vision Cinema Bright') problems.push('Home picture: a late HDMI reply replaced the app picture');
    await delayPicture();
    layout.picture = false;
    await returned();
    if (await page.locator('#plate').isVisible()) problems.push('Home picture: returning with details off kept the plate');
    await latePicture();
    await page.waitForTimeout(100);
    if (await page.locator('#plate').isVisible()) problems.push('Home picture: a late reply restored a disabled plate');
  } finally { await page.close(); }
}

async function visitSettingsBarFocus(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Glasshouse Settings: ' + e.message));
  const writes = [];
  await page.route('**/api/settingsbar/state**', route => route.fulfill({ json: {
    ok: true, rows: [{ id: 'backlight', title: 'Brightness', type: 'number', value: 55, step: 5 },
      { id: 'screenOff', section: 'tv', type: 'action' }]
  } }));
  await page.route('**/api/settingsbar/act**', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await page.waitForSelector('.row.focus');
    const saved = page.waitForResponse(response => response.url().includes('/api/settingsbar/act'));
    const result = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.row'));
      const focus = () => rows.indexOf(document.querySelector('.row.focus'));
      const key = keyCode => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode }));
      key(39);
      key(38);
      const wrapped = focus();
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
      const wheel = focus();
      rows[1].querySelector('.nm').dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 20 }));
      return { wrapped, wheel, hover: focus(), count: document.querySelectorAll('.row.focus').length,
        reused: rows.every(row => document.body.contains(row)), value: rows[0].querySelector('.val').textContent };
    });
    if (result.wrapped !== 2 || result.wheel !== 0 || result.hover !== 1 || result.count !== 1 ||
        !result.reused || result.value !== '60') problems.push('Glasshouse Settings focus: ' + JSON.stringify(result));
    await saved;
    if (writes.length !== 1 || writes[0].id !== 'backlight' || writes[0].value !== 60)
      problems.push('Glasshouse Settings brightness: ' + JSON.stringify(writes));
    // The pointer left the focus on Screen off, which acts as OK is let go.
    await page.keyboard.down('Enter');
    await page.waitForTimeout(100);
    if (writes.length !== 1) problems.push('Glasshouse Settings: Screen off acted before OK was let go');
    const off = page.waitForRequest(request => request.url().includes('/api/settingsbar/act'), { timeout: 3000 });
    await page.keyboard.up('Enter');
    if ((await off).postDataJSON().id !== 'screenOff') problems.push('Glasshouse Settings: letting go of OK sent ' + JSON.stringify(writes));
  } finally {
    await page.close();
  }
}

async function visitSettingsBarSoundOutput(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const output = { id: 'soundOutput', title: 'Sound output', section: 'sound', type: 'choice', value: 'tv_speaker',
    choices: [
      { value: 'tv_speaker', label: 'TV Speaker' },
      { value: 'external_arc', label: 'HDMI ARC' },
      { value: 'wow_cast', label: 'LG WOWCAST', active: false },
      { value: 'tv_speaker_wow_cast', label: 'TV Speaker + WOWCAST', active: false }
    ] };
  const writes = [];
  await page.route('**/api/settingsbar/state**', route => route.fulfill({ json: { ok: true, rows: [output] } }));
  await page.route('**/api/settingsbar/act**', route => {
    const write = route.request().postDataJSON();
    writes.push(write);
    const ok = output.choices.some(choice => choice.value === write.value && choice.active !== false);
    if (ok) output.value = write.value;
    return route.fulfill({ json: { ok } });
  });
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await page.waitForSelector('.row.focus');
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      await Promise.all([
        page.waitForResponse(response => response.url().includes('/api/settingsbar/act'), { timeout: 3000 }),
        page.keyboard.press(key)
      ]);
    }
    if (JSON.stringify(writes) !== JSON.stringify([
      { id: 'soundOutput', value: 'external_arc' }, { id: 'soundOutput', value: 'tv_speaker' }
    ])) problems.push('Glasshouse Settings should cycle past unavailable sound outputs: ' + JSON.stringify(writes));
  } finally { await page.close(); }
}

// The Bluetooth page: opened from under Sound output, a device connected, one that is off, and one found and paired.
async function visitSettingsBarBluetooth(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Glasshouse Settings, Bluetooth: ' + m);
  page.on('pageerror', e => fail(e.message));
  // A clock of its own, for the seconds between readings.
  await page.clock.install();
  const name = { a: 'Headphones', b: 'Kitchen speaker', c: 'Soundbar' }, state = { a: 'disconnected', b: 'disconnected' };
  let scan = false;
  const writes = [];
  await page.route('**/api/settingsbar/state**', route => {
    const main = !/view=bluetooth/.test(route.request().url());
    const rows = main ? [{ id: 'soundOutput', section: 'sound', title: 'Sound output', type: 'choice', value: 'bt', choices: [{ value: 'bt', label: 'Bluetooth' }] },
      { id: 'bluetooth', section: 'sound', type: 'page', view: 'bluetooth', title: 'Bluetooth audio' }]
      : Object.keys(state).map(k => ({ id: 'bt:' + k, section: 'sound', type: 'device', address: k, title: name[k], state: state[k] }))
        .concat({ id: 'btScan', section: 'sound', type: 'scan', title: 'Find devices', running: scan });
    return route.fulfill({ json: { ok: true, view: main ? 'main' : 'bluetooth', context: '', rows } });
  });
  await page.route('**/api/settingsbar/act**', route => {
    const w = route.request().postDataJSON();
    writes.push([w.id, w.action, w.value].filter(Boolean).join(' '));
    if (w.id === 'btScan') scan = true;
    else if (w.value === 'b') state.b = 'connecting';
    return route.fulfill({ json: { ok: true } });
  });
  const press = key => page.keyboard.press(key);
  const values = () => page.locator('.row .val').allTextContents();
  // Reads again every two seconds until what it shows is as asked.
  const until = async (what, test) => {
    for (let i = 0; i < 12; i++) {
      if (test(await values(), await page.locator('#status').textContent())) return;
      const read = page.waitForResponse(r => r.url().includes('/settingsbar/state'), { timeout: 1500 }).catch(() => null);
      await page.clock.runFor(2000);
      await read;
    }
    fail(what + ': ' + JSON.stringify([await values(), await page.locator('#status').textContent()]));
  };
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await page.locator('.row', { hasText: 'Bluetooth audio' }).waitFor();
    await press('ArrowDown');
    await press('Enter');
    await page.locator('.row', { hasText: 'Headphones' }).waitFor();
    if (process.env.SHOTDIR) {
      await page.addStyleTag({ content: 'html{background:linear-gradient(120deg,#89b4d8,#e8d9b0 45%,#7a9a5b 60%,#3e5b2f)!important}' });
      state.a = 'connected'; await press('Escape'); await press('Enter');
      await until('for the picture', v => v[0] === 'Connected');
      await page.screenshot({ path: process.env.SHOTDIR + '/settings-bluetooth.png' });
      state.a = 'disconnected'; await press('Escape'); await press('Enter');
      await until('after the picture', v => v[0] === 'Not connected');
    }
    await press('Enter');
    if ((await values())[0] !== 'Connecting\u2026') fail('OK does not show it connecting: ' + (await values())[0]);
    await until('not followed while connecting', v => v[0] === 'Connecting\u2026');
    await press('Enter');
    state.a = 'connected';
    await until('a device that connected', v => v[0] === 'Connected');
    // One switched off: LG says connecting for a while, then not.
    await press('ArrowDown');
    await press('Enter');
    await until('a device connecting', v => v[1] === 'Connecting\u2026');
    await page.clock.runFor(8000);
    state.b = 'disconnected';
    await until('a device that is off', (v, s) => v[1] === 'Not connected' && /connect to Kitchen speaker/.test(s));
    await press('ArrowDown');
    await press('Enter');
    await until('a scan', (v, s) => v[2] === 'Searching\u2026' && /pairing mode/.test(s));
    state.c = 'found';
    await until('a device found', v => v[2] === 'Pair');
    scan = false;
    await until('the scan over', v => v[3] === '');
    await press('ArrowUp');
    await press('Enter');
    state.c = 'connected';
    await until('a device paired', v => v[2] === 'Connected');
    const want = 'btDevice connect a,btDevice connect b,btScan,btDevice pair c';
    if (writes.join() !== want) fail('sent ' + writes.join());
    await press('Escape');
    if (!await page.locator('.row', { hasText: 'Sound output' }).count()) fail('Back does not return to the panel');
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// Bluetooth chosen as the sound output with no device connected: the server leaves the TV as it is, and the panel
// keeps the choice, with the page to add one under it. A step on, or Back from the page, is as the TV has it.
async function visitSettingsBarBluetoothNone(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Glasshouse Settings, no Bluetooth device: ' + m);
  page.on('pageerror', e => fail(e.message));
  let output = 'tv_speaker', connected = false;
  const choices = [['tv_speaker', 'TV Speaker'], ['bt_soundbar', 'Bluetooth'], ['headphone', 'Headphone / AUX']].map(c => ({ value: c[0], label: c[1] }));
  await page.route('**/api/settingsbar/state**', route => {
    const main = !/view=bluetooth/.test(route.request().url());
    const rows = main ? [{ id: 'soundOutput', section: 'sound', title: 'Sound output', type: 'choice', value: output, choices }]
      .concat(output === 'bt_soundbar' ? { id: 'bluetooth', section: 'sound', type: 'page', view: 'bluetooth', title: 'Bluetooth audio' } : [])
      : [{ id: 'btScan', section: 'sound', type: 'scan', title: 'Find devices', running: false }];
    return route.fulfill({ json: { ok: true, view: main ? 'main' : 'bluetooth', context: '', rows } });
  });
  await page.route('**/api/settingsbar/act**', route => {
    const w = route.request().postDataJSON();
    const noDevice = w.value === 'bt_soundbar' && !connected;
    if (w.id === 'soundOutput' && !noDevice) output = w.value;
    return route.fulfill({ json: noDevice ? { ok: true, noDevice } : { ok: true } });
  });
  const shows = async (what, output, row) => {
    try {
      await page.waitForFunction(([o, r]) => {
        const rows = [...document.querySelectorAll('.row')], bt = rows.filter(e => /Bluetooth audio/.test(e.textContent));
        return rows[0].querySelector('.val').textContent === o && bt.length === (r === null ? 0 : 1) && (r === null || (bt[0].querySelector('.val') || {}).textContent === r);
      }, [output, row], { timeout: 4000 });
    } catch (e) { fail(what + ': ' + JSON.stringify(await page.locator('.row').allTextContents())); }
  };
  const step = async key => {
    const read = page.waitForResponse(r => r.url().includes('/settingsbar/state'));
    await page.keyboard.press(key);
    await read;
  };
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await shows('at first', 'TV Speaker', null);
    await step('ArrowRight');
    await shows('Bluetooth chosen', 'Bluetooth', 'Not connected');
    if (process.env.SHOTDIR) {
      await page.addStyleTag({ content: 'html{background:linear-gradient(120deg,#89b4d8,#e8d9b0 45%,#7a9a5b 60%,#3e5b2f)!important}' });
      await page.screenshot({ path: process.env.SHOTDIR + '/settings-bt-none.png' });
    }
    await step('ArrowRight');
    await shows('the next output', 'Headphone / AUX', null);
    await step('ArrowLeft');
    await shows('Bluetooth again', 'Bluetooth', 'Not connected');
    await page.keyboard.press('ArrowDown');
    await step('Enter');
    await page.waitForFunction(() => /put them in pairing mode, then press Find devices/.test(document.getElementById('status').textContent));
    if (process.env.SHOTDIR) await page.screenshot({ path: process.env.SHOTDIR + '/settings-bt-add.png' });
    await step('Escape');
    await shows('Back with none added', 'Headphone / AUX', null);
    connected = true;
    await page.keyboard.press('ArrowUp');
    await step('ArrowLeft');
    await page.waitForFunction(() => { const r = [...document.querySelectorAll('.row')]; return /Bluetooth audio/.test(r[1].textContent) && !/Not connected/.test(r[1].textContent); }, null, { timeout: 4000 })
      .catch(() => fail('one connected still reads Not connected'));
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// The drawer is as tall as its controls, with nothing to scroll, up to the height of the screen less its margins.
async function visitSettingsBarHeight(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Glasshouse Settings, height: ' + m);
  page.on('pageerror', e => fail(e.message));
  let count = 4;
  await page.route('**/api/settingsbar/state**', route => route.fulfill({ json: { ok: true,
    rows: Array.from({ length: count }, (_, i) => ({ id: 'n' + i, section: 'picture', title: 'Control ' + i, type: 'number', value: 5, min: 0, max: 50, step: 1 })) } }));
  const measure = () => page.evaluate(() => {
    document.getElementById('panel').style.margin = 0;
    // The last control, which shows how far the list moves.
    document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 38 }));
    const box = id => document.getElementById(id).getBoundingClientRect(), last = [...document.querySelectorAll('.row')].pop().getBoundingClientRect();
    return { top: box('panel').top, bottom: box('panel').bottom, head: box('head').height, last: last.bottom, moved: document.getElementById('list').className === 'moved' };
  });
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await page.waitForSelector('.row.focus');
    const few = await measure();
    if (few.top !== 56 || few.bottom - few.last > 40 || few.bottom - few.last < 20 || few.moved) fail('not fitted to four controls: ' + JSON.stringify(few));
    count = 20;
    await page.goto(base + '/assets/settingsbar.html');
    await page.waitForSelector('.row.focus');
    const many = await measure();
    if (many.top !== 56 || Math.abs(many.bottom - 1024) > 1 || !many.moved || many.last > many.bottom || many.head !== few.head) fail('not full height with twenty: ' + JSON.stringify(many));
  } finally { await page.close(); }
}

// Presses in quick succession: one just after a close keeps the window, and one made as the page was loading again opens it.
async function visitSettingsBarPresses(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Glasshouse Settings, quick presses: ' + m);
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/settingsbar/state**', route => route.fulfill({ json: { ok: true, rows: [{ id: 'screenOff', section: 'tv', type: 'action' }] } }));
  await page.route('**/api/bar/**', route => route.fulfill({ json: { ok: true } }));
  const on = () => page.evaluate(() => document.body.className === 'on');
  try {
    await page.addInitScript(() => {
      window.__closed = 0;
      window.close = () => { window.__closed++; };
      window.PalmSystem = { launchParams: JSON.stringify({ glasshouse: 'bar', press: 5 }), activate() {} };
      window.__press = n => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'bar', press: n } }));
    });
    await page.goto(base + '/assets/settingsbar.html?preload=1');
    await page.waitForSelector('body.on .row', { timeout: 3000 }).catch(() => fail('a press made as it loaded did not open it'));
    if (!await on()) await page.evaluate(() => window.__press(6));
    await page.evaluate(() => { window.__press(7); window.__press(8); });
    await page.waitForTimeout(400);
    if (!await on() || await page.evaluate(() => window.__closed)) fail('opened again just after a close, it closed by itself');
    await page.evaluate(() => window.__press(9));
    await page.waitForFunction(() => window.__closed === 1, null, { timeout: 3000 }).catch(() => fail('a press did not close it'));
  } finally { await page.close(); }
}

// Animations, on the Appearance tab: each overlay waits out of place for its window, then comes in. Off, it is there at once.
async function visitOverlayAnimations(browser, base, problems) {
  const devices = [{ id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'HDMI 2', input: 'hdmi2', port: 2 }];
  const overlays = [['Glasshouse Bar', '/assets/homebar-app/index.html', 'bar'], ['Input bar', '/assets/inputbar-app/index.html', 'bar'],
    ['app switcher', '/assets/inputbar-app/index.html', 'switcher'], ['Home Assistant bar', '/assets/habar.html?preload=1', 'bar'], ['Glasshouse Settings', '/assets/settingsbar.html?preload=1', 'panel']];
  for (const animate of [true, false]) for (const [name, path, id] of overlays) {
    const fail = m => problems.push('Animations ' + (animate ? 'on' : 'off') + ', ' + name + ': ' + m);
    let silent = false;
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(() => {
      window.PalmSystem = { launchParams: '{"preload":"full"}', activate() {} };
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function () {};
      window.close = () => {};
      window.__hidden = true;
      Object.defineProperty(document, 'hidden', { get: () => window.__hidden });
    });
    await page.route(u => u.hostname === 'localhost' || u.pathname.startsWith('/api/'), route => {
      const at = new URL(route.request().url()).pathname, reply = json => route.fulfill({ json });
      if (at === '/assets/devicons.js') return route.continue({ url: base + at });
      if (at === '/api/home/now') return reply({ kind: 'input', port: 1, behindHome: false });
      if (at === '/api/home/catalogue') return reply({ ok: true, layout: { animateOverlays: animate, inputBarPressCloses: true }, order: { app: [], dev: ['hdmi1', 'hdmi2'] }, apps: [], devices });
      if (at === '/api/home/switcher') return reply({ ok: true, animate, title: 'App switcher', cards: [{ id: 'video', name: 'Films' }, { id: 'photos', name: 'Photos' }] });
      if (at === '/api/ha/bar/state') return reply({ ok: true, configured: true, animate, tiles: [{ id: 'light.desk', domain: 'light', label: 'Desk Lamp', state: 'on', valueText: '50%' }] });
      if (at === '/api/settingsbar/page') return undefined;
      if (at === '/api/settingsbar/state') return silent ? undefined : reply({ ok: true, animate, rows: [{ id: 'screenOff', section: 'tv', type: 'action' }] });
      return reply({});
    });
    const press = n => page.evaluate(([n, id]) => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: id === 'switcher' ? { glasshouse: 'switcher' } : { glasshouse: 'bar', press: n, pressCloses: true } })), [n, id]);
    const show = yes => page.evaluate(yes => { window.__hidden = !yes; if (yes) document.dispatchEvent(new Event('visibilitychange')); }, yes);
    const open = id === 'switcher' ? '#switcher.visible' : 'body.on #' + id;
    try {
      await page.goto(base + path);
      await page.waitForTimeout(200);
      // Opened and closed once, so that it knows of the choice.
      await press(1); await show(true);
      await page.waitForSelector(open, { state: 'attached', timeout: 4000 });
      await page.waitForFunction(want => document.documentElement.classList.contains('slides') === want, animate, { timeout: 3000 }).catch(() => fail('the choice did not reach it'));
      await page.waitForTimeout(700);
      if (id === 'switcher') await page.keyboard.press('Escape');
      await page.evaluate(id => { if (id === 'switcher') document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 461, bubbles: true })); }, id);
      if (id !== 'switcher') await press(2);
      await page.waitForSelector(open, { state: 'detached', timeout: 3000 });
      await page.waitForTimeout(400);
      await show(false);
      await page.evaluate(id => {
        const el = document.getElementById(id);
        window.__at = [];
        const look = () => {
          const c = getComputedStyle(el), m = new DOMMatrix(c.transform);
          const now = { o: +c.opacity, x: Math.round((id === 'panel' ? m.m41 : m.m42) * 10) / 10 };
          if (window.__from) window.__at.push(now);
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }, id);
      await press(3);
      await page.waitForSelector(open, { state: 'attached', timeout: 1000 });
      const held = await page.evaluate(id => { const o = getComputedStyle(document.getElementById(id)).opacity; window.__from = true; return o; }, id);
      if (held !== (animate ? '0' : '1')) fail('before its window is up its opacity is ' + held);
      // The TV may keep a window back while its page draws nothing.
      if (/inputbar-app|settingsbar/.test(path) && await page.locator('#dot').evaluate(el => getComputedStyle(el).display) !== (animate ? 'block' : 'none')) fail('before its window is up the dot is wrong');
      if (name === 'Glasshouse Bar') {
        const over = await page.evaluate(() => ['clock', 'caption'].map(id => getComputedStyle(document.getElementById(id))).map(c => c.display + ' ' + c.opacity).join());
        if (over !== (animate ? 'block 0,block 0' : 'block 1,block 1')) fail('before its window is up the time and the name over it are ' + over);
      }
      await show(true);
      await page.waitForTimeout(600);
      // Where it waits is not seen.
      const at = await page.evaluate(() => window.__at), xs = at.filter(p => p.o > 0).map(p => p.x), last = at[at.length - 1];
      if (last.o !== 1 || last.x !== 0) fail('it ended at ' + JSON.stringify(last));
      const steps = new Set(xs).size;
      if (animate ? steps < 4 || xs.some((x, i) => i && x > xs[i - 1]) : steps !== 1) fail('it came in through ' + [...new Set(xs)].join());
      if (name === 'Glasshouse Settings') {
        // Pressed before it was loaded again: it knows of the choice without the server's answer.
        silent = true;
        await page.addInitScript(() => { window.PalmSystem.launchParams = '{"glasshouse":"settingsbar","press":50}'; });
        await page.goto(base + '/assets/settingsbar.html');
        await page.waitForSelector(open, { state: 'attached', timeout: 3000 });
        if (await page.evaluate(() => document.documentElement.classList.contains('slides')) !== animate) fail('opened as it was loading, it did not know of the choice');
        // Its app's own page, which comes first: something drawn at once, so that the TV brings the window up, but not in a page loaded ahead.
        for (const preload of [false, true]) {
          await page.addInitScript(p => { window.PalmSystem.launchParams = p ? '{"preload":"full"}' : '{"press":51}'; }, preload);
          await page.goto(base + '/assets/settingsbar-app/index.html');
          if (await page.evaluate(() => document.body.innerText.trim()) !== (preload ? '' : '.')) fail('its app ' + (preload ? 'draws while it is loaded ahead' : 'draws nothing at once'));
        }
      }
    } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
  }
}

// The card of a Home Assistant tile, on the bar and on Glasshouse Home: with Animations on it slides in once, and is not run again as it is redrawn.
async function visitHaCardAnimations(browser, base, problems) {
  const tiles = [{ id: 'light.desk', domain: 'light', label: 'Desk Lamp', state: 'on', active: true, adjustable: true, pct: 65, valueText: '65%', subText: '' }];
  await Promise.all([true, false].flatMap(animate => ['habar', 'home'].map(async view => {
    const fail = m => problems.push('Animations ' + (animate ? 'on' : 'off') + ', card on ' + view + ': ' + m);
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    const layout = { rows: ['ha'], order: { app: [], ha: [] }, hidden: { app: [], ha: [] }, hiddenRows: [], channels: [], hintSeen: true, searchHintSeen: true, haRow: true, animateOverlays: animate };
    await page.route('**/api/**', route => {
      const at = new URL(route.request().url()).pathname, reply = json => route.fulfill({ json });
      if (at === '/api/ha/bar/state') return reply({ ok: true, configured: true, animate, tiles });
      if (at.endsWith('/act')) return reply({ ok: true, tile: tiles[0] });
      if (at === '/api/home/catalogue') return reply({ ok: true, layout, layoutVersion: 1, haBarAvailable: true, haBarCount: 1, apps: [], devices: [], channels: [], sources: { channels: 0 }, order: { app: [], ha: [] } });
      if (at.startsWith('/api/home/')) return reply({ ok: true, layout, layoutVersion: 1 });
      return reply({});
    });
    await page.addInitScript(() => {
      window.__runs = 0;
      document.addEventListener('animationstart', e => { if (e.animationName === 'haCardIn') window.__runs++; });
    });
    try {
      await page.goto(base + '/assets/' + view + '.html');
      await page.waitForSelector(view === 'home' ? '.tile.ha.focus' : 'body.on #row .tile');
      if (view === 'home') await page.waitForSelector('#ha-card-look', { state: 'attached' });
      // Under the card the bar is gone: down off the screen with Animations on, at once without.
      if (view === 'habar') await page.evaluate(() => {
        const bar = document.getElementById('bar');
        window.__bar = [];
        const look = () => { const c = getComputedStyle(bar); window.__bar.push({ y: Math.round(new DOMMatrix(c.transform).m42), v: c.visibility }); requestAnimationFrame(look); };
        look();
      });
      for (let opened = 1; opened <= 2; opened++) {
        await page.evaluate(() => { window.__bar = []; });
        await page.keyboard.down('Enter');
        await page.waitForSelector('#haCard.open', { timeout: 4000 });
        await page.keyboard.up('Enter');
        await page.waitForTimeout(350);
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowDown');
        await page.waitForTimeout(100);
        const seen = await page.evaluate(() => { const r = document.getElementById('haCard').getBoundingClientRect(); return { runs: window.__runs, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
        if (seen.runs !== (animate ? opened : 0)) fail('it slid in ' + seen.runs + ' times after opening ' + opened);
        if (seen.x !== 960 || Math.abs(seen.y - 540) > 1) fail('it rests at ' + seen.x + ', ' + seen.y);
        const barWent = async (what, at) => {
          const bar = await page.evaluate(() => window.__bar.splice(0)), ys = [...new Set(bar.filter(b => b.v === 'visible').map(b => b.y))], last = bar[bar.length - 1];
          if (last.v !== at) fail('with the card ' + what + ' the bar is ' + last.v);
          if (animate ? ys.length < 4 : ys.length > 1) fail('as the card was ' + what + ' the bar went through ' + ys.join());
        };
        if (view === 'habar') await barWent('opened', 'hidden');
        // Let go as well: Home takes no other Back while one is down.
        await page.evaluate(() => { for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461, bubbles: true })); });
        await page.waitForSelector('#haCard.open', { state: 'detached', timeout: 2000 });
        await page.waitForTimeout(350);
        if (view === 'habar') await barWent('closed', 'visible');
      }
    } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
  })));
}

// More controls than the drawer has room for: the one in focus is always wholly on screen.
async function visitSettingsBarLong(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Glasshouse Settings, long list: ' + e.message));
  const rows = Array.from({ length: 14 }, (_, i) => ({ id: 'n' + i, section: 'picture', title: 'Control ' + i, type: 'number', value: 5, min: 0, max: 50, step: 1 }));
  rows.push({ id: 'sleepTimer', section: 'tv', type: 'sleep', value: 'off', values: ['off', '30'] }, { id: 'screenOff', section: 'tv', type: 'action' });
  await page.route('**/api/settingsbar/state**', route => route.fulfill({ json: { ok: true, rows } }));
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await page.waitForSelector('.row.focus');
    const bad = await page.evaluate(() => {
      const out = [];
      const look = step => {
        const r = document.querySelector('.row.focus').getBoundingClientRect(), l = document.getElementById('list').getBoundingClientRect();
        if (r.top < l.top - 1 || r.bottom > l.bottom + 1) out.push(step);
      };
      const all = document.querySelectorAll('.row').length;
      if (all !== 17) out.push('rows: ' + all);
      // An arrow says that a row opens something: LG Settings does, Screen off acts at once.
      const arrows = [...document.querySelectorAll('.row')].slice(-2).map(r => r.querySelectorAll('.chev').length).join();
      if (arrows !== '0,1') out.push('arrows: ' + arrows);
      for (const key of [40, 38]) {
        for (let i = 0; i <= all; i++) {
          document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: key }));
          look(key + '/' + i);
        }
      }
      return out;
    });
    if (bad.length) problems.push('Glasshouse Settings, long list: off screen at ' + bad.join(', '));
  } finally { await page.close(); }
}

// A name or value too long for its place moves along to its end in the row in focus, and only there.
async function visitSettingsBarLongText(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Glasshouse Settings, long text: ' + m);
  page.on('pageerror', e => fail(e.message));
  const long = 'Głośnik telewizora + słuchawki przewodowe', title = 'Automatyczna regulacja poziomu głośności';
  const rows = [
    { id: 'short', section: 'tv', title: 'Short', type: 'choice', value: 'a', choices: [{ value: 'a', label: 'On' }] },
    { id: 'long', section: 'tv', title, type: 'choice', value: 'a', choices: [{ value: 'a', label: long }, { value: 'b', label: 'Off' }] }];
  await page.route('**/api/settingsbar/state**', route => route.fulfill({ json: { ok: true, rows } }));
  await page.route('**/api/settingsbar/act**', route => route.fulfill({ json: { ok: true } }));
  const press = key => page.evaluate(k => { document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: k })); }, key);
  // How far the end of the words is past the end of their place.
  const past = sel => page.evaluate(s => {
    const el = document.querySelector('.row[data-i="1"] ' + s), span = el.querySelector('span');
    return span ? Math.round(span.getBoundingClientRect().right - el.getBoundingClientRect().right) : null;
  }, sel);
  try {
    await page.goto(base + '/assets/settingsbar.html');
    await page.waitForSelector('.row.focus');
    await page.waitForTimeout(1300);
    if (await page.locator('.rolls').count()) fail('a row that is not in focus, or whose text fits, moves');
    await press(40);
    await page.waitForFunction(() => document.querySelectorAll('.row.focus .rolls').length === 2, null, { timeout: 3000 }).catch(() => fail('the name and the value do not both move'));
    for (const sel of ['.nm', '.val']) {
      await page.waitForFunction(s => {
        const el = document.querySelector('.row.focus ' + s), span = el.querySelector('span');
        return span && Math.abs(span.getBoundingClientRect().right - el.getBoundingClientRect().right) < 2;
      }, sel, { timeout: 8000 }).catch(async () => fail(sel + ' does not reach its end: ' + await past(sel)));
    }
    if (await page.locator('.row.focus .val').textContent() !== long) fail('the words changed');
    await press(39);
    const after = await page.evaluate(() => [document.querySelectorAll('.rolls').length, document.querySelector('.row.focus .val').textContent]);
    if (after.join() !== '0,Off') fail('after another value: ' + after.join());
    await press(38);
    await page.waitForTimeout(1300);
    if (await page.locator('.rolls').count()) fail('it goes on once the row is left');
  } finally { await page.close(); }
}

// The drawer's Game page first, with its graph, then All settings, More picture settings, and Back through each.
async function visitSettingsBarPages(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Glasshouse Settings pages: ' + m);
  page.on('pageerror', e => fail(e.message));
  const number = (id, title, extra) => Object.assign({ id, title, section: 'picture', type: 'number', value: 10, min: 0, max: 20, step: 1 }, extra);
  const choice = (id, title, value, labels, extra) => Object.assign({ id, title, section: 'picture', type: 'choice', value, choices: labels.map(l => ({ value: l, label: l })) }, extra);
  const views = {
    game: [choice('gameGenre', 'Game genre', 'Standard', ['Standard', 'Sports'], { section: 'game' }), choice('inputOptimization', 'Prevent input delay', 'Boost', ['Standard', 'Boost'], { section: 'game' }),
      choice('gameOptimization', 'VRR & G-Sync', 'On', ['Off', 'On'], { section: 'game' }), number('blackStabilizer', 'Black stabilizer', { section: 'game' }), number('whiteStabilizer', 'White stabilizer', { section: 'game' })],
    main: [{ id: 'game', section: 'game', type: 'page', view: 'game', title: 'Game' }, choice('pictureMode', 'Picture mode', 'Game', ['Game', 'Cinema']),
      { id: 'morePicture', section: 'picture', type: 'page', view: 'picture', title: 'More picture settings' }],
    picture: [choice('pictureMode', 'Picture mode', 'Game', ['Game', 'Cinema']), number('backlight', 'Panel brightness', { group: 'Brightness' }), number('contrast', 'Contrast', { group: 'Brightness', max: 100 }),
      number('color', 'Colour depth', { group: 'Colour' }), number('tint', 'Tint', { group: 'Colour' }), number('sharpness', 'Sharpness', { group: 'Clarity' })]
  };
  const asked = [], live = [];
  await page.route('**/api/settingsbar/state**', route => {
    const view = new URL(route.request().url()).searchParams.get('view') || 'game';
    asked.push(view);
    return route.fulfill({ json: { ok: true, view, context: 'PC \u00b7 HDR', rows: views[view] } });
  });
  const writes = [];
  await page.route('**/api/settingsbar/act**', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/settingsbar/live**', route => {
    const since = +new URL(route.request().url()).searchParams.get('since'), at = Math.floor(Date.now() / 1000), history = [];
    live.push(since);
    for (let i = since < 0 ? at + since : since + 1; i <= at; i++) history.push(i, 104 + Math.round(14 * Math.sin(i / 7)) - (i % 41 ? 0 : 30));
    return route.fulfill({ json: { ok: true, fps: { frameRate: 118, vrrType: 'gsync', port: 'HDMI1' }, at, history } });
  });
  const key = keyCode => page.evaluate(k => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: k })), keyCode);
  const title = want => page.waitForFunction(w => document.getElementById('title').textContent === w && document.querySelector('.row'), want, { timeout: 3000 }).catch(() => fail('not on ' + want));
  const focused = () => page.locator('.row.focus .nm').textContent();
  const shot = async name => { if (process.env.SHOTDIR) await page.screenshot({ path: process.env.SHOTDIR + '/' + name + '.png' }); };
  try {
    await page.addInitScript(() => { window.close = () => { window.didClose = true; }; });
    await page.goto(base + '/assets/settingsbar.html');
    await title('Game');
    await page.waitForFunction(() => document.getElementById('rate').textContent === '118');
    const drawn = await page.evaluate(() => {
      const c = document.getElementById('graph'), list = document.getElementById('list').getBoundingClientRect();
      return { ink: c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(x => x > 200), side: document.getElementById('rateSide').textContent,
        below: list.top >= document.getElementById('live').getBoundingClientRect().bottom, room: list.height };
    });
    if (!drawn.ink || !/G-Sync/.test(drawn.side) || !/Lowest/.test(drawn.side) || !drawn.below || drawn.room < 300) fail('the frame rate: ' + JSON.stringify(drawn));
    await shot('game');
    await key(38);
    const cut = await page.evaluate(() => {
      const box = id => document.getElementById(id).getBoundingClientRect();
      return { moved: box('rows').top < box('list').top, line: box('edge').height, gap: box('list').top - box('edge').bottom };
    });
    if (!cut.moved || cut.line !== 1 || Math.abs(cut.gap) > 0.5) fail('the rows do not end at the line: ' + JSON.stringify(cut));
    await shot('game-moved');
    await key(13);
    await title('Settings');
    if (await page.locator('#live').isVisible()) fail('the frame rate stays on the main page');
    const asks = live.length;
    await key(40); await key(40); await key(13);
    await title('Picture');
    await page.waitForFunction(() => document.querySelectorAll('.grp').length === 3);
    const last = await page.locator('.row .nm').last().textContent();
    if (last !== 'LG Settings') fail('the Picture page ends on ' + last);
    await shot('picture');
    await key(40); await key(40);
    await page.evaluate(() => { for (let i = 0; i < 10; i++) document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 39 })); });
    // Six by ones, then four by fives.
    if (await page.locator('.row.focus .val').textContent() !== '36') fail('a held key: ' + await page.locator('.row.focus .val').textContent());
    await key(38); await key(38);
    if (live.length !== asks) fail('the frame rate is still asked for');
    await key(8);
    await title('Settings');
    if (await focused() !== 'More picture settings') fail('Back lost its place: ' + await focused());
    await key(8);
    await title('Game');
    await page.waitForFunction(() => document.getElementById('graph').offsetHeight > 0);
    await key(8);
    if (!await page.waitForFunction(() => window.didClose, null, { timeout: 2000 }).catch(() => null)) fail('Back on the first page does not close it');
    if (asked.filter((v, i) => v !== asked[i - 1]).join() !== 'game,main,picture,main,game') fail('read: ' + asked.join());
    if (writes.length !== 1 || writes[0].id !== 'contrast' || writes[0].value !== 36) fail('written: ' + JSON.stringify(writes));
  } finally { await page.close(); }
}

// The Game tab's history: the hour's readings, their average and extremes, and the one under the pointer.
async function visitGameHistory(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const fail = m => problems.push('Game tab history: ' + m);
  page.on('pageerror', e => fail(e.message));
  const at = 1790000000, history = [];
  let corner = '';
  await page.route('**/api/remotekeys', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    corner = route.request().postDataJSON().frameCounter;
    return route.fulfill({ json: { ok: true } });
  });
  for (let i = at - 1500; i <= at; i++) if (i < at - 900 || i > at - 700) history.push(i, i === at - 300 ? 41 : 100 + Math.round(18 * Math.sin(i / 60)));
  await page.route('**/api/game', route => route.fulfill({ json: { ok: true, available: true, input: 'hdmi1', pictureMode: 'game',
    writable: true, counter: { offered: true, corner },
    rows: [{ id: 'gameOptimization', title: 'VRR & G-Sync', desc: 'Smooth motion.', type: 'switch', on: true }] } }));
  await page.route('**/api/game/fps**', route => route.fulfill({ json: { ok: true, fps: { frameRate: 118, vrrType: 'gsync', port: 'HDMI1' }, at,
    history: +new URL(route.request().url()).searchParams.get('since') < 0 ? history : [] } }));
  try {
    await page.goto(base + '/?tab=game');
    await page.waitForSelector('#gm-history:not([hidden])', { timeout: 5000 });
    const stats = await page.locator('#gm-stats').textContent();
    if (!/Lowest\s*41 fps/.test(stats) || !/Highest\s*118 fps/.test(stats)) fail('figures: ' + stats);
    await page.locator('#gm-graph').hover({ position: { x: 300, y: 80 } });
    if (!/fps/.test(await page.locator('#gm-tip').textContent())) fail('no reading under the pointer');
    // A resize can land before pointerleave. Check in one frame while the tip is still up.
    const fits = await page.locator('#gm-tip').evaluate(tip => {
      const chart = tip.parentElement, old = chart.style.width;
      try {
        return [350, 280, 150].every(width => {
          chart.style.width = width + 'px';
          const box = chart.getBoundingClientRect(), label = tip.getBoundingClientRect();
          return label.width > 0 && label.left >= box.left && label.right <= box.right;
        });
      } finally { chart.style.width = old; }
    });
    if (!fits) fail('the reading sticks out when the chart narrows');
    await page.locator('#gm-counter').selectOption('right');
    await page.waitForFunction(() => document.getElementById('gm-counter').value === 'right' && !document.getElementById('gm-counter').disabled, null, { timeout: 5000 });
    if (corner !== 'right') fail('the frame rate on screen was not sent: ' + corner);
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 900 });
      if (process.env.SHOTDIR) await page.locator('#gamepane').screenshot({ path: process.env.SHOTDIR + '/web-' + width + '.png' });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) fail(over + 'px too wide at ' + width);
    }
  } finally { await page.close(); }
}

// Every slider, link and button on its own is at least 24px each way to press, or has that much room to
// itself (WCAG 2.2, 2.5.8), at phone width. Links inside a sentence are exempt.
async function visitTargetSizes(browser, base, problems) {
  await Promise.all(['picture', 'audio', 'server', 'remote', 'home', 'inputs'].map(async tab => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    // Release notes as after an update, whether or not GitHub can be reached from here.
    await page.route('**/api/update', async route => {
      const recent = ['1.2.0', '1.1.0', '1.0.0'].map(version => ({ version, summary: 'What is new in it.', url: 'https://example.com/' + version }));
      await route.fulfill({ json: Object.assign(await (await route.fetch()).json(), { installed: '1.2.0', latest: '1.2.0', available: false, whatsNew: [], recent }) });
    });
    try {
      await page.goto(base + '/?tab=' + tab);
      await page.waitForTimeout(2500);
      const small = await page.evaluate(() => {
        const seen = [...document.querySelectorAll('.panel:not([hidden]) :is(a[href],button,select,input:not([type=hidden]))')]
          .filter(e => e.offsetWidth && getComputedStyle(e).visibility !== 'hidden')
          // A tick box is pressed by its whole label.
          .map(e => ({ e, r: ((/^(checkbox|radio)$/.test(e.type) && e.closest('label')) || e).getBoundingClientRect() }));
        const mid = r => [r.x + r.width / 2, r.y + r.height / 2];
        return seen.filter(({ e, r }) => {
          if (r.width >= 24 && r.height >= 24) return false;
          if ([...e.parentElement.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 2)) return false;
          const [x, y] = mid(r);
          return seen.some(o => {
            if (o.e === e || o.e.contains(e) || e.contains(o.e)) return false;
            const [ox, oy] = mid(o.r);
            if ((o.r.width < 24 || o.r.height < 24) && Math.hypot(ox - x, oy - y) < 24) return true;
            return Math.hypot(Math.max(o.r.x, Math.min(x, o.r.right)) - x, Math.max(o.r.y, Math.min(y, o.r.bottom)) - y) < 12;
          });
        }).map(({ e, r }) => (e.id || e.className || e.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      });
      if (small.length) problems.push('Sizes: too small to press on ' + tab + ': ' + small.slice(0, 5).join(', '));
      const short = await page.locator('.panel:not([hidden]) :is(.lgs-range input, .srv-about-links a)').evaluateAll(es => es.filter(e => e.offsetWidth && e.getBoundingClientRect().height < 24).length);
      if (short) problems.push('Sizes: ' + short + ' sliders or links under 24px on ' + tab);
    } catch (e) { problems.push('Sizes: ' + tab + ': ' + e.message.split('\n')[0]); } finally { await page.close(); }
  }));
}

// The Server tab: Ask on the TV follows the daily check, Advanced's groups, keys without a name, and About.
async function visitServerTab(browser, base, problems) {
  const fail = m => problems.push('Server tab: ' + m);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/ssh', r => r.fulfill({ json: { ok: true, running: true, fileExists: true, writable: true, passwordNow: false, needsToken: false,
    keys: [{ type: 'ssh-ed25519', fingerprint: 'SHA256:one', comment: '' }, { type: 'ssh-ed25519', fingerprint: 'SHA256:two', comment: 'laptop' }] } }));
  await page.route('**/api/token/read', r => r.fulfill({ json: { ok: true, exists: false, writable: true, needsToken: false } }));
  await page.route('**/api/token/read/generate', r => r.fulfill({ json: { ok: true, readToken: '0123456789abcdef0123456789abcdef' } }));
  await page.route('**/api/token/read/remove', r => r.fulfill({ json: { ok: true } }));
  page.on('dialog', d => d.accept());
  try {
    await page.goto(base + '/?tab=server');
    const about = page.locator('#srv-about');
    await about.waitFor();
    const links = await about.locator('a').evaluateAll(as => as.map(a => ({ href: a.href, rel: a.rel, seen: a.offsetWidth > 0 })));
    if (links.length !== 6 || links.some(l => !l.seen || !/^https:/.test(l.href) || !/noreferrer/.test(l.rel))) fail('About links: ' + JSON.stringify(links));
    // The drawing behind it has been drawn.
    await about.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => { const c = document.querySelector('#srv-about .srv-about-art');
      return c.width > 300 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 60); }, null, { timeout: 5000 })
      .catch(() => fail('nothing is drawn behind About'));
    // The last thing on General, and nowhere else.
    if (await page.locator('a[href*="buymeacoffee"]').count() !== 1) fail('the donation link is not there once');
    // The same from the footer, on any tab, and gone once closed.
    await page.locator('#foot-about').click();
    const same = await page.evaluate(() => q('about-modal-body').innerText === q('srv-about').innerText && q('about-modal').contains(document.activeElement));
    await page.keyboard.press('Escape');
    if (!same || !await page.locator('#about-modal').isHidden() || await page.locator('.srv-about-logo').count() !== 1) fail('the footer\'s About');
    // Only the values reviewed locally may leave the dashboard, even after a stats refresh.
    const report = await page.evaluate(() => {
      const saved = sysLastStats, open = window.open;
      const urls = [];
      try {
        window.open = url => urls.push(url);
        sysLastStats = { device: { model: 'OLED65B8SLC', name: 'Private', firmware: '05.50.70' },
          hardware: { webos: '4.4.3' }, tvwebVersion: '1.0.0+abc', mac: 'Private', address: 'Private', serial: 'Private' };
        q('srv-about').querySelector('.link-btn').click();
        const preview = q('tv-report-fields').textContent;
        const copy = q('tv-report-copy').dataset.details;
        sysLastStats = { device: { model: 'webOS TV' }, tvwebVersion: '0.0.0' };
        q('tv-report-open').click();
        q('tv-report-close').click();
        openTvReport();
        const empty = q('tv-report-copy').disabled;
        return { urls, preview, copy, empty };
      } finally {
        q('tv-report-close').click();
        window.open = open;
        sysLastStats = saved;
      }
    });
    const dest = new URL(report.urls[0]);
    const expected = { template: 'tv-compatibility.yml', model: 'OLED65B8SLC', webos: '4.4.3',
      firmware: '05.50.70', glasshouse: '1.0.0+abc', title: 'TV compatibility report: OLED65B8SLC' };
    if (report.urls.length !== 1 || dest.origin + dest.pathname !== 'https://github.com/rorygallagher2024/glasshouse/issues/new' ||
        [...dest.searchParams].length !== Object.keys(expected).length ||
        Object.keys(expected).some(k => dest.searchParams.get(k) !== expected[k]) || !report.empty ||
        /Private/.test(report.preview + report.copy) || ['model', 'webos', 'firmware', 'glasshouse'].some(k =>
          !report.preview.includes(expected[k]) || !report.copy.includes(expected[k]))) fail('TV compatibility report');
    for (const daily of [true, false]) {
      await page.evaluate(d => renderUpdate({ ok: true, version: '1.0.0', state: 'current', writable: true, autoCheck: d, askOnTv: true, autoInstall: false, autoInstallDays: 3 }), daily);
      if (await page.locator('#upd-asktv').isVisible() !== daily) fail('Ask on the TV does not follow the daily check (' + daily + ')');
      if (await page.locator('#upd-autoinst').isVisible() !== daily) fail('Install updates automatically does not follow the daily check (' + daily + ')');
      if (await page.locator('#upd-autodelay').isVisible()) fail('Wait before installing should stay hidden while automatic install is off');
    }
    // What is out says when it installs by itself, and nothing without that or while it is being installed.
    const when = async (next, over) => { await page.evaluate(d => renderUpdate(d), Object.assign({ ok: true, version: '1.0.0', state: 'available', available: true, latest: '1.2.0', writable: true, autoCheck: true, askOnTv: false, autoInstall: true, autoInstallDays: 3, autoInstallNext: next }, over)); return page.locator('#upd-when').innerText(); };
    if (await when({ version: '1.2.0', at: new Date(2027, 0, 5, 12).getTime() }) !== 'v1.2.0 installs by itself from ' + await page.evaluate(() => new Date(2027, 0, 5, 12).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })) + ', while the TV is off or just after it is switched on.') fail('when it installs: ' + await page.locator('#upd-when').innerText());
    if (!/^v1\.2\.0 installs by itself the next time/.test(await when({ version: '1.2.0', at: 0 }))) fail('a release whose wait is over does not say so');
    if (await when(null) || await when({ version: '1.2.0', at: 0 }, { state: 'installing' })) fail('it says when it installs with nothing waiting, or while installing');
    // The wait is on Advanced, and only while updates install themselves.
    const auto = (days, daily = true) => page.evaluate(d => renderUpdate(Object.assign({ ok: true, version: '1.0.0', state: 'current', writable: true, askOnTv: false, autoInstall: true }, d)), { autoInstallDays: days, autoCheck: daily });
    await auto(3);
    if (await page.locator('#upd-autodelay').isVisible()) fail('Wait before installing should not be on General');
    if (!await page.locator('#upd-autoinst-3').isVisible()) fail('General should name the three days');
    await auto(7);
    if (await page.locator('#upd-autoinst-3').isVisible() || !await page.locator('#upd-autoinst-own').isVisible()) fail('General still says three days with another wait');
    await page.evaluate(() => setServerSubView('advanced', false));
    for (const days of [3, 0, 14]) {
      await auto(days);
      if (!await page.locator('#upd-autodelay').isVisible() || await page.locator('#upd-autodelay').inputValue() !== String(days)) fail('Wait before installing should show ' + days);
    }
    await auto(14, false);
    if (await page.locator('#upd-autodelay').isVisible()) fail('Wait before installing should stay hidden while the daily check is off');
    await page.evaluate(() => { setServerSubView('advanced', false); q('srv-touchpad').hidden = false; });
    await page.locator('#ssh-keys .ssh-key').nth(1).waitFor();
    const names = await page.locator('#ssh-keys .ssh-k > div:first-child').allTextContents();
    if (names[0] === 'ssh-ed25519' || !/1/.test(names[0]) || names[1] !== 'laptop') fail('key names: ' + names.join());
    const groups = await page.locator('#srv-adv .pv-g').evaluateAll(gs => gs.map(g => g.getAttribute('data-t')));
    if (groups.join() !== 'server.autoInstall.heading,server.network,rp.touchpad,server.developer,server.experimental') fail('groups: ' + groups.join());
    const debuggerCheck = await page.evaluate(async () => {
      const send = sendCommand, check = checkDebugger, sent = [];
      const button = q('srv-devtools'), rules = q('debug-rules');
      const draw = (devtools, allowNetworkDebugger = false, debuggerListeners = {}) =>
        renderDebugger({ devtools, allowNetworkDebugger, debuggerListeners, writable: true });
      try {
        checkDebugger = async () => {};
        draw(null);
        if (!button.disabled || !rules.hidden) return 'pending check looks complete';
        draw('closed4');
        const v4 = q('debug-v4').textContent, v6 = q('debug-v6').textContent;
        if (!v4 || !v6 || v4 === v6 || rules.hidden || button.dataset.on || q('debug-retry').hidden) return 'partial coverage';
        draw('closed4', false, { v6: 'none', missing: 'IPv6' });
        const result = q('debug-result'), explain = q('debug-explain');
        if (!result.classList.contains('good') || !explain.textContent.includes('IPv6') ||
            !q('debug-retry').hidden || q('debug-v6').textContent === v6) return 'IPv6 not listening';
        draw('closed4', false, { v6: 'network' });
        if (!result.classList.contains('warn') || !q('debug-v6').classList.contains('bad') ||
            q('debug-retry').hidden || explain.hidden) return 'listener without a block';
        draw('closed4', false, { v6: 'unknown' });
        if (result.classList.contains('good') || q('debug-v6').textContent !== v6) return 'unreadable table';
        draw('closed6');
        if (q('debug-v4').textContent !== v6 || q('debug-v6').textContent !== v4) return 'wrong protocol';
        sendCommand = async (action, value) => {
          sent.push([action, value]);
          return { ok: true, writable: true, devtools: 'closed6', allowNetworkDebugger: false };
        };
        rules.open = true;
        q('debug-retry').click();
        await Promise.resolve();
        if (sent.length !== 1 || sent[0][0] !== 'setNetworkDebuggerAllowed' || sent[0][1] !== 'retry') return 'retry changed access';
        draw('closed4', true);
        if (!button.dataset.on || !q('debug-retry').hidden) return 'rule overrides saved preference';
        draw('closed');
        if (!q('debug-result').classList.contains('good') || !q('debug-retry').hidden) return 'both rules confirmed';
      } finally {
        sendCommand = send;
        checkDebugger = check;
        rules.open = false;
        draw('off');
      }
    });
    if (debuggerCheck) fail('web app debugger: ' + debuggerCheck);
    const full = page.locator('#exp-fullscreen');
    if (!await full.isHidden()) fail('fullscreen offered without a verified build');
    const summary = { ok: true, state: 'current', writable: true, fastFullscreen: false };
    const respondFullscreen = route => {
      const req = route.request().postDataJSON();
      if (req.action !== 'setFastFullscreen') return route.fallback();
      return route.fulfill({ json: { ...summary, fastFullscreen: req.value } });
    };
    await page.route('**/api/control', respondFullscreen);
    await page.evaluate(d => renderUpdate(d), summary);
    if (!await page.locator('[data-t="server.experimental.fullscreen.warning"]').isVisible()) fail('missing fullscreen warning');
    for (const on of [true, false]) {
      if (!!(await full.getAttribute('data-on')) === on) fail('incorrect fullscreen state before press');
      await full.click();
      await page.waitForFunction(v => !!document.getElementById('exp-fullscreen').dataset.on === v, on);
    }
    await page.unroute('**/api/control', respondFullscreen);
    // The webOS 11 remote's switch: only where the TV has the filter, and off and on again without a question.
    const keysRow = page.locator('#exp-nativekeyfilter-row'), keysBtn = page.locator('#exp-nativekeyfilter');
    if (!await keysRow.isHidden()) fail('full remote keys offered without the native key filter');
    const respondKeys = route => {
      const req = route.request().postDataJSON();
      if (req.action !== 'setNativeKeyFilterAllowed') return route.fallback();
      return route.fulfill({ json: { ...summary, allowNativeKeyFilter: req.value } });
    };
    await page.route('**/api/control', respondKeys);
    await page.evaluate(d => renderUpdate(d), { ...summary, allowNativeKeyFilter: true });
    for (const on of [false, true]) {
      if (await keysRow.isHidden() || !!(await keysBtn.getAttribute('data-on')) === on) fail('incorrect full remote keys state before press');
      await keysBtn.click();
      await page.waitForFunction(v => !!document.getElementById('exp-nativekeyfilter').dataset.on === v, on);
    }
    await page.unroute('**/api/control', respondKeys);
    const tileRow = page.locator('#exp-tilehiding-row');
    const tileBtn = page.locator('#exp-tilehiding');
    await page.evaluate(d => renderUpdate(d), { ...summary, allowTileHiding: null });
    if (!await tileRow.isHidden()) fail('tile hiding offered when allowTileHiding is null');
    await page.evaluate(d => renderUpdate(d), { ...summary, allowTileHiding: false });
    if (await tileRow.isHidden() || await tileBtn.getAttribute('data-on')) fail('tile hiding off state not shown');
    await page.evaluate(d => renderUpdate(d), { ...summary, allowTileHiding: true });
    if (await tileRow.isHidden() || !await tileBtn.getAttribute('data-on')) fail('tile hiding on state not shown');
    // The read-only token: shown whole once it is generated, masked once the tab is opened again, and removed.
    await page.locator('#rt-generate').click();
    await page.locator('#rt-remove').waitFor();
    if (await page.locator('#rt-code').textContent() !== '0123456789abcdef0123456789abcdef' || !await page.locator('#rt-once').isVisible()) fail('the generated read-only token is not shown');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) fail(over + 'px too wide on a phone');
    await page.evaluate(() => { newReadToken = ''; renderReadToken(); });
    if (await page.locator('#rt-code').textContent() !== '********' || await page.locator('#rt-copy').isVisible()) fail('the read-only token is not masked');
    await page.locator('#rt-remove').click();
    await page.locator('#rt-generate').waitFor();
    if (await page.locator('#rt-value').isVisible()) fail('the removed read-only token is still there');
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// The Appearance tab's Black in each bar and in Glasshouse Settings: pure black even with Transparency on, and an outline in focus.
async function visitBlack(browser, base, problems) {
  const layout = { surfaceTone: 'black', inputBarTransparent: true };
  const devices = [{ id: 'hdmi1', name: 'Games', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'PC', input: 'hdmi2', port: 2 }, { id: 'hdmi3', name: 'Box', input: 'hdmi3', port: 3 }];
  const tile = (id, domain, label, valueText, active) => ({ id, domain, label, state: active ? 'on' : 'off', active, adjustable: domain !== 'switch', pct: active && domain !== 'climate' ? 60 : null, valueText, subText: '' });
  const answers = {
    '/api/home/now': { kind: 'input', port: 2, devices: ['hdmi2'], behindHome: false },
    '/api/home/catalogue': { ok: true, layout, order: { dev: devices.map(d => d.id), app: ['a', 'b'] }, devices, apps: [{ id: 'a', title: 'Films' }, { id: 'b', title: 'Music' }] },
    '/api/home/switcher': { ok: true, surfaceTone: 'black', transparent: false, title: 'App switcher', close: 'Close', closeAll: 'Close all', empty: 'Nothing is open',
      cards: [{ id: 'a', name: 'Films', image: '', icon: '', canClose: true }, { id: 'b', name: 'Music', image: '', icon: '', canClose: true }] },
    '/api/settingsbar/state': { ok: true, view: 'main', context: 'PC', surfaceTone: 'black', transparentBars: false, rows: [
      { id: 'backlight', section: 'picture', type: 'number', title: 'Panel brightness', value: 60, min: 0, max: 100, step: 1 },
      { id: 'pictureMode', section: 'picture', type: 'choice', title: 'Picture mode', value: 'Cinema', choices: [{ value: 'Cinema', label: 'Cinema' }, { value: 'Game', label: 'Game' }] },
      { id: 'morePicture', section: 'picture', type: 'page', view: 'picture', title: 'More picture settings' }] },
    '/api/ha/bar/state': { ok: true, configured: true, surfaceTone: 'black', transparentBars: false, showHints: true, tiles: [
      tile('light.desk', 'light', 'Desk lamp', '60%', true), tile('light.hall', 'light', 'Hall', 'Off', false), tile('climate.living', 'climate', 'Thermostat', '20.1\u00b0C', true),
      tile('cover.blind', 'cover', 'Blind', '60%', true), tile('switch.fan', 'switch', 'Fan', 'On', true)] }
  };
  const osd = { glasshouse: 'osd', kind: 'brightness', level: 60, style: 'horizontal', black: true };
  await Promise.all([
    ['Glasshouse Bar', 'homebar-app/index.html', '#bar', '.tile.focus', {}],
    ['Input bar', 'inputbar-app/index.html', '#tiles', '.tile.focus .selected', {}],
    ['App switcher', 'inputbar-app/index.html', '#switcher', '.sc.picked', { glasshouse: 'switcher' }],
    ['Brightness display', 'inputbar-app/index.html', '#osd', '', osd],
    ['Volume dial', 'inputbar-app/index.html', '#osddial', '', { ...osd, what: 'volume', style: 'dial' }],
    ['Glasshouse Settings', 'settingsbar.html', '#panel', '.row.focus', {}],
    ['Home Assistant bar', 'habar.html', '#bar', '#row .tile.focus', {}]
  ].map(async ([name, file, panel, chosen, params]) => {
    const fail = m => problems.push(name + ' in black: ' + m);
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(p => {
      window.PalmSystem = { launchParams: JSON.stringify(p) };
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function () {};
      window.close = function () {};
    }, params);
    await page.route(u => u.pathname.startsWith('/api/') || u.port === '8080', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith('/assets/')) return route.continue({ url: base + path });
      return route.fulfill({ json: answers[path] || {} });
    });
    try {
      await page.goto(base + '/assets/' + file);
      await page.waitForSelector((chosen || panel), { timeout: 8000 });
      const seen = await page.evaluate(([box, on]) => {
        const paint = s => { const c = getComputedStyle(document.querySelector(s)); return c.backgroundColor + ' ' + c.backgroundImage; };
        return { panel: paint(box), chosen: on ? paint(on) : '' };
      }, [panel, chosen]);
      if (process.env.SHOTDIR) {
        await page.addStyleTag({ content: 'html{background:linear-gradient(120deg,#89b4d8,#e8d9b0 45%,#7a9a5b 60%,#3e5b2f)!important}' });
        await page.waitForTimeout(300);
        await page.screenshot({ path: process.env.SHOTDIR + '/black-' + name.replace(/ /g, '-') + '.png' });
      }
      if (seen.panel !== 'rgb(0, 0, 0) none') fail('the background is ' + seen.panel);
      // The tiles slide under the bar's line: a border and, for webOS 4's browser, a layer to round them off.
      if (panel === '#bar') {
        const edge = await page.evaluate(() => {
          const c = getComputedStyle(document.querySelector('#bar'));
          return [c.borderLeftWidth, c.borderRightWidth, c.overflowX, c.willChange, c.boxShadow].join(' ');
        });
        if (edge !== '2px 2px hidden transform none') fail('tiles can cross the line round it: ' + edge);
      }
      if (chosen && !/^(rgb\(0, 0, 0\)|rgba\(0, 0, 0, 0\)) none$/.test(seen.chosen)) fail('what is chosen is filled: ' + seen.chosen);
    } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
  }));
}

// The Appearance tab and the TV app's section of the same name: the settings the bars share, and the pointer's.
async function visitAppearance(browser, base, problems) {
  const fail = m => problems.push('Appearance: ' + m);
  const page = await browser.newPage();
  page.on('pageerror', e => fail(e.message));
  const layout = { surfaceTone: 'graphite', inputBarTransparent: false };
  const saved = [];
  let refuse = false, runs = true;
  const answer = async route => route.fulfill({ json: { ok: true, available: true, supported: { ok: runs }, enabled: false, writable: true, layout } });
  const save = async route => {
    if (refuse) return route.fulfill({ json: { ok: false, error: 'refused' } });
    saved.push(route.request().postDataJSON());
    Object.assign(layout, saved[saved.length - 1]);
    return route.fulfill({ json: { ok: true, layout } });
  };
  await page.route(u => u.pathname === '/api/home', answer);
  await page.route('**/api/home/layout', save);
  const sound = { ok: true, on: false, available: false, writable: true }, sent = [];
  await page.route('**/api/notification-sound', route => route.fulfill({ json: sound }));
  await page.route('**/api/control', route => {
    sent.push(route.request().postDataJSON());
    sound.on = sent[sent.length - 1].value === 'on';
    return route.fulfill({ json: { ok: true } });
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?tab=appearance');
    const colour = page.locator('#appearance-colour'), glass = page.locator('#appearance-transparent');
    const ready = () => page.waitForFunction(() => !appearanceSaving && !q('appearance-colour').disabled);
    const bar = () => page.locator('.ap-bar').evaluate(el => getComputedStyle(el).backgroundImage + getComputedStyle(el).backgroundColor);
    await ready();
    const looks = [await bar()];
    await colour.selectOption('blue-grey'); await ready(); looks.push(await bar());
    await glass.click(); await page.locator('#appearance-transparent.good').waitFor(); await ready(); looks.push(await bar());
    if (new Set(looks).size !== 3) fail('the preview does not follow the choices: ' + looks.join(' | '));
    if (JSON.stringify(saved) !== JSON.stringify([{ surfaceTone: 'blue-grey' }, { inputBarTransparent: true }])) fail('saved ' + JSON.stringify(saved));
    refuse = true;
    await glass.click(); await ready();
    if (!/good/.test(await glass.getAttribute('class')) || await bar() !== looks[2]) fail('a refused change was left showing');
    refuse = false;
    // Black is solid, and the transparency chosen comes back with another colour.
    await colour.selectOption('black'); await page.waitForFunction(() => !appearanceSaving && !q('appearance-colour').disabled);
    if (await bar() !== 'nonergb(0, 0, 0)' || !await glass.isDisabled() || /good/.test(await glass.getAttribute('class')) || !await page.locator('#appearance-black-note').isVisible()) fail('black is not shown as solid: ' + await bar());
    if (process.env.SHOT) await page.locator('#appearancepane').screenshot({ path: process.env.SHOT.replace('.png', '-black.png') });
    await colour.selectOption('blue-grey'); await ready();
    if (await bar() !== looks[2]) fail('transparency did not come back after black');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) fail(over + 'px too wide on a phone');
    const moves = page.locator('#appearance-animate');
    // Offered only where the TV says so, with true or false.
    if (await moves.isVisible()) fail('Animations is offered where the TV has none');
    layout.animateOverlays = false;
    await page.evaluate(() => loadAppearance()); await ready();
    if (await moves.textContent() !== 'Off') fail('the animations read ' + await moves.textContent() + ' by default');
    await moves.click(); await page.locator('#appearance-animate.good').waitFor(); await ready();
    if (JSON.stringify(saved[saved.length - 1]) !== '{"animateOverlays":true}') fail('animations saved ' + JSON.stringify(saved[saved.length - 1]));
    // A heading shows only over rows this TV has.
    const heads = () => page.locator('#appearancepane .ap-group>.pv-g:visible').evaluateAll(els => els.map(e => e.dataset.t.split('.').pop()).join());
    if (await heads() !== 'screen') fail('with no row for them, the headings read ' + await heads());
    const fades = page.locator('#appearance-fade');
    if (await fades.textContent() !== 'Off') fail('Fade in and out reads ' + await fades.textContent() + ' by default');
    await fades.click(); await page.locator('#appearance-fade.good').waitFor(); await ready();
    if (JSON.stringify(saved[saved.length - 1]) !== '{"fade":true}') fail('the fade saved ' + JSON.stringify(saved[saved.length - 1]));
    const notices = page.locator('#appearance-notices');
    if (await notices.isVisible()) fail('LG\'s notices are offered where they cannot be changed');
    layout.styleNotices = false;
    await page.evaluate(() => loadAppearance()); await ready();
    if (await notices.textContent() !== 'Off') fail('LG\'s notices read ' + await notices.textContent() + ' by default');
    await notices.click(); await page.locator('#appearance-notices.good').waitFor(); await ready();
    if (JSON.stringify(saved[saved.length - 1]) !== '{"styleNotices":true}') fail('LG\'s notices saved ' + JSON.stringify(saved[saved.length - 1]));
    const pointer = page.locator('#appearance-pointer');
    if (await pointer.textContent() !== 'On') fail('the pointer reads ' + await pointer.textContent() + ' by default');
    await pointer.click(); await page.locator('#appearance-pointer.idle').waitFor(); await ready();
    if (JSON.stringify(saved[saved.length - 1]) !== '{"showPointer":false}') fail('pointer saved ' + JSON.stringify(saved[saved.length - 1]));
    const chime = page.locator('#appearance-sound');
    if (await chime.isVisible()) fail('the notification sound is offered on a TV that cannot play it');
    sound.available = true;
    await page.evaluate(() => loadNoticeSound());
    if (await chime.textContent() !== 'Off') fail('the notification sound reads ' + await chime.textContent() + ' by default');
    await chime.click(); await page.locator('#appearance-sound.good:enabled').waitFor();
    await chime.click(); await page.locator('#appearance-sound.idle:enabled').waitFor();
    if (JSON.stringify(sent) !== '[{"action":"notificationSound","value":"on"},{"action":"notificationSound","value":"off"}]') fail('the notification sound sent ' + JSON.stringify(sent));
    // None of them is on the tab it came from.
    if (await page.locator('#notice-sound-row, #home-surface, #home-transparent-bars, #inputs-bar-transparent, #home-show-pointer').count()) fail('a setting is offered twice');
    // The volume's look and the switch-off picture, each only where the TV has it.
    const volume = { ok: true, writable: true, muteDim: false }, styles = [];
    await page.route('**/api/remotekeys/volume', route => route.fulfill({ json: volume }));
    await page.route(u => u.pathname === '/api/remotekeys', route => {
      styles.push(route.request().postDataJSON());
      Object.assign(volume, styles[styles.length - 1]);
      return route.fulfill({ json: { ok: true } });
    });
    await page.evaluate(() => loadAudioVolume());
    if (await page.locator('#appearance-volume .prot-row').count()) fail('a look for the volume is offered where it cannot be changed');
    volume.volumeStyleOffered = true;
    await page.evaluate(() => loadAudioVolume());
    await page.locator('#appearance-volume-style').selectOption('dial');
    await page.waitForFunction(() => document.querySelectorAll('#appearance-volume .prot-row').length === 2);
    if (JSON.stringify(styles) !== '[{"volumeStyle":"dial"}]') fail('the volume\'s look sent ' + JSON.stringify(styles));
    if (!/volume display/i.test(await page.locator('#appearance-volume .prot-row').nth(1).innerText())) fail('Dimmer in HDR does not say what it dims');
    await page.evaluate(() => { q('row-switchoff').hidden = false; });
    if (await heads() !== 'screen,volume,notices,power') fail('with every row, the headings read ' + await heads());
    if (await page.locator('#audio-volume select').count()) fail('the volume\'s look is on the Audio tab too');
    if (await page.locator('#appearancepane #row-switchoff, #appearancepane #row-lglogo').count() !== 2) fail('the switch-off picture is not on the tab');
    if (await page.locator('footer #theme-toggle, footer #glow-toggle, #appearance-glow, #srv-glow').count()) fail('theme or glow is offered outside Preferences');
    if (process.env.SHOT) await page.locator('#appearancepane').screenshot({ path: process.env.SHOT });
    runs = false;
    await page.goto(base + '/?tab=appearance');
    await page.waitForFunction(() => q('tab-btn-appearance').hidden && activeTab === 'control');
  } finally { await page.close(); }

  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  tv.on('pageerror', e => fail('TV app: ' + e.message));
  runs = true;
  layout.styleNotices = null;
  saved.length = 0;
  await tv.route(u => u.pathname === '/api/home', answer);
  await tv.route('**/api/home/layout', save);
  try {
    await tv.goto(base + '/assets/dashboard.html?tab=appearance');
    await tv.waitForFunction(() => T().key === 'appearance' && rows.length === 5);
    await tv.evaluate(() => { sel = 0; activate(); });
    await tv.waitForFunction(() => rows.length === 5 && rows[0].key === 'graphite' && !rows[1].act);
    await tv.evaluate(() => { sel = 0; activate(); });
    await tv.waitForFunction(() => rows.length === 5 && rows[0].key === 'blue-grey' && rows[1].act);
    await tv.evaluate(() => { sel = 1; activate(); });
    await tv.waitForFunction(() => rows.length === 5 && rows[1].on === false);
    await tv.evaluate(() => { sel = 2; activate(); });
    await tv.waitForFunction(() => rows.length === 5 && rows[2].on === false);
    await tv.evaluate(() => { sel = 3; activate(); });
    await tv.waitForFunction(() => rows.length === 5 && rows[3].on === false);
    await tv.evaluate(() => { sel = 4; activate(); });
    await tv.waitForFunction(() => rows.length === 5 && rows[4].on === true);
    if (JSON.stringify(saved) !== JSON.stringify([{ surfaceTone: 'black' }, { surfaceTone: 'graphite' }, { inputBarTransparent: false }, { fade: false }, { animateOverlays: false }, { showPointer: true }])) fail('TV app: saved ' + JSON.stringify(saved));
    // Settings keeps the dashboard's own light and dark theme.
    if (!await tv.evaluate(() => settingsRows({ ok: false }).some(r => r.act === 'toggleTheme'))) fail('TV app: no Theme in Settings');
    layout.styleNotices = true;
    await tv.evaluate(() => { sel = 0; activate(); });
    await tv.waitForFunction(() => rows.length === 6 && rows[4].on === true, null, { timeout: 5000 }).catch(() => fail('TV app: no row for LG\'s notices'));
    layout.styleNotices = null;
    layout.animateOverlays = null;
    await tv.goto(base + '/assets/dashboard.html?tab=appearance');
    await tv.waitForFunction(() => T().key === 'appearance' && rows.length === 4, null, { timeout: 5000 }).catch(() => fail('TV app: Animations is offered where the TV has none'));
    runs = false;
    await tv.goto(base + '/assets/dashboard.html?tab=apps');
    await tv.waitForFunction(() => tabIndex('appearance') === -1);
  } catch (e) { fail('TV app: ' + e.message.split('\n')[0]); } finally { await tv.close(); }
}

// The header is one row, with a second line on a phone: a long name is cut short rather than wrapping or
// pushing the page wide, and leaves room for the format. In the Android app, which keeps the page below the
// camera cutout itself, the page leaves no space for it again.
async function visitHeaderRow(browser, base, problems) {
  const fail = m => problems.push('Header: ' + m);
  for (const [width, state, app] of [[360, 'on'], [820, 'on'], [1440, 'on'], [360, 'standby'], [1440, 'standby'], [412, 'on', true], [412, 'standby', true]]) {
    const page = await browser.newPage(Object.assign({ viewport: { width, height: 800 } }, app ? { userAgent: 'Glasshouse-Android/1.0' } : {}));
    const at = width + ' ' + state + (app ? ' in the app' : ''), phone = width <= 620;
    if (app) await page.addInitScript(() => { window.GlasshouseApp = { navState() {}, tabState() {} }; });
    if (phone) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 48, topMax: 48 } });
    page.on('pageerror', e => fail(at + ': ' + e.message));
    const on = state === 'on';
    await page.route('**/api/stats*', async route => {
      const d = await (await route.fetch()).json();
      Object.assign(d, { display_title: 'The games console in the living room, by its longest name', sleepTimer: '30', volume: 100,
        signal_format: { type: 'dolby_vision', type_display: 'Dolby Vision' },
        powerState: { raw: on ? 'Active' : 'Standby', label: on ? 'On' : 'Standby', systemOn: on, screenOn: on } });
      return route.fulfill({ json: d });
    });
    try {
      await page.goto(base + '/?tab=control');
      await page.waitForFunction(cls => q('state').classList.contains(cls), state);
      const s = await page.evaluate(() => {
        const box = el => el.getBoundingClientRect();
        const h = box(document.querySelector('header')), src = box(q('state').parentElement), end = box(document.querySelector('.hdr-status'));
        // Seen, not only there: what does not fit is on a line out of sight.
        const seen = el => { const r = el && box(el); return !!r && r.height > 0 && r.right <= innerWidth && r.bottom <= h.bottom && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el; };
        return { top: h.top, height: h.height, clear: (src.right <= end.left || src.top >= end.bottom) && end.right <= innerWidth && src.right <= innerWidth, menu: box(q('nav-toggle')).width >= 44, tab: box(q('nav-current')).width > 0,
          sleep: box(q('hdr-sleep')).height > 0, word: box(q('state').querySelector('span')).width > 2, format: seen(document.querySelector('#stream-primary .stream-tag')) };
      });
      if (s.height > (phone ? 80 : 52)) fail(at + ': ' + s.height + ' pixels tall');
      if (phone && (s.top >= 48) === !!app) fail(at + ': starts ' + s.top + ' pixels down with a camera cutout of 48');
      if (!s.clear) fail(at + ': the source runs under the volume or remote');
      if (s.menu !== (width < 1024 && !app) || s.tab !== (width < 1024 && !app)) fail(at + ': the menu and the tab\'s name do not follow the sidebar');
      if (s.word === on) fail(at + ': the state is ' + (on ? 'spelt out beside the green dot' : 'not named'));
      if (s.format !== on) fail(at + ': the format is ' + (on ? 'missing' : 'shown in standby'));
      if (!on && s.sleep) fail(at + ': a sleep timer shows in standby');
    } catch (e) { fail(at + ': ' + e.message.split('\n')[0]); } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {}); await page.close(); }
  }
}

// The System tab's list of what the drawer shows: add, move, remove and reset.
async function visitSettingsBarControls(browser, base, problems) {
  const page = await browser.newPage();
  const fail = m => problems.push('Glasshouse Settings controls: ' + m);
  page.on('pageerror', e => fail(e.message));
  const controls = [['pictureMode', 'picture'], ['contrast', 'picture'], ['soundMode', 'sound'], ['screenOff', 'tv']]
    .map(([id, section]) => ({ id, section, title: id, now: id !== 'soundMode' }));
  // soundMode is not on this TV now: left out of the list, and kept in its place.
  const first = ['pictureMode', 'soundMode', 'screenOff'];
  let shown = first;
  const saved = [];
  await page.route('**/api/settingsbar/controls', route => {
    if (route.request().method() === 'POST') {
      const ids = route.request().postDataJSON().controls;
      saved.push(ids);
      shown = ids || first;
    }
    return route.fulfill({ json: { ok: true, controls, shown, own: shown !== first } });
  });
  try {
    await page.goto(base + '/?tab=settingspanel');
    await page.evaluate(() => {
      loadSettingsBar = () => {};
      showSettingsPanelTab = () => {};
      renderSettingsBar = () => {};
      settingsBarInfo = { writable: true };
      settingsBarUsed = true;
      showTab('settingspanel');
      return loadSettingsBarControls();
    });
    const names = () => page.locator('#settings-bar-list .sb-ctl-name').allTextContents();
    const settled = () => page.waitForFunction(() => !settingsBarSaving);
    if (await page.locator('#settings-bar-reset').isVisible()) fail('Reset shows before anything is chosen');
    await page.selectOption('#settings-bar-add', 'contrast'); await settled();
    await page.locator('.sb-ctl-row').nth(2).locator('button').nth(0).click(); await settled();
    await page.locator('.sb-ctl-row').nth(0).locator('button').nth(2).click(); await settled();
    const list = await names();
    const preview = page.locator('#sb-sample [data-control]');
    const order = await preview.evaluateAll(rows => rows.map(row => row.dataset.control));
    if (order.join(',') !== 'contrast,screenOff,lgSettings') fail('preview order: ' + order);
    const arrows = await preview.evaluateAll(rows => rows.map(row => row.querySelectorAll('b').length).join());
    if (!/,0,1$/.test(arrows)) fail('preview arrows: ' + arrows);
    // As tall as its three controls, over a picture that keeps its own height.
    const sizes = await page.evaluate(() => {
      const list = document.getElementById('sb-sample'), last = list.lastElementChild.getBoundingClientRect();
      return { under: list.getBoundingClientRect().bottom - last.bottom, spare: document.querySelector('.sb-scene').clientHeight - document.querySelector('.sb-drawer').offsetHeight };
    });
    if (sizes.under > 2 || sizes.spare < 100) fail('preview height: ' + JSON.stringify(sizes));
    await page.locator('#settings-bar-list .sb-ctl-row').nth(1).locator('button').first().focus();
    if (await page.locator('#sb-sample .selected').getAttribute('data-control') !== 'screenOff') fail('preview focus');
    if (list.length !== 3 || list[0] !== 'contrast' || list[1] !== 'screenOff') fail('list: ' + JSON.stringify(list));
    await page.locator('#settings-bar-reset').click(); await settled();
    const want = [['pictureMode', 'soundMode', 'screenOff', 'contrast'], ['pictureMode', 'soundMode', 'contrast', 'screenOff'], ['soundMode', 'contrast', 'screenOff'], null];
    if (JSON.stringify(saved) !== JSON.stringify(want)) fail('saved: ' + JSON.stringify(saved));
    // The tab is there only where the TV can have Glasshouse Settings.
    for (const offered of [true, false]) {
      const p2 = await browser.newPage();
      p2.on('pageerror', e => fail(e.message));
      await p2.route('**/api/settingsbar', r => r.fulfill({ json: { ok: true, settingsBar: { allowed: offered }, offered, writable: true } }));
      const asked = p2.waitForResponse('**/api/settingsbar');
      await p2.goto(base + '/?tab=advanced');
      await asked;
      await p2.waitForFunction(want => q('tab-btn-settingspanel').hidden !== want, offered, { timeout: 5000 })
        .catch(() => fail('offered ' + offered + ': the tab does not follow it'));
      await p2.close();
    }
    if (process.env.SHOT) await page.locator('#settingspane').screenshot({ path: process.env.SHOT });
  } finally { await page.close(); }
}

// The panel's controls and preview show only while a remote button opens the panel.
async function visitSettingsBarUnused(browser, base, problems) {
  const page = await browser.newPage();
  const fail = m => problems.push('Glasshouse Settings in use: ' + m);
  page.on('pageerror', e => fail(e.message));
  const BAR = 'com.tvweb.settingsbar';
  const lg = { key: 'settings', title: 'Settings', action: 'lg' };
  let keys = [lg];
  await page.route('**/api/settingsbar', r => r.fulfill({ json: { ok: true, settingsBar: { allowed: true }, offered: true, writable: true } }));
  await page.route('**/api/settingsbar/controls', r => r.fulfill({ json: { ok: true, controls: [{ id: 'contrast', section: 'picture', title: 'Contrast', now: true }], shown: ['contrast'], own: true } }));
  await page.route('**/api/apps', async route => {
    try {
      const apps = await (await route.fetch()).json();
      apps.writable = true;
      apps.remoteKeys = { ok: true, supported: true, keys, choices: [] };
      await route.fulfill({ json: apps });
    } catch (e) { /* closed */ }
  });
  await page.route('**/api/remotekeys', route => {
    if (route.request().method() !== 'POST') return route.continue();
    const set = route.request().postDataJSON();
    keys = [set.action === 'lg' ? lg : { key: 'settings', title: 'Settings', action: 'open', id: set.id, opens: 'Glasshouse Settings' }];
    return route.fulfill({ json: { ok: true } });
  });
  const expect = async (when, want) => {
    await page.waitForFunction(w => q('settings-bar-controls').hidden !== w && q('sb-preview').hidden !== w, want, { timeout: 5000 })
      .catch(() => fail(when + ': the controls are ' + (want ? 'missing' : 'still there')));
  };
  try {
    const opened = async () => {
      await page.goto('about:blank');
      const asked = page.waitForResponse('**/api/settingsbar/controls');
      await page.goto(base + '/?tab=settingspanel');
      await asked;
      await page.locator('#settings-bar-lg.on, #settings-bar-lg[aria-pressed=true]').waitFor();
    };
    await opened();
    await expect('LG\u2019s Settings chosen', false);
    await page.locator('#settings-bar-ours').click();
    await expect('Glasshouse Settings chosen', true);
    await page.locator('#settings-bar-lg:enabled').click();
    await expect('back to LG\u2019s', false);
    keys = [lg, { key: 'red', title: 'Red', action: 'lg', hold: { id: BAR } }];
    await opened();
    await expect('held on another button', true);
  } catch (e) { fail(e.message); } finally { await page.close(); }
}

// A list put in order by its grips: by mouse, by finger, and Escape or letting go well outside putting it back.
async function visitDragOrder(browser, base, problems) {
  const fail = m => problems.push('Dragging a list into order: ' + m);
  const controls = ['a', 'b', 'c', 'd'].map(id => ({ id, section: 'tv', title: id, now: true }));
  for (const touch of [false, true]) {
    const context = await browser.newContext(touch ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {});
    const page = await context.newPage();
    page.on('pageerror', e => fail(e.message));
    let shown = ['a', 'b', 'c', 'd'];
    const saved = [];
    await page.route('**/api/settingsbar/controls', route => {
      if (route.request().method() === 'POST') saved.push(shown = route.request().postDataJSON().controls);
      return route.fulfill({ json: { ok: true, controls, shown, own: true } });
    });
    try {
      await page.goto(base + '/?tab=settingspanel');
      await page.evaluate(() => {
        loadSettingsBar = () => {};
        showSettingsPanelTab = () => {};
        renderSettingsBar = () => {};
        settingsBarInfo = { writable: true };
      settingsBarUsed = true;
        showTab('settingspanel');
        return loadSettingsBarControls();
      });
      // Anything still loading could redraw the list or move it down the page under the pointer.
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      const rows = page.locator('#settings-bar-list [data-drag-id]');
      await rows.first().scrollIntoViewIfNeeded();
      const cdp = touch ? await context.newCDPSession(page) : null;
      const at = async (i, grip) => {
        const r = await (grip ? rows.nth(i).locator('.drag-grip') : rows.nth(i)).boundingBox();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      };
      const finger = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
      const down = async p => { if (touch) return finger('touchStart', p); await page.mouse.move(p.x, p.y); await page.mouse.down(); };
      const move = async p => { if (touch) return finger('touchMove', p); await page.mouse.move(p.x, p.y, { steps: 4 }); };
      const up = () => touch ? finger('touchEnd') : page.mouse.up();
      const settled = () => page.waitForFunction(() => !settingsBarSaving && !dragNow);
      const last = await at(2);
      await down(await at(0, true)); await move({ x: last.x, y: last.y - 4 }); await move(last);
      if (await page.locator('.dragging-item').count() !== 1) fail('nothing is in hand' + (touch ? ' by touch' : ''));
      await up(); await settled();
      if (JSON.stringify(saved) !== '[["b","c","a","d"]]') fail((touch ? 'by touch' : 'by mouse') + ' saved ' + JSON.stringify(saved));
      if (touch) continue;
      await down(await at(3, true)); await move(await at(0)); await page.keyboard.press('Escape'); await up(); await settled();
      const out = await at(1);
      await down(await at(3, true)); await move({ x: 5, y: out.y }); await up(); await settled();
      if (saved.length !== 1) fail('a drag given up was saved: ' + JSON.stringify(saved.slice(1)));
    } catch (e) { fail(e.message.split('\n')[0]); } finally { await context.close(); }
  }
}

// The weather badge: Home Assistant's last push or Open-Meteo's, brought by the heartbeat.
// The input bar over a Home screen: the input last watched is under it, not
// on screen, so OK on it switches to it rather than closing the bar.
// Stepping with the arrows switches a second after the last step, or, with
// Switch only on OK, not until OK (#1532).
// Inputs > Connections: a USB drive's Eject button, then Safe to remove until the drive is out, or that the TV refused.
async function visitUsbEject(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const fail = m => problems.push('USB eject: ' + m);
  page.on('pageerror', e => fail(e.message));
  let listed = true, inside = true, works = false;
  const asked = [];
  const stick = { name: 'Ultra Fit', kind: 'drive', mbps: 5000, milliamps: 224 };
  await page.route('**/api/usb', route => route.fulfill({ json: { ok: true, devices: [],
    sockets: [{ n: 1, on: true, devices: inside ? [stick] : [] }, { n: 2, on: true, devices: [{ name: 'USB Receiver', kind: 'input', mbps: 12, milliamps: 98 }] }],
    drives: inside && listed ? [{ id: 'abc', name: 'Holiday photos' }] : [] } }));
  await page.route('**/api/usb/eject', route => {
    asked.push(route.request().postDataJSON());
    if (works) listed = false;
    return route.fulfill({ json: { ok: works } });
  });
  const says = (what, test) => page.waitForFunction(([w]) => document.querySelector('#usb-drives').textContent === w, [test], { timeout: 9000 })
    .catch(async () => fail(what + ': ' + await page.locator('#usb-drives').textContent()));
  try {
    await page.goto(base + '/?tab=inputs');
    await page.evaluate(() => setInputsTopView('connections'));
    await says('a drive in', 'Holiday photosEject');
    if (process.env.SHOTDIR) await page.locator('#usbblock').screenshot({ path: process.env.SHOTDIR + '/usb-eject.png' });
    const button = page.locator('#usb-drives button');
    await button.click();
    await says('a refusal', 'Holiday photosCould not ejectEject');
    if (!await button.evaluate(b => b === document.activeElement)) fail('the button loses the keyboard');
    works = true;
    await button.click();
    await says('ejected', 'Holiday photosSafe to remove');
    if (process.env.SHOTDIR) await page.locator('#usbblock').screenshot({ path: process.env.SHOTDIR + '/usb-ejected.png' });
    await page.evaluate(() => loadUsb());
    await says('off the TV\'s list, still in', 'Holiday photosSafe to remove');
    inside = false;
    await page.evaluate(() => loadUsb());
    await says('unplugged', '');
    inside = listed = true;
    await page.evaluate(() => loadUsb());
    await says('plugged in again', 'Holiday photosEject');
    if (JSON.stringify(asked) !== '[{"id":"abc"},{"id":"abc"}]') fail('asked ' + JSON.stringify(asked));
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// A USB drive has an Eject tile beside it: stepping onto it ejects nothing, OK does, and it says how that went.
async function visitInputBarEject(browser, base, problems) {
  for (const works of [true, false]) {
    const name = 'Input bar, eject' + (works ? '' : ' refused') + ': ';
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => problems.push(name + e.message));
    await page.clock.install();
    await page.addInitScript(() => {
      window.launches = [];
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function (uri, body) { window.launches.push(JSON.parse(body).id); };
      window.close = function () { window.wasClosed = true; };
    });
    const asked = [];
    let answer = null;
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/now') return route.fulfill({ headers, json: { kind: 'input', port: 1, devices: ['hdmi1'], behindHome: false } });
      if (url.pathname === '/api/home/catalogue') return route.fulfill({ headers, json: { ok: true, layout: {}, order: { dev: ['usb:stick', 'hdmi1'] },
        devices: [{ id: 'hdmi1', name: 'Apple TV', input: 'hdmi1', port: 1 }, { id: 'usb:stick', name: 'Holiday photos', kind: 'usb', input: 'usb', deviceId: 'x', appId: 'com.webos.app.mediadiscovery' }] } });
      if (url.pathname === '/api/bar/eject') {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        asked.push(route.request().postDataJSON());
        return new Promise(resolve => { answer = () => resolve(route.fulfill({ headers, json: { ok: works } })); });
      }
      return route.fulfill({ headers, json: {} });
    });
    const tile = () => page.evaluate(() => document.querySelector('.tile.focus .nm').textContent);
    try {
      await page.goto(base + '/assets/inputbar-app/index.html');
      await page.waitForFunction(() => document.querySelectorAll('.tile').length === 3);
      await page.keyboard.press('ArrowLeft');
      await page.clock.runFor(1500);
      if (await tile() !== 'Eject') problems.push(name + 'no Eject tile beside the drive: ' + await tile());
      if (asked.length || await page.evaluate(() => window.launches.length)) problems.push(name + 'stepping onto the tile did something');
      await page.keyboard.press('Enter');
      if (await tile() !== 'Ejecting…') problems.push(name + 'does not say it is ejecting: ' + await tile());
      for (let i = 0; i < 100 && !answer; i++) await new Promise(r => setTimeout(r, 20));
      if (JSON.stringify(asked) !== '[{"id":"usb:stick"}]') problems.push(name + 'asked for ' + JSON.stringify(asked));
      await page.clock.runFor(8000);
      if (await page.evaluate(() => window.wasClosed)) problems.push(name + 'closed before the TV answered');
      answer();
      const said = works ? 'Safe to remove' : 'Could not eject';
      await page.waitForFunction(t => document.querySelector('.tile.focus .nm').textContent === t, said, { timeout: 3000, polling: 50 })
        .catch(async () => problems.push(name + 'says ' + await tile() + ', not ' + said));
      await page.clock.runFor(3500);
      if (!await page.evaluate(() => window.wasClosed)) problems.push(name + 'did not close afterwards');
    } finally {
      await page.close();
    }
  }
}
async function visitInputBarSwitchOnOk(browser, base, problems) {
  for (const onOk of [false, true]) {
    const name = 'Input bar, ' + (onOk ? 'switch only on OK' : 'switch after a step') + ': ';
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => problems.push(name + e.message));
    await page.clock.install();
    await page.addInitScript(() => {
      window.launches = [];
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function (uri, body) { window.launches.push(JSON.parse(body).id); };
      window.close = function () { window.closed = true; };
    });
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 2, devices: ['hdmi2'], behindHome: false } });
      if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: { ok: true, layout: onOk ? { inputBarSwitchOnOk: true } : {}, order: { dev: ['hdmi1', 'hdmi2'] },
        devices: [{ id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'Mac', input: 'hdmi2', port: 2 }] } });
      return route.fulfill({ json: {} });
    });
    try {
      await page.goto(base + '/assets/inputbar-app/index.html');
      await page.waitForSelector('.tile.focus');
      await page.clock.runFor(500);
      await page.keyboard.press('ArrowLeft');
      await page.clock.runFor(1500);
      const afterStep = await page.evaluate(() => window.launches.slice());
      if (!onOk && afterStep.indexOf('com.webos.app.hdmi1') === -1) problems.push(name + 'did not switch a second after the step');
      if (onOk && afterStep.length) problems.push(name + 'switched without OK: ' + afterStep.join(', '));
      if (onOk) {
        await page.keyboard.press('Enter');
        await page.clock.runFor(100);
        const afterOk = await page.evaluate(() => window.launches.slice());
        if (afterOk.indexOf('com.webos.app.hdmi1') === -1) problems.push(name + 'OK did not switch');
      }
    } finally {
      await page.close();
    }
  }
}

async function visitInputBarPressCloses(browser, base, problems) {
  for (const closes of [false, true]) {
    const name = 'Input bar, a further press ' + (closes ? 'closes' : 'moves on') + ': ';
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => problems.push(name + e.message));
    await page.addInitScript(() => { window.close = () => { window.closeAsked = true; }; });
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 2, devices: ['hdmi2'], behindHome: false } });
      if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: { ok: true, layout: { inputBarPressCloses: closes }, order: { dev: ['hdmi1', 'hdmi2'] },
        devices: [{ id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'Mac', input: 'hdmi2', port: 2 }] } });
      return route.fulfill({ json: {} });
    });
    try {
      await page.goto(base + '/assets/inputbar-app/index.html');
      await page.waitForFunction(() => localStorage.getItem('glasshouse.inputbar'));
      const before = await page.locator('.tile.focus').textContent();
      const press = () => page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: {} })));
      await press();
      if (closes) {
        await page.waitForFunction(() => window.closeAsked);
        if (await page.locator('.tile.focus').textContent() !== before) problems.push(name + 'it moved as well');
        // One relaunch can reach the page twice: it opens the bar once, and closes it once.
        const twice = n => page.evaluate(n => {
          for (let i = 0; i < 2; i++) document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { pressCloses: true, press: n } }));
          return document.body.classList.contains('on');
        }, n);
        if (!await twice(1)) problems.push(name + 'the press after that did not open it');
        if (await twice(2)) problems.push(name + 'a press handed over twice did not close it');
        await page.evaluate(() => localStorage.removeItem('glasshouse.inputbar'));
        await twice(3);
        // Open, with what it asked the server for in.
        await page.waitForFunction(() => localStorage.getItem('glasshouse.inputbar'));
        const up = await page.evaluate(() => {
          const relaunch = detail => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail }));
          relaunch({ glasshouse: 'osd', level: 50 });
          relaunch({ glasshouse: 'osd', level: 'none' });
          relaunch({});
          return /\bon\b/.test(document.body.className);
        });
        if (!up) problems.push(name + 'a press as the level bar faded out was lost');
      } else if (await page.locator('.tile.focus').textContent() === before) problems.push(name + 'it did not move');
    } finally {
      await page.close();
    }
  }
}

// The sound system's volume as a dial (lib/volumeoverlay.js): the level stays while muted, and is there again after.
async function visitVolumeDial(browser, base, problems) {
  const fail = m => problems.push('Volume dial: ' + m);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => { window.close = () => {}; });
  await page.route('http://localhost:8080/**', route => route.fulfill({ json: {} }));
  try {
    await page.goto(base + '/assets/inputbar-app/index.html');
    const show = (level, muted, style = 'dial', tone = {}) => page.evaluate(([level, muted, style, tone]) => {
      document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'osd', what: 'volume', style, level, muted, ...tone } }));
      const css = s => getComputedStyle(document.querySelector(s));
      const face = css(style === 'vertical' ? '#osd' : '#osddial');
      const surface = face.backgroundColor + ' ' + face.backgroundImage;
      if (style === 'vertical') {
        const rect = s => document.querySelector(s).getBoundingClientRect();
        const bar = rect('#osd');
        return { surface, number: document.querySelector('#onum').textContent,
          filled: Math.round(100 * rect('#ofill').height / rect('#osd .otrack').height),
          crossed: css('#osd .omute').display !== 'none', waves: css('#osd .owave').display !== 'none',
          right: 1920 - bar.right, middle: bar.top + bar.height / 2 };
      }
      const box = document.querySelector('#osddial').getBoundingClientRect();
      const fill = css('#rfill');
      return { surface, number: document.querySelector('#rnum').textContent, filled: fill.display === 'none' ? 0 : Math.round(100 - parseFloat(fill.strokeDashoffset) / 2.7332),
        dim: css('#rnum').opacity + ' ' + fill.opacity, crossed: css('#osddial .rmute').display !== 'none', waves: css('#osddial .rw1').display !== 'none',
        right: 1920 - box.right, bottom: 1080 - box.bottom, middle: box.top + box.height / 2 };
    }, [level, muted, style, tone]);
    const expect = (what, seen, wanted) => {
      for (const k in wanted) if (seen[k] !== wanted[k]) fail(what + ', ' + k + ' is ' + seen[k] + ', not ' + wanted[k]);
    };
    const shot = async name => { if (process.env.SHOTDIR) await page.screenshot({ path: process.env.SHOTDIR + '/dial-' + name + '.png' }); };
    if (process.env.SHOTDIR) await page.addStyleTag({ content: 'html{background:linear-gradient(120deg,#89b4d8,#e8d9b0 45%,#7a9a5b 60%,#3e5b2f)!important}' });
    const on = { number: '24', filled: 24, dim: '1 1', crossed: false, waves: true };
    expect('half step', await show(99.5, false), { number: '99.5' });
    expect('other fraction', await show(29.4, false), { number: '29' });
    expect('shown', await show(24, false), { ...on, right: 60, middle: 540 });
    await shot('on');
    expect('muted', await show(24, true), { number: '24', filled: 24, dim: '0.4 0.4', crossed: true, waves: false });
    await shot('muted');
    expect('unmuted at the same level', await show(24, false), on);
    expect('at 0', await show(0, false), { number: '0', filled: 0, crossed: false, waves: false });
    expect('at 100', await show(100, false), { number: '100', filled: 100 });
    expect('at the bottom right', await show(24, false, 'dial-corner'), { ...on, right: 60, bottom: 60 });
    await shot('corner');
    expect('pill at 0', await show(0, false, 'vertical'), { number: '0', filled: 0, crossed: false, right: 60, middle: 540 });
    expect('pill muted', await show(24, true, 'vertical'), { number: '24', filled: 24, crossed: true, waves: false });
    expect('pill at 100', await show(100, false, 'vertical'), { number: '100', filled: 100, crossed: false, waves: true });
    // Appearance can change between presses without the level changing.
    for (const style of ['vertical', 'dial', 'dial-corner']) {
      const graphite = await show(24, false, style);
      const blue = await show(24, false, style, { blueGrey: true });
      if (new Set([graphite.surface, blue.surface, 'rgb(0, 0, 0) none']).size !== 3) fail(style + ' did not distinguish all three colours');
      expect(style + ' black', await show(24, false, style, { black: true }), { surface: 'rgb(0, 0, 0) none' });
      expect(style + ' back to graphite', await show(24, false, style), { surface: graphite.surface });
    }
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// The volume's window stays up between levels while the server sends them, takes no keys, and closes when told.
async function visitVolumeLevels(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Volume levels: ' + m);
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => {
    window.closed_ = 0;
    window.close = () => { window.closed_++; };
    window.set = {};
    window.PalmSystem = { launchParams: '{"preload":"full"}', setWindowProperty: (k, v) => { window.set[k] = v; } };
    window.streams = [];
    window.EventSource = class { constructor(url) { this.url = url; this.on = {}; window.streams.push(this); }
      addEventListener(n, f) { this.on[n] = f; } close() { this.shut = true; } };
  });
  await page.clock.install();
  await page.route('http://localhost:8080/**', route => route.fulfill({ json: {} }));
  try {
    await page.goto(base + '/assets/inputbar-app/index.html');
    const state = () => page.evaluate(() => ({ number: document.querySelector('#onum').textContent, up: /\bosdon\b/.test(document.body.className),
      dot: getComputedStyle(document.querySelector('#dot')).display,
      closed: window.closed_, streams: window.streams.length, shut: !!window.streams[window.streams.length - 1]?.shut, focus: window.set.needFocus, type: String(window.set._WEBOS_WINDOW_TYPE).slice(19) }));
    const params = (level, seq) => ({ glasshouse: 'osd', what: 'volume', style: 'vertical', level, seq });
    const launch = p => page.evaluate(p => { document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: p })); }, p);
    const send = p => page.evaluate(p => window.streams[window.streams.length - 1].onmessage({ data: JSON.stringify(p) }), p);
    const expect = async (what, wanted) => { const seen = await state(); for (const k in wanted) if (seen[k] !== wanted[k]) fail(what + ', ' + k + ' is ' + seen[k] + ', not ' + wanted[k]); };
    await expect('preloaded', { dot: 'none' });
    await launch({ glasshouse: 'osd', what: 'volume', ready: true, seq: 7 });
    await expect('opened ahead', { up: false, dot: 'block', closed: 0, streams: 1, focus: 'false', type: 'FLOATING' });
    await send(params(19, 7));
    await expect('the last level again', { up: false, dot: 'block' });
    await page.evaluate(() => window.streams.pop().on.close());
    await expect('closed unseen', { closed: 1, dot: 'none' });
    await page.evaluate(() => { window.closed_ = 0; });
    await launch(params(20, 1));
    await expect('launched', { number: '20', up: true, dot: 'block', streams: 1, focus: 'false' });
    await send(params(22, 3));
    await launch(params(21, 2));
    await expect('an earlier level arriving late', { number: '22', up: true, streams: 1 });
    await page.clock.runFor(3000);
    await expect('between presses', { up: false, dot: 'block', closed: 0, shut: false });
    await send(params(23, 4));
    await expect('the next press', { number: '23', up: true, closed: 0 });
    await page.clock.runFor(3000);
    await page.evaluate(() => window.streams[0].on.close());
    await expect('told to close', { closed: 1, shut: true, dot: 'none' });
    await launch(params(24, 5));
    await launch({ glasshouse: 'voice' });
    await expect('opened for something else', { up: false, dot: 'none', streams: 2, shut: true, focus: 'true', type: 'FLOATING' });
    await page.evaluate(() => { document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'osd', what: 'volume', style: 'vertical', level: 25, seq: 6 } })); });
    await page.clock.runFor(1000);
    const sent = page.waitForRequest(r => /volumeoverlay\/key$/.test(r.url()));
    await page.keyboard.press('ArrowRight');
    const key = (await sent).postDataJSON();
    if (key.keyCode !== 39 || key.unexpected !== true) fail('a key taken was sent as ' + JSON.stringify(key));
    await expect('a key taken', { up: false, dot: 'none', shut: true });
    await page.clock.runFor(1000);
    const ready = { glasshouse: 'osd', what: 'volume', ready: true, seq: 6 };
    await launch(ready);
    await expect('opened ahead again', { shut: false, dot: 'block', focus: 'false' });
    // Both in one go: the input bar is still waiting for its row when the volume's window is asked for.
    await page.evaluate(ready => { for (const detail of [{}, ready]) document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail })); }, ready);
    await expect('the input bar opened over it', { shut: true, dot: 'none', focus: 'true', type: 'FLOATING' });
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// A C1 can leave the bar without a window until the page changes again, so it is drawn again twice as it opens.
async function visitInputBarDrawnAgain(browser, base, problems) {
  const name = 'Input bar, drawn again: ';
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push(name + e.message));
  await page.addInitScript(() => {
    window.close = () => {};
    window.again = window.activated = 0;
    window.PalmSystem = { launchParams: '{"preload":"full"}', activate: () => { window.activated++; } };
    // An input asked for that has not answered yet, with the bar still up.
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = () => {};
    Object.defineProperty(document, 'hidden', { get: () => window.noWindow === true });
    document.addEventListener('DOMContentLoaded', () => {
      let was = false;
      new MutationObserver(() => {
        const is = document.body.classList.contains('again');
        if (is && !was) {
          window.again++;
          if (getComputedStyle(document.getElementById('bar')).opacity < 1) window.faded = true;
        }
        was = is;
      }).observe(document.body, { attributes: true });
    });
  });
  await page.route('http://localhost:8080/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/assets/devicons.js') return route.continue({ url: base + path });
    if (path === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 1, behindHome: false } });
    if (path === '/api/home/catalogue') return route.fulfill({ json: { ok: true, layout: {}, order: { dev: ['hdmi1', 'hdmi2'] },
      devices: [{ id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'Mac', input: 'hdmi2', port: 2 }] } });
    return route.fulfill({ json: {} });
  });
  try {
    await page.clock.install();
    await page.goto(base + '/assets/inputbar-app/index.html');
    await page.waitForFunction(() => window.glasshouseDevIcon);
    await page.clock.runFor(1000);
    if (await page.evaluate(() => window.again + window.activated)) problems.push(name + 'a preloaded page nobody opened was drawn');
    // In one step, as the clock also runs on between two.
    const act = (...steps) => page.evaluate(steps => steps.forEach(step => {
      if (step === 'open') document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: {} }));
      else if (step === 'no window') window.noWindow = true;
      else document.dispatchEvent(Object.assign(new Event('keydown'), { keyCode: step }));
    }), steps);
    const RIGHT = 39, OK = 13, BACK = 461;
    const expect = async (what, again, activated) => {
      const got = await page.evaluate(() => { const n = [window.again, window.activated]; window.again = window.activated = 0; return n; });
      if (got[0] !== again || got[1] !== activated) problems.push(name + what + ': drawn again ' + got[0] + ' and activated ' + got[1] + ' times, not ' + again + ' and ' + activated);
    };
    await act('open');
    await page.waitForFunction(() => document.body.classList.contains('on'));
    await page.clock.runFor(1000);
    // Each press activates the window too.
    await expect('opened', 2, 3);
    if (!await page.evaluate(() => window.faded)) problems.push(name + 'nothing on the bar changed');
    await act(BACK);
    await page.clock.runFor(1000);
    await act('open', BACK);
    await page.clock.runFor(1000);
    await expect('closed at once', 0, 1);
    await act('open', BACK, 'open');
    await page.clock.runFor(1000);
    await expect('closed and opened again', 2, 4);
    await act(BACK);
    await page.clock.runFor(1000);
    await act('open', RIGHT, OK);
    await page.clock.runFor(1000);
    await expect('an input chosen', 0, 1);
    await page.clock.runFor(1000);
    await act('open', 'no window');
    await page.clock.runFor(1000);
    await expect('its window gone', 0, 1);
  } finally {
    await page.close();
  }
}

async function visitAppSwitcher(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const writes = [];
  page.on('pageerror', e => problems.push('App switcher: ' + e.message));
  await page.addInitScript(() => {
    window.PalmSystem = { launchParams: '{"preload":"full"}' };
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = (uri, body) => { window.launched = JSON.parse(body).id; };
    window.close = () => {};
  });
  await page.route('http://localhost:8080/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/assets/devicons.js') return route.continue({ url: base + path });
    if (path === '/api/home/switcher/close') {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/home/switcher') return route.fulfill({ json: {
      ok: true, title: 'App switcher', close: 'Close', empty: 'Nothing is open',
      cards: [{ id: 'music', name: 'Music', canClose: true, image: '/missing' },
        { id: 'com.webos.app.hdmi1', name: 'Console', input: true, port: 1 },
        { id: 'video', name: 'Films' }, { id: 'photos', name: 'Photos' }, { id: 'radio', name: 'Radio' }]
    } });
    return route.fulfill({ status: 404 });
  });
  try {
    await page.goto(base + '/assets/inputbar-app/index.html');
    const open = () => page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'switcher' } })));
    await open();
    await page.waitForSelector('.sc.picked');
    const picked = () => page.textContent('.sc.picked .sc-name');
    if (await picked() !== 'Music') problems.push('Switcher missed first item');
    await page.keyboard.press('ArrowLeft');
    if (await picked() !== 'Radio') problems.push('Switcher did not wrap');
    await open();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Backspace');
    if (writes.length || await page.locator('.armed').count()) problems.push('Back did not cancel close');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.sc:nth-child(5)', { state: 'detached' });
    if (writes.length !== 1 || writes[0].id !== 'music' || await picked() !== 'Console') problems.push('Wrong app closed or focus lost');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    if (await page.evaluate(() => window.launched) !== 'com.webos.app.hdmi1' || writes.length !== 1) problems.push('Input not launched safely');
  } finally {
    await page.close();
  }
}

// The Input bar and the app switcher: a click off them closes them, one on them between the tiles does nothing, and
// one after the wheel or the button has moved the highlight is OK on it, wherever the pointer rests.
async function visitOverlayClicks(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Clicks off the bars: ' + e.message));
  await page.addInitScript(() => {
    window.launches = [];
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = (uri, body) => window.launches.push(JSON.parse(body).id);
    window.close = () => { window.isClosed = true; };
  });
  await page.route('http://localhost:8080/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + url.pathname });
    if (url.pathname === '/api/home/switcher') return route.fulfill({ json: { ok: true, title: 'App switcher', close: 'Close', empty: 'Nothing is open',
      cards: [{ id: 'music', name: 'Music', canClose: true }, { id: 'video', name: 'Films' }, { id: 'photos', name: 'Photos' }] } });
    if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 1, devices: ['hdmi1'] } });
    return route.fulfill({ json: { ok: true, layout: { inputBarSwitchOnOk: true }, devices: [
      { id: 'hdmi1', input: 'hdmi1', port: 1, name: 'Console' }, { id: 'hdmi2', input: 'hdmi2', port: 2, name: 'Mac' }] } });
  });
  const state = () => page.evaluate(() => ({ closed: !!window.isClosed, launches: window.launches }));
  const press = detail => page.evaluate(d => { document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: d })); }, detail);
  try {
    for (const [name, detail, panel, tile] of [['Input bar', {}, '#tiles', '.tile.focus'], ['App switcher', { glasshouse: 'switcher' }, '#switcher', '.sc.picked']]) {
      const open = async () => {
        await page.goto(base + '/assets/inputbar-app/index.html');
        if (detail.glasshouse) await press(detail);
        await page.waitForSelector(tile);
        await page.waitForTimeout(100);
      };
      await open();
      const box = await page.locator(panel).boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + 5);
      await page.waitForTimeout(250);
      let now = await state();
      if (now.closed || now.launches.length) problems.push(name + ': a click between the tiles did something (' + JSON.stringify(now) + ')');
      await page.mouse.click(300, 200);
      await page.waitForTimeout(300);
      now = await state();
      if (!now.closed || now.launches.length) problems.push(name + ': a click off it did not just close it (' + JSON.stringify(now) + ')');
      await open();
      await page.mouse.move(300, 200);
      // A second press this soon would be taken for the first again.
      await page.waitForTimeout(900);
      await press(detail);
      await page.mouse.move(306, 203);
      await page.mouse.click(306, 203);
      await page.waitForTimeout(100);
      now = await state();
      if (now.launches.length !== 1 || !/video|hdmi2/.test(now.launches[0])) problems.push(name + ': after a step, a click did not open the highlighted one (' + JSON.stringify(now) + ')');
    }
    await page.goto(base + '/assets/inputbar-app/index.html');
    await press({ glasshouse: 'switcher' });
    await page.waitForSelector('.sc.picked');
    await page.mouse.move(300, 200);
    await page.mouse.wheel(0, 120);
    await page.waitForSelector('.sc.picked[data-i="1"]');
    await page.mouse.click(500, 200);
    await page.waitForTimeout(300);
    const after = await state();
    if (!after.closed || after.launches.length) problems.push('App switcher: with the pointer moved away after the wheel, a click off it did not close it (' + JSON.stringify(after) + ')');
  } finally {
    await page.close();
  }
}

async function visitPreviousInput(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Previous input: ' + e.message));
  await page.clock.install();
  await page.addInitScript(() => {
    window.launches = [];
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = (uri, body) => window.launches.push(JSON.parse(body).id);
    window.close = () => {};
  });
  let previousCard = 'player';
  await page.route('http://localhost:8080/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + url.pathname });
    if (url.pathname === '/api/home/now' && url.searchParams.get('inputbar') === '1')
      return route.fulfill({ json: { kind: 'app', appId: 'other', previousCard } });
    return route.fulfill({ json: { layout: { inputBarPrevious: true, hidden: { dev: ['hdmi2'] } },
      apps: [{ id: 'player', title: 'Music & TV' }], devices: [
        { id: 'hdmi1', input: 'hdmi1', port: 1, name: 'Console' },
        { id: 'hdmi2', input: 'hdmi2', port: 2, name: 'Hidden' }
      ] } });
  });
  try {
    for (const [id, title] of [['player', 'Music & TV'], ['com.webos.app.hdmi1', 'Console'], ['com.webos.app.hdmi2', null]]) {
      previousCard = id;
      await page.goto(base + '/assets/inputbar-app/index.html');
      await page.waitForSelector('.tile.focus');
      const first = page.locator('.tile').first();
      if (!title) {
        if (await page.locator('.tile').count() !== 1) problems.push('Previous input revealed a hidden input');
        continue;
      }
      if (await first.locator('.selected .nm').textContent() !== title || await first.locator('.selected .path').textContent() !== 'Back to')
        problems.push('Wrong previous destination for ' + id);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      await page.clock.runFor(1500);
      if (await page.evaluate(() => window.launches.length || localStorage.getItem('glasshouse.inputbar')))
        problems.push('Previous input opened automatically or was cached');
      await page.keyboard.press('Enter');
      if (await page.evaluate(() => window.launches.join()) !== id) problems.push('OK did not open ' + id);
    }
  } finally {
    await page.close();
  }
}

// Over LG's Live TV, where the TV's own channels play in Glasshouse: the TV tile of both bars opens Glasshouse, or Live TV where its app is not there, but not where it is already starting. With Glasshouse in front, the Input bar's opens nothing.
async function visitBarsTvTile(browser, base, problems) {
  for (const bar of ['inputbar', 'homebar']) {
    for (const state of ['installed', 'missing', 'starting', 'in front']) {
      if (state === 'in front' && bar === 'homebar') continue;
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      page.on('pageerror', e => problems.push(bar + ' TV tile: ' + e.message));
      await page.addInitScript(state => {
        window.launches = [];
        window.barClosed = false;
        window.PalmServiceBridge = function () {};
        window.PalmServiceBridge.prototype.call = function (uri, body) {
          const id = JSON.parse(body).id;
          if (/applicationManager\/launch$/.test(uri)) window.launches.push(id);
          if (id === 'com.tvweb.iptv' && JSON.parse(body).params.glasshouse !== 'tv') window.launches.push('without tv');
          const refused = id === 'com.tvweb.iptv' && { missing: -101, starting: -203 }[state];
          this.onservicecallback(JSON.stringify(refused ? { returnValue: false, errorCode: refused } : { returnValue: true }));
        };
        window.close = function () { window.barClosed = true; };
      }, state);
      await page.route('http://localhost:8080/**', route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
        if (url.pathname === '/api/home/now') return route.fulfill({ json: state === 'in front' ? { kind: 'app', appId: 'com.tvweb.iptv', behindHome: false } : { kind: 'channel', behindHome: false } });
        if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: { ok: true, apps: [], layout: {}, order: { app: [], dev: ['tv', 'hdmi1'] },
          devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0, opens: 'com.tvweb.iptv' }, { id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }] } });
        return route.fulfill({ json: {} });
      });
      try {
        await page.goto(base + '/assets/' + bar + '-app/index.html');
        await page.waitForSelector('.tile.focus');
        await page.waitForFunction(() => /\bon\b/.test(document.body.className));
        await page.evaluate(() => document.querySelector('.tile[data-i="0"]').click());
        const want = { installed: 'com.tvweb.iptv', missing: 'com.tvweb.iptv,com.webos.app.livetv', starting: 'com.tvweb.iptv', 'in front': '' }[state];
        const opened = await page.waitForFunction(w => window.barClosed && window.launches.join() === w, want, { timeout: 2000 }).then(() => true, () => false);
        if (!opened) problems.push(bar + ' TV tile, Glasshouse IPTV ' + state + ': opened ' + await page.evaluate(() => window.launches.join()) + ', not ' + want);
      } finally {
        await page.close();
      }
    }
  }
}

async function visitInputBarBehindHome(browser, base, problems) {
  for (const behindHome of [true, false]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const name = 'Input bar ' + (behindHome ? 'over Home' : 'over HDMI 2') + ': ';
    page.on('pageerror', e => problems.push(name + e.message));
    await page.addInitScript(() => {
      window.launches = [];
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function (uri, body) { window.launches.push(JSON.parse(body).id); };
      window.close = function () { window.closed = true; };
    });
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 2, devices: ['hdmi2'], behindHome } });
      if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: { ok: true, layout: behindHome ? {} : { inputBarTransparent: true, surfaceTone: 'blue-grey' }, order: { dev: ['TV', 'hdmi1', 'hdmi2'] },
        devices: [{ id: 'TV', name: 'Live TV', tuner: true }, { id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'Mac', input: 'hdmi2', port: 2 }] } });
      return route.fulfill({ json: {} });
    });
    try {
      await page.goto(base + '/assets/inputbar-app/index.html');
      await page.waitForSelector('.tile.focus');
      if (await page.locator('.tile').count() !== 3 || await page.locator('.tile').first().locator('.head:not([aria-hidden]) .nm').textContent() !== 'Live TV') problems.push(name + 'Live TV was not shown');
      if (await page.locator('.tile').first().locator('.path').count() !== 0) problems.push(name + 'Live TV showed an HDMI path');
      const visual = await page.evaluate(() => {
        const unfocused = document.querySelector('.tile:not(.focus)');
        const style = getComputedStyle(unfocused);
        const dock = getComputedStyle(document.getElementById('tiles'));
        return { transparent: document.body.classList.contains('transparent'), opacity: style.opacity,
          tile: style.backgroundColor, dock: dock.backgroundColor, gradient: dock.backgroundImage !== 'none' };
      });
      if (behindHome && (visual.transparent || visual.opacity !== '1' || !visual.gradient || visual.tile !== 'rgb(35, 37, 40)')) problems.push(name + 'default tiles were not opaque (' + JSON.stringify(visual) + ')');
      if (!behindHome && (!visual.transparent || visual.opacity !== '1' || visual.gradient || visual.tile !== 'rgba(37, 46, 57, 0.72)' || visual.dock !== 'rgba(12, 18, 27, 0.38)')) problems.push(name + 'transparent tiles were not enabled (' + JSON.stringify(visual) + ')');
      const focused = await page.textContent('.tile.focus .nm');
      if (focused !== 'Mac') problems.push(name + 'the bar opened on ' + focused + ', not the input last watched');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
      const launches = await page.evaluate(() => window.launches);
      if (behindHome && launches.indexOf('com.webos.app.hdmi2') === -1) problems.push(name + 'OK on HDMI 2 did not switch to it');
      if (!behindHome && launches.length) problems.push(name + 'OK on the input on screen launched ' + launches.join(', '));
      if (!behindHome) {
        await page.goto(base + '/assets/inputbar-app/index.html');
        await page.waitForSelector('.tile.focus');
        const mid = await page.evaluate(() => {
          const tiles = Array.from(document.querySelectorAll('#tiles .tile'));
          const hits = tiles.map(t => {
            const r = t.getBoundingClientRect();
            const el = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
            return !!(el && t.contains(el));
          });
          const mr = tiles[1].getBoundingClientRect();
          return { allHit: hits.every(Boolean), x: Math.round(mr.left + mr.width / 2), y: Math.round(mr.top + mr.height / 2) };
        });
        if (!mid.allHit) problems.push(name + 'pointer hit blocked on input tiles');
        await page.mouse.move(mid.x, mid.y);
        await page.waitForFunction(() => document.querySelectorAll('#tiles .tile')[1].classList.contains('focus'));
        await page.mouse.click(mid.x, mid.y);
        await page.waitForTimeout(300);
        const clickLaunches = await page.evaluate(() => window.launches);
        if (clickLaunches.indexOf('com.webos.app.hdmi1') === -1) problems.push(name + 'clicking hovered HDMI 1 did not launch it');

        await page.evaluate(() => { window.launches = []; });
        await page.goto(base + '/assets/inputbar-app/index.html');
        await page.waitForSelector('.tile.focus');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Enter');
        await page.waitForTimeout(300);
        const tvLaunches = await page.evaluate(() => window.launches);
        if (tvLaunches.indexOf('com.webos.app.livetv') === -1) problems.push(name + 'OK on Live TV did not launch livetv');
      }
    } finally {
      await page.close();
    }
  }
  // Six or more inputs stack into two rows and step vertically with Up and Down.
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Input bar (two rows): ' + e.message));
  await page.addInitScript(() => {
    window.launches = [];
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = function (uri, body) {
      window.launches.push({ uri, body: JSON.parse(body) });
      if (this.onservicecallback) this.onservicecallback(JSON.stringify({ returnValue: true }));
    };
    window.close = function () { window.closed = true; };
  });
  await page.route('http://localhost:8080/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
    if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 1, devices: ['hdmi1'], behindHome: false } });
    if (url.pathname === '/api/home/catalogue') {
      return route.fulfill({
        json: {
          ok: true,
          layout: {},
          order: { dev: ['TV', 'hdmi1', 'hdmi2', 'dms:sonos', 'airplay', 'allinputs'] },
          devices: [
            { id: 'TV', name: 'Live TV', tuner: true },
            { id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 },
            { id: 'hdmi2', name: 'Mac', input: 'hdmi2', port: 2 },
            { id: 'dms:sonos', name: 'Sonos', kind: 'dms', appId: 'com.webos.app.mediadiscovery', deviceId: 'SONOS_1', port: 0 },
            { id: 'airplay', name: 'AirPlay', kind: 'airplay', appId: 'airplay', port: 0 },
            { id: 'allinputs', name: 'All Inputs', kind: 'allinputs', appId: 'com.webos.app.homeconnect', port: 0 }
          ]
        }
      });
    }
    return route.fulfill({ json: {} });
  });
  try {
    await page.goto(base + '/assets/inputbar-app/index.html');
    await page.waitForSelector('.tile.focus');
    const rowState = await page.evaluate(() => ({
      tworow: document.body.classList.contains('tworow'),
      breaks: document.querySelectorAll('#tiles br').length,
      dmsSub: document.querySelectorAll('.tile')[3].querySelector('.path').textContent
    }));
    if (!rowState.tworow || rowState.breaks !== 1) problems.push('Input bar: 6 inputs did not switch to two-row layout (' + JSON.stringify(rowState) + ')');
    if (rowState.dmsSub !== 'Media server') problems.push('Input bar: media server subtitle was ' + rowState.dmsSub);
    const warm = await page.evaluate(() => {
      const row = document.getElementById('tiles');
      const current = row.querySelector('.now');
      const observer = new MutationObserver(() => {});
      observer.observe(row, { attributes: true, subtree: true, attributeFilter: ['class'] });
      const key = keyCode => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode }));
      key(39);
      key(37);
      const fast = row.classList.contains('fast');
      observer.takeRecords();
      key(39);
      const writes = observer.takeRecords().filter(r => r.target !== row).length;
      observer.disconnect();
      key(461);
      document.dispatchEvent(new CustomEvent('webOSRelaunch'));
      return { fast, writes, reused: current === row.querySelector('.focus.now') };
    });
    if (!warm.fast || warm.writes !== 2 || !warm.reused) problems.push('Input bar: focus and warm reopen ' + JSON.stringify(warm));
    // Focus starts on HDMI 1 (index 1); Down jumps to AirPlay (index 4), Right moves to All Inputs (index 5).
    await page.keyboard.press('ArrowDown');
    const visibleLabels = await page.evaluate(() => Array.from(document.querySelectorAll('.tile .selected'))
      .filter(face => getComputedStyle(face).opacity === '1').map(face => face.querySelector('.nm').textContent));
    if (visibleLabels.join(',') !== 'AirPlay') problems.push('Input bar highlight: ' + JSON.stringify(visibleLabels));
    const afterDown = await page.textContent('.tile.focus .nm');
    if (afterDown !== 'AirPlay') problems.push('Input bar: ArrowDown moved to ' + afterDown + ' instead of AirPlay');
    await page.keyboard.press('ArrowUp');
    const afterUp = await page.textContent('.tile.focus .nm');
    if (afterUp !== 'HDMI 1') problems.push('Input bar: ArrowUp moved to ' + afterUp + ' instead of HDMI 1');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    const launches = await page.evaluate(() => window.launches);
    if (!launches.some(l => l.uri === 'luna://airplay.service/showAirplayPage')) problems.push('Input bar: OK on AirPlay did not call showAirplayPage');
  } finally {
    await page.close();
  }
}

async function visitHomeBarPrewarm(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Glasshouse Bar: ' + e.message));
  let port = 1, iconHits = 0, catHits = 0;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.addInitScript(() => {
    window.PalmSystem = { launchParams: '{"preload":"full"}' };
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = function (uri, body) {
      if (this.onservicecallback) this.onservicecallback(JSON.stringify({ returnValue: true }));
    };
    window.close = function () { window.closed = true; };
  });
  await page.route('http://localhost:8080/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
    if (url.pathname === '/api/home/icon') {
      iconHits++;
      return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    }
    if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port, behindHome: false } });
    if (url.pathname === '/api/home/catalogue') {
      catHits++;
      return route.fulfill({
        json: {
          ok: true,
          layout: { inputBarTransparent: port === 1 },
          order: { app: ['app1'], dev: ['hdmi1', 'hdmi2'] },
          apps: [{ id: 'app1', title: 'Test App', icon: '/api/home/icon?id=app1' }],
          devices: [
            { id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 },
            { id: 'hdmi2', name: 'HDMI 2', input: 'hdmi2', port: 2 }
          ]
        }
      });
    }
    return route.fulfill({ json: {} });
  });
  try {
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForSelector('#row .ico');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 3);
    const pre = await page.evaluate(() => {
      window.__icoNode = document.querySelector('#row .ico');
      return { on: document.body.classList.contains('on'), tiles: document.querySelectorAll('#row .tile').length };
    });
    if (!await page.evaluate(() => getComputedStyle(document.getElementById('bar')).backgroundColor === 'rgba(17, 18, 20, 0.38)' &&
      JSON.parse(localStorage.getItem('glasshouse.homebar')).transparent)) problems.push('Glasshouse Bar: transparent dock was not preloaded and cached');
    if (pre.on) problems.push('Glasshouse Bar: showed window during preload');
    if (pre.tiles !== 3 || iconHits < 1 || catHits < 1) problems.push('Glasshouse Bar: did not prewarm row and icons while hidden');
    port = 2;
    const beforeCat = catHits;
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch')));
    await page.waitForSelector('body.on');
    await page.waitForFunction(n => window.performance.getEntriesByType('resource').filter(r => r.name.indexOf('/api/home/catalogue') !== -1).length > n, beforeCat);
    const post = await page.evaluate(() => ({
      sameNode: document.querySelector('#row .ico') === window.__icoNode,
      nowNames: Array.from(document.querySelectorAll('#row .tile.now')).map(el => el.getAttribute('aria-label')),
      closed: !!window.closed
    }));
    if (await page.locator('html.transparent').count()) problems.push('Glasshouse Bar: transparency stayed on after a settings change');
    if (!post.sameNode) problems.push('Glasshouse Bar: redrew icon DOM node when opened with changed active input');
    if (post.nowNames.length !== 1 || post.nowNames[0] !== 'HDMI 2') problems.push('Glasshouse Bar: active input dot was ' + JSON.stringify(post.nowNames));
    if (post.closed) problems.push('Glasshouse Bar: closed on first open');

    // A preload relaunch while open is ignored; distinct keyfilter press ids
    // toggle immediately (even within 200 ms) while duplicates of the same press do not.
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { preload: 'full' } })));
    const afterPreload = await page.evaluate(() => ({ cls: document.body.className, closed: !!window.__closed }));
    if (afterPreload.cls !== 'on' || afterPreload.closed) problems.push('Glasshouse Bar: preload relaunch toggled bar: ' + JSON.stringify(afterPreload));

    await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'bar', press: 10 } })));
    const afterClose = await page.evaluate(() => document.body.className);
    if (afterClose !== '') problems.push('Glasshouse Bar: rapid press 10 did not start close: ' + JSON.stringify(afterClose));

    await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'bar', press: 10 } })));
    const afterDup = await page.evaluate(() => document.body.className);
    if (afterDup !== '') problems.push('Glasshouse Bar: duplicate press 10 cancelled close: ' + JSON.stringify(afterDup));

    await page.evaluate(() => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'bar', press: 11 } })));
    await page.waitForTimeout(200);
    const afterReopen = await page.evaluate(() => ({ cls: document.body.className, closed: !!window.__closed }));
    if (afterReopen.cls !== 'on' || afterReopen.closed) problems.push('Glasshouse Bar: rapid press 11 did not cancel fade-out: ' + JSON.stringify(afterReopen));
  } finally {
    await page.close();
  }
}

// AirPlay is an app and an input under one id: hidden as an app, it stays out
// of the Bar, and where only the input has it, it is drawn as an input with its
// icon (#1500, #1502). Screen Share opens with its launch parameters.
// A row longer than the screen moves a tile a notch of the wheel, and steps
// along while the pointer rests at its far end, as Glasshouse Home's does
// (#1500, #1531).
async function visitHomeBarScroll(browser, base, problems) {
  const fail = what => problems.push('Glasshouse Bar scrolling: ' + what);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => {
    window.PalmSystem = { launchParams: '{}' };
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = function () {
      if (this.onservicecallback) this.onservicecallback(JSON.stringify({ returnValue: true }));
    };
    window.close = function () {};
  });
  const apps = Array.from({ length: 16 }, (_, i) => ({ id: 'app' + i, title: 'App ' + i }));
  let devices = [];
  let layout = {}, bar1;
  await page.route('http://localhost:8080/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
    if (url.pathname === '/api/home/now') return route.fulfill({ json: {} });
    if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: { ok: true, layout, bar: bar1, order: { app: apps.map(a => a.id), dev: devices.map(d => d.id) }, apps, devices } });
    return route.fulfill({ json: {} });
  });
  const shift = () => page.evaluate(() => {
    const m = /translateX\((-?[\d.]+)px\)/.exec(document.getElementById('row').style.transform || '');
    return m ? -parseFloat(m[1]) : 0;
  });
  try {
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 16 && document.body.className.indexOf('on') !== -1);
    await page.mouse.move(960, 900);
    const moved = what => page.waitForFunction(w => (document.getElementById('row').style.transform || '') !== w,
      what, { timeout: 2000 }).then(() => true, () => false);
    let before = await page.evaluate(() => document.getElementById('row').style.transform || '');
    await page.mouse.wheel(0, 120);
    await moved(before);
    const afterWheel = await shift();
    if (!(afterWheel > 0)) fail('a notch of the wheel did not move the row (shift ' + afterWheel + ')');
    before = await page.evaluate(() => document.getElementById('row').style.transform || '');
    await page.mouse.wheel(0, -120);
    await moved(before);
    if (await shift() !== 0) fail('a notch back did not return the row (shift ' + await shift() + ')');
    const bar = await page.evaluate(() => { const r = document.getElementById('bar').getBoundingClientRect(); return { y: r.top + r.height / 2 }; });
    await page.mouse.move(1900, bar.y);
    await page.waitForTimeout(700);
    const atEdge = await shift();
    if (!(atEdge > afterWheel)) fail('resting at the far end did not step the row along (shift ' + atEdge + ')');
    await page.mouse.move(960, bar.y);
    const stopped = await shift();
    await page.waitForTimeout(500);
    if (await shift() !== stopped) fail('the row kept moving after the pointer left the end');
    // Smooth scrolling switched off on the Home tab: the row jumps rather than glides.
    if (await page.evaluate(() => document.getElementById('row').style.transition) === 'none') fail('the row does not glide with Smooth scrolling on');
    layout = { smoothScroll: false, surfaceTone: 'blue-grey' };
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 16 && document.body.className.indexOf('on') !== -1);
    if (await page.evaluate(() => document.getElementById('row').style.transition) !== 'none') fail('the row still glides with Smooth scrolling off');
    if (!await page.locator('#bar').evaluate(el => getComputedStyle(el).backgroundImage.includes('42, 53, 64'))) fail('blue-grey dock was not applied');
    // Focus wraps from the first tile to the last and from the last back to the first.
    await page.keyboard.press('ArrowLeft');
    const wrappedEnd = await page.evaluate(() => {
      const el = document.querySelector('#row .tile.focus');
      return el ? el.getAttribute('data-i') : null;
    });
    if (wrappedEnd !== '15' || !(await shift() > 0)) fail('Left from start did not wrap to end (focus ' + wrappedEnd + ', shift ' + await shift() + ')');
    await page.keyboard.press('ArrowRight');
    const wrappedStart = await page.evaluate(() => {
      const el = document.querySelector('#row .tile.focus');
      return el ? el.getAttribute('data-i') : null;
    });
    if (wrappedStart !== '0' || await shift() !== 0) fail('Right from end did not wrap to start (focus ' + wrappedStart + ', shift ' + await shift() + ')');
    devices = [{ id: 'hdmi1', name: 'HDMI 1', port: 1 }];
    // Inputs off for the bar: the row is the apps alone.
    layout = { smoothScroll: false, homeBarInputs: false };
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 16, null, { timeout: 3000 })
      .catch(() => fail('Inputs switched off left the inputs on the bar'));
    // An order of the bar's own: the input leads, highlighted, with a gap before the apps, and a hidden app is left out.
    layout = { smoothScroll: false, barOrder: ['hdmi1'], barHidden: ['app3'] };
    bar1 = ['hdmi1'].concat(apps.map(a => a.id));
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => {
      const row = Array.from(document.querySelectorAll('#row > *')).map(el => el.className);
      return row.length === 17 && /tile input.* focus/.test(row[0]) && row[1] === 'gap' && document.getElementById('caption').textContent === 'HDMI 1';
    }, null, { timeout: 3000 }).catch(() => fail('its own order did not put the input before the apps, less the one hidden'));
    // Between two apps, with no gaps, as there are no groups to set apart.
    layout = { smoothScroll: false, barOrder: ['app0', 'hdmi1'] };
    bar1 = ['app0', 'hdmi1'].concat(apps.slice(1).map(a => a.id));
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => {
      const row = Array.from(document.querySelectorAll('#row > *')).map(el => el.className);
      return row.length === 17 && /^tile input/.test(row[1]) && !row.includes('gap');
    }, null, { timeout: 3000 }).catch(() => fail('its own order did not put the input between two apps'));
    bar1 = undefined;
    // Input names stay visible with app labels off.
    layout = { smoothScroll: false, showAppLabels: false };
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 17 && !document.getElementById('caption').textContent);
    // Changing captions leaves the row geometry and existing tiles intact.
    await page.keyboard.press('ArrowLeft');
    const compactEnd = await shift();
    await page.waitForFunction(() => document.getElementById('caption').textContent === 'HDMI 1');
    const rightEdge = await page.evaluate(() => {
      const last = document.querySelector('#row .tile.input');
      window.__lastInput = last;
      return last.offsetLeft + last.offsetWidth;
    });
    if (compactEnd !== rightEdge - 1728) fail('wrong scroll limit with hidden labels');
    layout.showAppLabels = true;
    await page.evaluate(() => {
      [71, 72].forEach(press => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { press } })));
    });
    await page.waitForFunction(() => document.getElementById('caption').textContent === 'App 0' && document.body.className === 'on');
    if (await shift() !== 0 || !await page.evaluate(() => document.querySelector('#row .tile.focus').getAttribute('data-i') === '0')) {
      fail('warm reopen did not reset focus and scroll');
    }
    const nav = await page.evaluate(() => {
      const last = document.querySelector('#row .tile.input');
      const end = last.offsetLeft + last.offsetWidth - 1728;
      let reads = 0;
      for (const tile of document.querySelectorAll('#row .tile')) {
        for (const prop of ['offsetLeft', 'offsetWidth']) {
          const getter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop).get;
          Object.defineProperty(tile, prop, { get() { reads++; return getter.call(this); } });
        }
      }
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
      const wheel = document.getElementById('row').style.transform;
      document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 37 }));
      return { end, reads, wheel, reused: last === window.__lastInput };
    });
    if (!nav.reused || nav.end !== compactEnd || await shift() !== nav.end || nav.wheel !== 'translateX(-166px)' || nav.reads) {
      fail('warm row measurements after changing labels: ' + JSON.stringify(nav));
    }
    await page.keyboard.press('ArrowRight');
    await page.locator('#row .tile').nth(1).hover();
    await page.waitForFunction(() => document.getElementById('caption').textContent === 'App 1');
    apps.length = 2;
    devices = [];
    layout = { wheelDirection: 'vertical' };
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 2 && document.body.classList.contains('on'));
    const steps = await page.evaluate(() => [1, 1, -1].map(deltaY => {
      document.dispatchEvent(new WheelEvent('wheel', { deltaY }));
      return document.querySelector('#row .tile.focus').getAttribute('data-i');
    }));
    if (steps.join() !== '1,1,0') fail('short row should step along its only axis and stop at the end');
  } finally {
    await page.close();
  }
}

// The Bar's icons are images decoded in the frame that draws them, and it
// keeps them beside its cached row, so opened with nothing loaded (the icon
// server not answering) it still draws every one at once.
async function visitHomeBarIconsReady(browser, base, problems) {
  const fail = what => problems.push('Glasshouse Bar icons: ' + what);
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  let iconsUp = true;
  await context.addInitScript(() => {
    window.PalmSystem = { launchParams: '{}' };
    window.PalmServiceBridge = function () {};
    window.PalmServiceBridge.prototype.call = function () {
      if (this.onservicecallback) this.onservicecallback(JSON.stringify({ returnValue: true }));
    };
    window.close = function () {};
  });
  await context.route('http://localhost:8080/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
    if (url.pathname === '/api/home/icon') {
      return iconsUp ? route.fulfill({ status: 200, contentType: 'image/png', body: png, headers: { 'Access-Control-Allow-Origin': '*' } })
        : route.fulfill({ status: 503, body: '' });
    }
    if (url.pathname === '/api/home/now') return route.fulfill({ json: {} });
    if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: { ok: true, layout: {}, order: { app: ['a1', 'a2'], dev: [] },
      apps: [{ id: 'a1', title: 'One', icon: '/api/home/icon?id=a1' }, { id: 'a2', title: 'Two', icon: '/api/home/icon?id=a2' }], devices: [] } });
    return route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  page.on('pageerror', e => fail(e.message));
  try {
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .ico').length === 2);
    const kind = await page.evaluate(() => { const i = document.querySelector('#row .ico'); return i ? i.tagName + ' ' + i.getAttribute('decoding') : 'none'; });
    if (kind !== 'IMG sync') fail('the icons are ' + kind + ', not images decoded in the frame that draws them');
    const kept = await page.waitForFunction(() => {
      try { return Object.keys(JSON.parse(localStorage.getItem('glasshouse.homebar.icons') || '{}')).length === 2; } catch (e) { return false; }
    }, null, { timeout: 5000 }).then(() => true, () => false);
    if (!kept) fail('the icons were not kept beside the row');
    // Opened again with the icon server down: every icon from what was kept.
    iconsUp = false;
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#row img.ico').length === 2);
    const drawn = await page.waitForFunction(() => Array.from(document.querySelectorAll('#row img.ico')).every(i => i.complete && i.naturalWidth > 0),
      null, { timeout: 3000 }).then(() => true, () => false);
    if (!drawn) fail('opened with the icon server down, the kept icons were not drawn');
    const fromKept = await page.evaluate(() => Array.from(document.querySelectorAll('#row img.ico')).every(i => i.src.indexOf('data:image/') === 0));
    if (!fromKept) fail('the icons did not come from what was kept');
  } finally {
    await context.close();
  }
}

async function visitHomeBarTiles(browser, base, problems) {
  const fail = what => problems.push('Glasshouse Bar tiles: ' + what);
  const devices = [
    { id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 },
    { id: 'airplay', name: 'AirPlay', input: 'airplay', kind: 'airplay', appId: 'airplay' },
    { id: 'screenshare', name: 'Screen Share', input: 'screenshare', kind: 'screenshare', appId: 'com.webos.app.homeconnect', params: { actionType: 'mobileGuide' } }
  ];
  const load = async (catalogue) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(() => {
      window.PalmSystem = { launchParams: '{}' };
      window.__calls = [];
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function (uri, body) {
        window.__calls.push({ uri, body: JSON.parse(body) });
        if (this.onservicecallback) this.onservicecallback(JSON.stringify({ returnValue: true }));
      };
      window.close = function () {};
    });
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/icon') {
        // A logo alone, in the colour its id names, or a square that fills the icon.
        const [fill, full] = url.searchParams.get('id').split('-');
        const body = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect ' +
          (full ? 'width="24" height="24"' : 'x="8" y="8" width="8" height="8"') + ' fill="' + fill + '"/></svg>';
        return route.fulfill({ contentType: 'image/svg+xml', body, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 1 } });
      if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: catalogue });
      return route.fulfill({ json: {} });
    });
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length > 0 && document.querySelector('#row .tile.input svg'));
    return page;
  };
  const tiles = page => page.evaluate(() => Array.from(document.querySelectorAll('#row .tile')).map(el => ({
    name: el.getAttribute('aria-label'), input: el.classList.contains('input'), svg: !!el.querySelector('svg') })));

  let page = await load({ ok: true, layout: { hidden: { app: ['airplay'] } },
    order: { app: ['app1', 'airplay'], dev: devices.map(d => d.id) },
    apps: [{ id: 'app1', title: 'Test App' }, { id: 'airplay', title: 'AirPlay', icon: '/api/home/icon?id=airplay' }], devices });
  try {
    const t = await tiles(page);
    if (t.some(x => x.name === 'AirPlay')) fail('AirPlay hidden as an app still shows: ' + JSON.stringify(t));
    const i = t.findIndex(x => x.name === 'Screen Share');
    if (i === -1) return fail('no Screen Share tile: ' + JSON.stringify(t));
    await page.evaluate(n => {
      const el = document.querySelectorAll('#row .tile')[n];
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      el.click();
    }, i);
    await page.waitForFunction(() => window.__calls.some(c => /launch$/.test(c.uri)));
    const launch = await page.evaluate(() => window.__calls.filter(c => /launch$/.test(c.uri)).pop().body);
    if (launch.id !== 'com.webos.app.homeconnect' || !launch.params || launch.params.actionType !== 'mobileGuide') fail('Screen Share launched ' + JSON.stringify(launch));
  } finally {
    await page.close();
  }

  page = await load({ ok: true, layout: {}, order: { app: ['app1'], dev: devices.map(d => d.id) },
    apps: [{ id: 'app1', title: 'Test App' }], devices });
  try {
    const air = (await tiles(page)).filter(x => x.name === 'AirPlay');
    if (air.length !== 1 || !air[0].input || !air[0].svg) fail('AirPlay as an input only: ' + JSON.stringify(air));
    const clk = await page.evaluate(() => {
      var cs = getComputedStyle(document.getElementById('clock'));
      return { fontFamily: cs.fontFamily, fontWeight: cs.fontWeight, fontSize: cs.fontSize };
    });
    if (clk.fontFamily.indexOf('Manrope') === -1 || clk.fontWeight !== '400' || clk.fontSize !== '36px') {
      fail('unexpected clock style: ' + JSON.stringify(clk));
    }
  } finally {
    await page.close();
  }

  // The same space on every side of the tiles, and each app's own colour behind a logo alone.
  const app = (id, color) => ({ id, title: id, icon: '/api/home/icon?id=' + id, color });
  page = await load({ ok: true, layout: { folder: ['white-', 'blue-full'] }, order: { app: ['white', 'black', 'red-full', 'white-', 'blue-full'], dev: ['hdmi1'] },
    apps: [app('white', '#e50914'), app('black', '#e50914'), app('red-full', '#0578ff'), app('white-', '#e50914'), app('blue-full', '#e50914')], devices });
  try {
    const plated = await page.waitForFunction(() => document.querySelectorAll('#row img[style*="background"]').length >= 3, null, { timeout: 5000 }).then(() => true, () => false);
    const look = await page.evaluate(() => {
      const bar = document.getElementById('bar').getBoundingClientRect(), row = document.getElementById('row').getBoundingClientRect();
      return { space: [row.top - bar.top, bar.bottom - row.bottom, row.left - bar.left, bar.right - row.right].map(Math.round),
        icons: Array.from(document.querySelectorAll('#row img')).filter(i => /home\/icon|data:image/.test(i.src)).map(i => getComputedStyle(i).backgroundColor),
        inverted: document.querySelectorAll('#row .dark').length };
    });
    if (look.space.some(n => n !== look.space[0])) fail('space above, below, left and right of the tiles: ' + look.space);
    const red = 'rgb(229, 9, 20)', none = 'rgba(0, 0, 0, 0)', folder = 'rgb(34, 36, 40)';
    if (!plated || look.inverted || look.icons.join() !== [red, red, none, red, folder].join()) fail('app colours behind icons: ' + JSON.stringify(look));
  } finally {
    await page.close();
  }
}

async function visitHomeBarHaTile(browser, base, problems) {
  const fail = what => problems.push('Glasshouse Bar HA tile: ' + what);
  const setup = async (haBar) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(() => {
      window.PalmSystem = { launchParams: '{}' };
      window.__calls = [];
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function (uri, body) {
        window.__calls.push({ uri, body: JSON.parse(body) });
        if (this.onservicecallback) this.onservicecallback(JSON.stringify({ returnValue: true }));
      };
      window.close = function () {};
    });
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: 'input', port: 1 } });
      if (url.pathname === '/api/home/catalogue') {
        return route.fulfill({ json: { ok: true, haBar, layout: { hidden: { app: [] } },
          order: { app: ['app1'], dev: ['hdmi1'] }, apps: [{ id: 'app1', title: 'Test App' }],
          devices: [{ id: 'hdmi1', name: 'HDMI 1', input: 'hdmi1', port: 1 }] } });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(base + '/assets/homebar-app/index.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length > 0);
    return page;
  };

  let page = await setup(false);
  try {
    if (await page.locator('#row .tile.habar').count()) fail('HA tile shown while disabled');
  } finally { await page.close(); }

  page = await setup(true);
  try {
    const count = await page.locator('#row .tile.habar').count();
    if (count !== 1) return fail('expected 1 HA tile, got ' + count);
    const afterGap = await page.evaluate(() => {
      const ha = document.querySelector('#row .tile.habar');
      return !!(ha && ha.previousElementSibling && ha.previousElementSibling.classList.contains('gap'));
    });
    if (!afterGap) fail('expected separator gap before HA tile');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__calls.some(c => /launch$/.test(c.uri)));
    const launch = await page.evaluate(() => window.__calls.filter(c => /launch$/.test(c.uri)).pop().body);
    if (launch.id !== 'com.tvweb.habar' || !launch.params || launch.params.glasshouse !== 'habar') {
      fail('unexpected launch payload: ' + JSON.stringify(launch));
    }
  } finally { await page.close(); }
}

/*
 * Glasshouse Bar on a remote key beside Glasshouse Home (#1499): no LG's Home
 * tile, which would open Glasshouse Home there, and a press over Glasshouse
 * Home closes the page unseen; over anything else it opens.
 */
async function visitHomeBarBesideHome(browser, base, problems) {
  const fail = what => problems.push('Glasshouse Bar beside Home: ' + what);
  const catalogue = { ok: true, enabled: true, supported: { ok: true }, layout: {},
    order: { app: ['lg-home', 'app1'], dev: [] }, apps: [{ id: 'app1', title: 'Test App' }], devices: [] };
  const load = async (front, kept, params) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(([front, kept, params]) => {
      window.PalmSystem = { launchParams: JSON.stringify(params || {}) };
      window.__closed = false;
      window.__launched = [];
      if (kept !== null) window.localStorage.setItem('glasshouse.homebar.home', kept);
      window.PalmServiceBridge = function () {};
      window.PalmServiceBridge.prototype.call = function (uri, payload) {
        if (/applicationManager\/launch$/.test(uri)) window.__launched.push(JSON.parse(payload).id);
        const me = this;
        setTimeout(() => { if (me.onservicecallback) me.onservicecallback(JSON.stringify({ returnValue: true })); }, 5);
      };
      window.close = function () { window.__closed = true; };
    }, [front, kept, params]);
    await page.route('http://localhost:8080/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/assets/devicons.js') return route.continue({ url: base + '/assets/devicons.js' });
      if (url.pathname === '/api/home/now') return route.fulfill({ json: { kind: null, homeInFront: front === 'home' || front === 'tv', homeTv: front === 'tv' || undefined } });
      if (url.pathname === '/api/home/catalogue') return route.fulfill({ json: catalogue });
      return route.fulfill({ json: {} });
    });
    await page.goto(base + '/assets/homebar-app/index.html');
    return page;
  };

  let page = await load('youtube', null);
  try {
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length > 0);
    const names = await page.evaluate(() => Array.from(document.querySelectorAll('#row .tile')).map(el => el.getAttribute('aria-label')));
    if (names.indexOf('LG Home') !== -1 || names.indexOf('Test App') === -1) fail('the tiles beside Glasshouse Home: ' + JSON.stringify(names));
    const kept = await page.evaluate(() => window.localStorage.getItem('glasshouse.homebar.home'));
    if (kept !== '1') fail('Glasshouse Home\'s app not kept for the next press: ' + JSON.stringify(kept));
  } finally {
    await page.close();
  }

  // Opened by the Home key itself (#1699): Home again goes on to Glasshouse Home, a hold closes the Bar.
  const home = 'com.webos.app.home';
  const relaunch = detail => page.evaluate(d => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: d })), detail);
  const state = () => page.evaluate(() => ({ closed: window.__closed, on: document.body.className === 'on', launched: window.__launched }));
  const wentHome = async what => {
    await page.waitForFunction(() => window.__closed, null, { timeout: 3000 }).catch(() => {});
    const s = await state();
    if (!s.closed || s.on || s.launched.join() !== home) fail(what + ': ' + JSON.stringify(s));
  };
  page = await load('netflix', '1');
  try {
    await page.waitForFunction(() => document.body.className === 'on', null, { timeout: 3000 }).catch(() => {});
    await relaunch({ glasshouse: 'bar', press: 20, home });
    await relaunch({ glasshouse: 'bar', press: 20, home, repeat: true });
    await wentHome('Home pressed again');
  } finally {
    await page.close();
  }

  page = await load('netflix', '1', { glasshouse: 'bar', press: 1, home });
  try {
    // Before the Bar has drawn.
    await relaunch({ glasshouse: 'bar', press: 2, home });
    await wentHome('Home pressed twice quickly');
  } finally {
    await page.close();
  }

  page = await load('home', '1', { glasshouse: 'bar', press: 1, home });
  try {
    await wentHome('Home pressed over Glasshouse Home');
  } finally {
    await page.close();
  }

  // Over the guide or a channel, which Glasshouse Home draws itself.
  page = await load('tv', '1', { glasshouse: 'bar', press: 1, home });
  try {
    await page.waitForFunction(() => document.body.className === 'on', null, { timeout: 3000 }).catch(() => {});
    const s = await state();
    if (s.closed || !s.on || s.launched.length) fail('Home pressed over TV & Radio: ' + JSON.stringify(s));
    await relaunch({ glasshouse: 'bar', press: 2, home });
    await wentHome('Home pressed again over TV & Radio');
  } finally {
    await page.close();
  }

  page = await load('netflix', '1', { glasshouse: 'bar', press: 1, home });
  try {
    await page.waitForFunction(() => document.body.className === 'on', null, { timeout: 3000 }).catch(() => {});
    await relaunch({ glasshouse: 'bar', close: true });
    await page.waitForFunction(() => window.__closed, null, { timeout: 3000 }).catch(() => {});
    const s = await state();
    if (!s.closed || s.on || s.launched.length) fail('Home held: ' + JSON.stringify(s));
  } finally {
    await page.close();
  }

  page = await load('home', '1');
  try {
    await page.waitForFunction(() => window.__closed, null, { timeout: 3000 }).catch(() => {});
    const seen = await page.evaluate(() => ({ closed: window.__closed, on: document.body.className === 'on' }));
    if (!seen.closed || seen.on) fail('a press over Glasshouse Home: ' + JSON.stringify(seen));
  } finally {
    await page.close();
  }

  page = await load('netflix', '1');
  try {
    await page.waitForFunction(() => document.body.className === 'on', null, { timeout: 3000 }).catch(() => {});
    const seen = await page.evaluate(() => ({ closed: window.__closed, on: document.body.className === 'on' }));
    if (seen.closed || !seen.on) fail('a press over another app: ' + JSON.stringify(seen));
  } finally {
    await page.close();
  }
}

// The card a held OK opens on a Home Assistant tile (ha-card.js): its columns, its keys and what each sends.
async function visitHaCard(browser, base, problems) {
  const fail = what => problems.push('Home Assistant card: ' + what);
  const light = { domain: 'light', state: 'on', active: true, adjustable: true, subText: '' };
  const colour = Object.assign({ id: 'light.sofa', label: 'Sofa lamp', pct: 65, valueText: 'On \u00b7 65%', hasColor: true, hasTemp: true,
    minKelvin: 2000, maxKelvin: 6500, colorMode: 'hs', hs: [28, 80], rgb: [255, 170, 80] }, light);
  const modes = (values, labels) => ({ values, labels, current: values[0] });
  const ac = { id: 'climate.ac', domain: 'climate', label: 'Bedroom', state: 'cool', active: true, adjustable: true, valueText: 'Cooling \u00b7 23.4\u00b0C',
    subText: '', currentTemp: 23.4, targetTemp: 21, minTemp: 16, maxTemp: 31, step: 0.5, tempUnit: '\u00b0C',
    hvacModes: ['off', 'heat_cool', 'heat', 'cool', 'dry', 'fan_only'], hvacModeLabels: ['Off', 'Heat/cool', 'Heat', 'Cool', 'Dry', 'Fan only'],
    fanModes: modes(['auto', 'quiet', '1', '2', '3'], ['Auto', 'Quiet', '1', '2', '3']), swingModes: modes(['auto', '1', '2', '3', 'swing'], ['Auto', '1', '2', '3', 'Swing']),
    swingHModes: modes(['auto', '1', '2', '3', '4', '5', '6', '7', '8', 'swing'], ['Auto', '1', '2', '3', '4', '5', '6', '7', '8', 'Swing']),
    presetModes: modes(['none', 'eco', 'boost'], ['None', 'Eco', 'Boost']) };
  const cover = { id: 'cover.blind', domain: 'cover', label: 'Blind', state: 'open', active: true, adjustable: true, pct: 75, canPosition: true, canStop: true, valueText: 'Open \u00b7 75%', subText: '' };
  const open = async (tile, look = {}) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    const acts = [];
    await page.route('**/api/ha/bar/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/state')) return route.fulfill({ json: Object.assign({ ok: true, configured: true, hour12: false, showHints: true, tiles: [tile] }, look) });
      if (pathname.endsWith('/history')) {
        const until = Date.now(), at = h => until - h * 3600000;
        return route.fulfill({ json: { ok: true, numeric: false, since: at(24), until, points: [[at(24), 'off'], [at(10), 'on'], [at(4), 'off'], [at(2.5), 'on']] } });
      }
      if (pathname.endsWith('/act')) {
        const body = JSON.parse(route.request().postData() || '{}');
        acts.push([body.action, body.value]);
        return route.fulfill({ json: { ok: true, tile } });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(base + '/assets/habar.html');
    await page.waitForFunction(() => document.body.className === 'on' && document.querySelector('#row .tile'));
    await page.keyboard.down('Enter');
    await page.waitForSelector('#haCard.open');
    await page.keyboard.up('Enter');
    await page.waitForSelector('#haCard .hc-off');
    const at = () => page.evaluate(() => {
      const el = document.querySelector('#haCard .focus');
      return el ? (el.className.match(/hc-switch|hl-swatch|hc-slider|hc-stepper|hl-chip/) || [''])[0] + ':' + el.textContent.trim() : '';
    });
    // Presses each arrow and says where the focus went.
    const go = async (keys, want, why) => {
      for (const key of keys.split(' ')) await page.keyboard.press(key === 'OK' ? 'Enter' : 'Arrow' + key);
      const now = await at();
      if (now !== want) fail(why + ': ' + JSON.stringify(now) + ', expected ' + JSON.stringify(want));
    };
    const fits = await page.evaluate(() => {
      const card = document.getElementById('haCard'), box = card.getBoundingClientRect();
      const over = Array.from(card.querySelectorAll('.hl-chip,.hl-swatch,.hc-slider,.hc-axis,.hc-note,.hc-stval')).filter(el => {
        const r = el.getBoundingClientRect();
        return r.right > box.right - 28 || r.left < box.left + 28 || r.bottom > box.bottom || el.scrollWidth > el.clientWidth + 1;
      }).map(el => el.className + ' ' + el.textContent);
      return { height: Math.round(box.height), over, bar: getComputedStyle(document.getElementById('bar')).visibility };
    });
    if (fits.height > 1040 || fits.over.length) fail(tile.id + ' does not fit: ' + JSON.stringify(fits));
    if (fits.bar !== 'hidden') fail('the bar shows through the card');
    return { page, acts, go };
  };
  const sent = async (c, want, why) => {
    for (let i = 0; i < 40 && !c.acts.length; i++) await c.page.waitForTimeout(50);
    const got = JSON.stringify(c.acts.splice(0));
    if (got !== JSON.stringify(want)) fail(why + ' sent ' + got);
  };

  let c = await open(colour, { surfaceTone: 'blue-grey', transparentBars: false });
  try {
    const note = await c.page.textContent('#haCard .hc-note');
    if (note !== 'On \u00b7 8 h 30 min') fail('the hours it was on: ' + note);
    if (!await c.page.locator('#haCard').evaluate(el => getComputedStyle(el).backgroundImage.includes('42, 53, 64'))) fail('Blue-grey does not reach it');
    await c.go('Right', 'hc-slider:', 'on the brightness');
    await sent(c, [['brightness', 70]], 'Right at 65%');
    await c.go('Down Right', 'hl-swatch:', 'to the colours');
    await c.go('Down Right Right Right Right', 'hl-swatch:4000K', 'across to White, on the same line');
    await c.go('Up Up', 'hc-slider:', 'up to the brightness');
    await c.go('Up', 'hc-switch:', 'and the switch');
    await c.go('OK Down Down', 'hl-swatch:2200K', 'and back down to where it was');
    await sent(c, [['power', 'off']], 'the switch');
  } finally {
    await c.page.close();
  }
  c = await open(ac);
  try {
    await c.go('Right', 'hc-stepper:\u221221.5\u00b0CTarget+', 'Right raises the target');
    await sent(c, [['temperature', 21.5]], 'the target');
    await c.go('Down', 'hl-chip:Off', 'to the modes');
    await c.go('Right Right Down', 'hl-chip:Fan only', 'down the grid of modes');
    await c.go('OK', 'hl-chip:Fan only', 'a mode chosen');
    await sent(c, [['hvac_mode', 'fan_only']], 'a mode');
    await c.go('Down', 'hl-chip:3', 'to the fan');
    await c.go('Right', 'hl-chip:None', 'into the second column');
  } finally {
    await c.page.close();
  }
  // Long names and every choice still fit on the screen.
  const long = ['Automatisch', '1', '2', '3', '4', '5', '6', '7', '8', 'Schwenken'];
  c = await open(Object.assign({}, ac, { hvacModeLabels: ['Ausgeschaltet', 'Heizen/K\u00fchlen', 'Heizen', 'K\u00fchlen', 'Entfeuchten', 'Nur L\u00fcften'],
    swingHModes: modes(long.map((_, i) => 'h' + i), long), targetHumidity: 50, minHumidity: 30, maxHumidity: 70 }));
  await c.page.close();
  c = await open(cover, { surfaceTone: 'black' });
  try {
    await c.go('Left', 'hc-slider:', 'on the position');
    await sent(c, [['position', 70]], 'Left at 75%');
    await c.go('Down Right', 'hl-chip:Stop', 'to the buttons under it');
    await c.go('Up Down', 'hl-chip:Stop', 'up, and back to the same one');
    if (!await c.page.locator('#haCard').evaluate(el => getComputedStyle(el).backgroundColor === 'rgb(0, 0, 0)')) fail('Black does not reach it');
  } finally {
    await c.page.close();
  }
  c = await open({ id: 'switch.fan', domain: 'switch', label: 'Fan', state: 'off', active: false, valueText: 'Off', subText: '' }, { transparentBars: true });
  try {
    await c.go('OK', 'hc-switch:', 'a switch opens on its switch');
    await sent(c, [['power', 'on']], 'a switch');
    if (!await c.page.locator('#haCard').evaluate(el => getComputedStyle(el).backgroundColor === 'rgba(17, 18, 20, 0.72)')) fail('Transparency does not reach it');
  } finally {
    await c.page.close();
  }
}

// A question from Home Assistant (ask.html) in the Appearance tab's colours, and its corner look in its own.
async function visitAskCard(browser, base, problems) {
  await Promise.all([['graphite', '', 'rgb(35, 37, 40)'], ['blue-grey', '', 'rgb(37, 46, 57)'], ['black', '', 'rgba(0, 0, 0, 0)'], ['blue-grey', 'corner', 'rgba(255, 255, 255, 0.08)']].map(async ([surfaceTone, look, want]) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => problems.push('Question card: ' + e.message));
    await page.route('**/api/ask/**', route => route.fulfill({ json: { ok: true, surfaceTone, transparent: false,
      question: { seq: 1, look, title: 'Turn the lights on?', message: 'It is getting dark', timeout: 30, options: [{ id: 'y', label: 'Yes' }, { id: 'n', label: 'No' }] } } }));
    try {
      await page.goto(base + '/assets/ask.html?token=ab');
      await page.waitForSelector('body.on .btn.focus');
      const got = await page.locator('.btn:not(.focus)').evaluate(el => getComputedStyle(el).backgroundColor);
      if (got !== want) problems.push('Question card: ' + surfaceTone + ' ' + look + ' button is ' + got);
    } finally {
      await page.close();
    }
  }));
}

// A picture test card on the TV (testcard.html): its words, and the remote's keys.
async function visitTestCard(browser, base, problems) {
  const fail = what => problems.push('Test card: ' + what);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => { window.close = () => { window.__closed = true; }; });
  let card = 'black', left = false;
  const sent = [];
  await page.route('**/api/testcard*', route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      sent.push(body.show);
      card = body.show;
      return route.fulfill({ json: { ok: true } });
    }
    route.fulfill({ json: card === null ? { card: null } : { card, hdr: left, title: 'Black level', desc: 'Bars on 16', bars: [17, 18, 19, 20, 22, 24, 27, 31], next: 'white', previous: 'hdr-100',
      keys: [{ key: 'card', label: 'Change card' }, { key: 'back', label: 'Close' }] } });
  });
  const press = keyCode => page.evaluate(k => document.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { keyCode: k })), keyCode);
  const quiet = () => page.evaluate(() => document.body.classList.contains('quiet'));
  try {
    await page.goto(base + '/assets/testcard.html');
    await page.waitForFunction(() => document.querySelectorAll('#nums span').length === 8);
    if (await page.locator('#nums span').first().textContent() !== '17') fail('the bars are not named by level');
    if (!await page.evaluate(() => document.getElementById('words').getBoundingClientRect().bottom <= 1080)) fail('the words run off the screen');
    await press(13);
    if (!await quiet()) fail('OK does not hide the text');
    await press(13);
    if (await quiet()) fail('OK does not bring the text back');
    await page.waitForFunction(() => document.body.classList.contains('quiet'), null, { timeout: 9000 });
    await press(39);
    await page.waitForFunction(() => /white/.test(document.getElementById('v').src));
    if (await quiet()) fail('a new card does not name itself');
    await press(461);
    await page.waitForFunction(() => window.__closed);
    if (JSON.stringify(sent) !== JSON.stringify(['white', null])) fail('sent ' + JSON.stringify(sent));
    // Left alone: an HDR card closes after five minutes, and any other stays then.
    for (const hdr of [false, true]) {
      card = 'black';
      left = hdr;
      sent.length = 0;
      await page.goto(base + '/assets/testcard.html');
      await page.waitForFunction(() => document.querySelectorAll('#nums span').length === 8);
      await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 5.1 * 60 * 1000; });
      if (hdr) await page.waitForFunction(() => window.__closed, null, { timeout: 5000 }).catch(() => fail('an HDR card left alone stays open'));
      else await page.waitForTimeout(1500);
      if (sent.length !== (hdr ? 1 : 0)) fail((hdr ? 'HDR' : 'SDR') + ' card left alone sent ' + JSON.stringify(sent));
    }
  } finally {
    await page.close();
  }
}

// Picture's Test cards tab: there without Advanced, what it sends, the card on the TV marked, and a refusal shown there.
/*
 * On a wide page a control sits beside its label on every tab: two columns,
 * and a row on its own keeps to one of them. A row may be as wide as it likes;
 * what is measured is from its left edge to the far side of its control.
 */
async function visitLabelGaps(browser, base, problems) {
  // Three pages at once, each with a third of the tabs.
  const rows = await Promise.all([0, 1, 2].map(part => measureLabelGaps(browser, base, problems, part)));
  const all = rows.reduce((a, b) => a + b, 0);
  if (all < 30) problems.push('Labels and controls: only ' + all + ' rows were measured');
}

async function measureLabelGaps(browser, base, problems, part) {
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 } });
  let rows = 0;
  page.on('pageerror', e => problems.push('Labels and controls: ' + e.message));
  try {
    await page.goto(base + '/?tab=appearance');
    await page.waitForSelector('#appearancepane .prot-row');
    const tabs = await page.evaluate(() => [...new Set([...document.querySelectorAll('[role="tab"][data-tab]')].map(b => b.dataset.tab))]);
    if (tabs.length < 15) problems.push('Labels and controls: only ' + tabs.length + ' tabs were found');
    for (const tab of tabs.filter((name, at) => at % 3 === part)) {
      await page.evaluate(name => document.querySelector(`[role="tab"][data-tab="${name}"]`).click(), tab);
      await page.waitForTimeout(250);
      const views = await page.evaluate(() => [...document.querySelectorAll('#panels .subtab')].filter(b => b.offsetParent).length);
      for (let i = 0; i < Math.max(1, views); i++) {
        const found = await page.evaluate(async at => {
          const view = [...document.querySelectorAll('#panels .subtab')].filter(b => b.offsetParent)[at];
          if (view) view.click();
          document.querySelectorAll('#panels details').forEach(d => { d.open = true; });
          // The tab has loaded once the rows showing have been the same for a moment.
          const shown = () => [...document.querySelectorAll('#panels .prot-row,#panels .pv-row')].filter(r => r.offsetParent).length;
          for (let same = 0, was = -1, tries = 0; same < 4 && tries < 40; tries++) {
            const now = shown();
            same = now === was ? same + 1 : 0;
            was = now;
            await new Promise(done => setTimeout(done, 100));
          }
          const list = [...document.querySelectorAll('#panels .prot-row>.prot-status,#panels .pv-row>:last-child')].filter(c => c.offsetParent && c.querySelector('button,select,input') || c.matches('button,select') && c.offsetParent);
          return { rows: list.length, far: list.map(c => ({ row: c.parentElement, across: Math.round(c.getBoundingClientRect().right - c.parentElement.getBoundingClientRect().left) }))
            .filter(x => x.across > 700).map(x => x.row.textContent.trim().replace(/\s+/g, ' ').slice(0, 50) + ' (' + x.across + 'px)') };
        }, i);
        rows += found.rows;
        found.far.forEach(what => problems.push('Labels and controls: on ' + tab + ', the control is far from its label: ' + what));
      }
    }
  } finally {
    await page.close();
  }
  return rows;
}

async function visitPictureCards(browser, base, problems) {
  const fail = what => problems.push('Picture test cards: ' + what);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => fail(e.message));
  const sent = [];
  let showing = null;
  await page.route(u => u.pathname === '/api/picture', route => route.fulfill({ json: { ok: true, available: true, writable: true, dimension: { input: 'default', dynamicRange: 'sdr' },
    rows: [{ id: 'brightness', section: 'picture', group: 'brightness', type: 'number', title: 'Black level', desc: '', value: 50, min: 0, max: 100 }], saved: { pictures: [], undo: null },
    testCards: { showing, cards: ['black', 'white', 'hdr-5'].map(id => ({ id, title: 'Card ' + id, desc: 'Bars', hdr: id === 'hdr-5' })) } } }));
  await page.route('**/api/control', route => {
    const body = route.request().postDataJSON();
    sent.push(body.value);
    if (body.value === 'white') return route.fulfill({ json: { ok: false, error: 'Turn the TV on first.' } });
    showing = body.value;
    route.fulfill({ json: { ok: true } });
  });
  try {
    await page.goto(base + '/?tab=picture');
    await page.click('#pic-subnav [data-pic-view="cards"]');
    // This TV has neither white balance nor colour management.
    if (await page.locator('#pic-subnav [data-pic-view="advanced"]').isVisible()) fail('Advanced is offered with nothing on it');
    if (await page.locator('#pic-now').isVisible()) fail('the mode on screen heads the cards, which do not use it');
    if (await page.locator('.tc-close').count()) fail('Close is offered with no card on the TV');
    await page.locator('.tc-card').nth(2).click();
    await page.waitForSelector('.tc-card[aria-current][data-pic-card="hdr-5"]');
    await page.locator('.tc-card').nth(1).click();
    await page.waitForFunction(() => /Turn the TV on/.test(document.getElementById('pic-card-err').textContent));
    await page.click('.tc-close');
    await page.waitForFunction(() => !document.querySelector('.tc-close'));
    if (JSON.stringify(sent) !== JSON.stringify(['hdr-5', 'white', null])) fail('sent ' + JSON.stringify(sent));
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail('the page scrolls sideways on a phone');
    // Opened by its address in a language whose tabs are wider than the phone.
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(base + '/?tab=picture&open=cards&lang=ru');
    await page.waitForSelector('.tc-card');
    const inSight = await page.evaluate(() => {
      const row = document.getElementById('pic-subnav');
      const on = row.querySelector('.on');
      return on.getAttribute('data-pic-view') === 'cards' && row.scrollWidth > row.clientWidth && on.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1;
    });
    if (!inSight) fail('the tab opened by its address is off the side of a phone');
  } finally {
    await page.close();
  }
}

async function visitHaBar(browser, base, problems) {
  const fail = what => problems.push('Home Assistant bar: ' + what);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => {
    window.__closed = false;
    window.close = function () { window.__closed = true; };
  });
  let pct = 50;
  let showHints = true;
  let reading = false;
  const acts = [];
  await page.route('**/api/ha/bar/**', route => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    if (pathname.endsWith('/state')) {
      return route.fulfill({
        json: {
          ok: true,
          configured: true,
          hour12: false,
          surfaceTone: 'blue-grey',
          transparentBars: showHints,
          showHints: showHints,
          tiles: [
            { id: 'light.desk', domain: 'light', label: 'Desk Lamp', state: 'on', active: true, adjustable: true, pct: pct, valueText: pct + '%', subText: '' },
            { id: 'climate.living', domain: 'climate', label: 'Thermostat', state: 'heat', active: true, adjustable: true, pct: null, valueText: 'heat · 20.1°C', subText: 'Target 22°C' },
            { id: 'scene.movie', domain: 'scene', label: 'Movie Time', state: 'scening', active: false, adjustable: false, pct: null, valueText: 'Activate', subText: '' }
          ].concat(reading ? [{ id: 'sensor.hall_temperature', domain: 'sensor', label: 'Hall', state: '21.3', valueText: '21.3 °C', readOnly: true, deviceClass: 'temperature' }] : [])
        }
      });
    }
    if (pathname.endsWith('/history')) {
      const until = Date.now();
      return route.fulfill({ json: { ok: true, numeric: true, since: until - 24 * 3600000, until, points: [[until - 24 * 3600000, 20], [until - 3600000, 21.3]] } });
    }
    if (pathname.endsWith('/act')) {
      const body = JSON.parse(req.postData() || '{}');
      acts.push(body);
      if (body.id === 'light.desk' && body.action === 'step') {
        pct = Math.max(0, Math.min(100, pct + (body.value > 0 ? 10 : -10)));
        return route.fulfill({ json: { ok: true, tile: { id: 'light.desk', domain: 'light', label: 'Desk Lamp', state: 'on', active: true, adjustable: true, pct: pct, valueText: pct + '%', subText: '' } } });
      }
      if (body.id === 'scene.movie') {
        return route.fulfill({ json: { ok: true, tile: { id: 'scene.movie', domain: 'scene', label: 'Movie Time', state: 'scening', active: false, adjustable: false, pct: null, valueText: 'Activate', subText: '' } } });
      }
      return route.fulfill({ json: { ok: true, tile: { id: body.id, domain: 'climate', label: 'Thermostat', state: 'heat', active: true, adjustable: true, pct: null, valueText: 'heat · 20.1°C', subText: 'Target 21.5°C' } } });
    }
    return route.fulfill({ json: {} });
  });
  try {
    await page.goto(base + '/assets/habar.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 3 && document.body.className === 'on');
    if (!await page.locator('#bar').evaluate(el => getComputedStyle(el).backgroundColor === 'rgba(12, 18, 27, 0.38)' &&
      getComputedStyle(el.querySelector('.tile:not(.active)')).backgroundColor === 'rgba(37, 46, 57, 0.72)' &&
      getComputedStyle(el.querySelector('.tile.dom-climate')).backgroundImage !== 'none')) fail('transparent HA dock or active state styling missing');
    const hintOn = await page.textContent('#hint');
    if (hintOn.indexOf('OK to toggle') === -1) fail('expected hint text when showHints=true, got ' + hintOn);
    const focusStyle = await page.evaluate(() => {
      const el = document.querySelector('.tile.focus.active.dom-light');
      const cs = el ? getComputedStyle(el) : null;
      return cs ? { bg: cs.backgroundColor, color: cs.color } : null;
    });
    if (!focusStyle || focusStyle.bg !== 'rgb(250, 251, 253)' || focusStyle.color !== 'rgb(16, 24, 32)') {
      fail('focused active light tile contrast mismatch: ' + JSON.stringify(focusStyle));
    }
    // Alternate quickly between types that advertise different actions.
    await page.evaluate(() => {
      for (const keyCode of [39, 39]) document.dispatchEvent(new KeyboardEvent('keydown', { keyCode }));
    });
    await page.waitForFunction(() => document.getElementById('hint').textContent.includes('OK to run'));
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.getElementById('hint').textContent.includes('OK to toggle'));
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(() => document.querySelector('.tile.focus .val').textContent === '60%');
    await page.keyboard.press('ArrowRight');
    const climSub = await page.textContent('.tile.focus .sub');
    if (climSub !== 'Target 22°C') fail('climate subText mismatch: ' + climSub);
    await page.click('.tile.focus .step-btn[data-step="-1"]');
    await page.waitForFunction(() => document.querySelector('.tile.focus .sub').textContent === 'Target 21.5°C');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.tile.focus .val').textContent === 'Activated');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__closed === true);
    if (acts.length !== 3) fail('expected 3 act calls, got ' + acts.length);

    // A click on a reading opens its card, and one off the card closes it.
    reading = true;
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 4 && document.body.className === 'on');
    await page.click('#row .tile[data-i="3"]');
    const cardOpen = () => page.evaluate(() => document.getElementById('haCard').classList.contains('open'));
    if (!await cardOpen()) fail('a click on a reading left its card shut');
    await page.waitForSelector('#haCard .hc-line');
    await page.mouse.click(960, 60);
    if (await cardOpen()) fail('a click off the card left it open');
    reading = false;

    showHints = false;
    await page.evaluate(() => { window.__closed = false; });
    await page.goto(base + '/assets/habar.html');
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 3 && document.body.className === 'on');
    if (!await page.locator('#bar').evaluate(el => getComputedStyle(el).backgroundImage.includes('42, 53, 64'))) fail('blue-grey dock was not applied');
    const hintOff = await page.textContent('#hint');
    const clockOff = await page.textContent('#clock');
    if (hintOff !== '') fail('expected empty #hint when showHints=false, got ' + JSON.stringify(hintOff));
    if (!clockOff) fail('expected #clock to remain visible when showHints=false');
    const moves = await page.evaluate(() => {
      const row = document.getElementById('row');
      const observer = new MutationObserver(() => {});
      observer.observe(row, { attributes: true, attributeFilter: ['class'], subtree: true });
      const steps = [1, 1, 1, -1].map(deltaY => {
        document.dispatchEvent(new WheelEvent('wheel', { deltaY }));
        const tile = row.querySelector('.tile.focus');
        return [tile.dataset.i, observer.takeRecords().filter(r => r.target !== row).length].join('/');
      });
      const current = row.querySelector('.tile.focus');
      current.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 450, clientY: 850 }));
      const repeat = observer.takeRecords().length;
      observer.disconnect();
      return { steps, repeat, fast: row.classList.contains('fast') };
    });
    if (moves.steps.join() !== '1/2,2/2,2/0,1/2' || moves.repeat || !moves.fast) fail('short row focus: ' + JSON.stringify(moves));
    const tiles = Array.from({ length: 16 }, (_, i) => ({
      id: 'switch.' + i, label: 'Switch ' + i, domain: 'switch', valueText: 'On', active: true
    }));
    await page.route('**/api/ha/bar/state**', route => route.fulfill({ json: { ok: true, configured: true, tiles } }));
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 16);
    const scroll = await page.evaluate(() => {
      const row = document.getElementById('row');
      if (row.offsetLeft + document.getElementById('bar').clientLeft !== 32) return false;
      const last = row.lastElementChild;
      const limit = last.offsetLeft + last.offsetWidth - 1728;
      const step = row.children[1].offsetLeft - row.children[0].offsetLeft;
      for (const tile of row.children) {
        for (const prop of ['offsetLeft', 'offsetWidth']) {
          Object.defineProperty(tile, prop, { get() { throw new Error('measured ' + prop + ' during navigation'); } });
        }
      }
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
      const wheel = row.style.transform;
      document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 37 }));
      return wheel === 'translateX(-' + step + 'px)' && row.style.transform === 'translateX(-' + limit + 'px)' && last.classList.contains('focus');
    });
    if (!scroll) fail('wheel step or focus wrap on a long row');
    // Smooth scrolling (Home tab): the row glides unless it is off.
    const glides = () => page.evaluate(() => getComputedStyle(document.getElementById('row')).transitionDuration);
    if (await glides() !== '0.32s') fail('the row does not glide with Smooth scrolling on');
    await page.route('**/api/ha/bar/state**', route => route.fulfill({ json: { ok: true, configured: true, smoothScroll: false, tiles } }));
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('#row .tile').length === 16);
    if (await glides() !== '0s') fail('the row still glides with Smooth scrolling off');
  } finally {
    await page.close();
  }
}

async function visitHomeHaRow(browser, base, problems) {
  const fail = what => problems.push('Home HA row: ' + what);
  const runCase = async (haRow, haBarAvailable, showHints = true) => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => fail(e.message));
    const layout = { rows: ['app', 'ha'], order: { app: [], ha: [] }, hidden: { app: [], ha: [] },
      hiddenRows: [], channels: [], hintSeen: true, searchHintSeen: true, haRow, view: showHints ? 'standard' : 'alternative' };
    let pct = 40, swOn = false;
    const acts = [];
    await page.route('**/api/home/**', route => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/api/home/catalogue') {
        return route.fulfill({ json: { ok: true, layout, layoutVersion: 1, haBarAvailable, haBarCount: 3,
          apps: [{ id: 'netflix', title: 'Netflix' }], devices: [], channels: [],
          sources: { channels: 0 }, order: { app: ['netflix'], ha: [] } } });
      }
      return route.fulfill({ json: { ok: true, layout, layoutVersion: 1 } });
    });
    await page.route('**/api/ha/bar/**', route => {
      const p = new URL(route.request().url()).pathname;
      if (p.endsWith('/state')) {
        return route.fulfill({ json: { ok: true, configured: true, showHints, tiles: [
          { id: 'switch.kettle', domain: 'switch', label: 'Kettle', state: swOn ? 'on' : 'off', active: swOn, adjustable: false, pct: null, valueText: swOn ? 'On' : 'Off', subText: '' },
          { id: 'light.desk', domain: 'light', label: 'Desk', state: 'on', active: true, adjustable: true, pct, valueText: pct + '%', subText: 'Warm white' },
          { id: 'scene.movie', domain: 'scene', label: 'Movie Time', state: 'scening', active: false, adjustable: false, pct: null, valueText: 'Activate', subText: '' }
        ] } });
      }
      if (p.endsWith('/act')) {
        const body = JSON.parse(route.request().postData() || '{}');
        acts.push(body);
        if (body.id === 'switch.kettle') {
          swOn = !swOn;
          return route.fulfill({ json: { ok: true, tile: { id: 'switch.kettle', domain: 'switch', label: 'Kettle', state: swOn ? 'on' : 'off', active: swOn, adjustable: false, pct: null, valueText: swOn ? 'On' : 'Off', subText: '' } } });
        }
        if (body.id === 'light.desk' && body.action === 'step') {
          pct = Math.max(0, Math.min(100, pct + (body.value > 0 ? 10 : -10)));
          return route.fulfill({ json: { ok: true, tile: { id: 'light.desk', domain: 'light', label: 'Desk', state: 'on', active: true, adjustable: true, pct, valueText: pct + '%', subText: '' } } });
        }
        return route.fulfill({ json: { ok: true, tile: { id: 'scene.movie', domain: 'scene', label: 'Movie Time', state: 'scening', active: false, adjustable: false, pct: null, valueText: 'Activate', subText: '' } } });
      }
      return route.fulfill({ json: {} });
    });
    await page.goto(base + '/assets/home.html');
    await page.waitForFunction(() => document.querySelectorAll('.row[data-key="app"] .tile').length === 1);
    return { page, acts };
  };

  async function checkRow(page) {
    const fits = await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('.tile.ha'));
      const top = (tile, selector) => tile.querySelector(selector).offsetTop;
      const light = document.querySelector('.tile.ha.dom-light');
      return tiles.every(tile => top(tile, '.ha-nm') === top(light, '.ha-nm') &&
        top(tile, '.ha-val') === top(light, '.ha-val')) &&
        light.querySelector('.ha-sub').getBoundingClientRect().bottom < light.querySelector('.ha-meter').getBoundingClientRect().top;
    });
    const rounded = await page.locator('.tile.ha.focus').evaluate(tile => {
      const style = getComputedStyle(tile);
      return style.outlineStyle === 'none' && style.boxShadow !== 'none' && parseFloat(style.borderRadius) > 0;
    });
    if (!rounded) fail('Home Assistant focus should follow the rounded corners on older TVs');
    if (!fits) fail('names and readings should align with room for a second line above the meter');
  }

  let ctx = await runCase(false, true);
  try {
    const visibleOff = await ctx.page.evaluate(() => getComputedStyle(document.querySelector('.row[data-key="ha"]')).display);
    if (visibleOff !== 'none') fail('HA row should stay hidden when haRow=false (display=' + visibleOff + ')');
  } finally { await ctx.page.close(); }

  ctx = await runCase(true, true);
  try {
    const { page, acts } = ctx;
    await page.waitForFunction(() => document.querySelectorAll('.row[data-key="ha"] .tile.ha').length === 3);
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.querySelector('.row.active') && document.querySelector('.row.active').getAttribute('data-key') === 'ha');
    await checkRow(page);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.tile.ha.focus .ha-val').textContent === 'On');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('PageUp');
    await page.waitForFunction(() => document.querySelector('.tile.ha.focus .ha-val').textContent === '50%');
    await page.click('.tile.ha.focus .ha-step[data-step="1"]');
    await page.waitForFunction(() => document.querySelector('.tile.ha.focus .ha-val').textContent === '60%');
    await page.keyboard.press('PageDown');
    await page.waitForFunction(() => document.querySelector('.tile.ha.focus .ha-val').textContent === '50%');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.tile.ha.focus .ha-val').textContent === 'Activated');
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(() => document.querySelector('.row.active') && document.querySelector('.row.active').getAttribute('data-key') === 'app');
    if (acts.length !== 5) fail('expected 5 HA row actions, got ' + JSON.stringify(acts));
  } finally { await ctx.page.close(); }

  ctx = await runCase(true, true, false);
  try {
    await ctx.page.waitForFunction(() => document.querySelectorAll('.row[data-key="ha"] .tile.ha').length === 3);
    await ctx.page.keyboard.press('ArrowDown');
    await ctx.page.waitForSelector('.tile.ha.focus');
    await checkRow(ctx.page);
    const haHead = await ctx.page.textContent('.row[data-key="ha"] h2');
    if (haHead.indexOf('Ch +/-') !== -1) fail('expected no Ch +/- hint when showHints=false, got ' + haHead);
  } finally { await ctx.page.close(); }
}

async function visitHomeWeather(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home weather: ' + e.message));
  const fail = what => problems.push('Home weather: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, hidden: { app: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  let weather = null, version = 1;
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: version,
      apps: [{ id: 'app', title: 'App' }], devices: [], channels: [], sources: { channels: 0 }, order: { app: ['app', 'lg-home'] } });
    if (url.pathname.endsWith('/weather')) return reply(weather ? Object.assign({ ok: true }, weather) : { ok: false });
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
    return reply({ ok: true, build: 'weather', layoutVersion: version, weather });
  });
  const beat = async () => {
    const replied = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/beat');
    await page.clock.fastForward(5000);
    await replied;
    await page.evaluate(() => 0);
  };
  const shown = () => page.evaluate(() => {
    const w = document.getElementById('weather');
    return w.className === 'none' ? null : { svg: !!w.querySelector('#wxIcon svg'), temp: document.getElementById('wxTemp').textContent,
      city: document.getElementById('wxCity').textContent, cond: document.getElementById('wxCond').textContent };
  });
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    if (await shown()) fail('shown before anything was pushed');
    weather = { condition: 'rainy', temp: 9.6, city: 'Glasgow' };
    await beat();
    const w = await shown();
    if (!w || !w.svg || w.temp !== '10°' || w.city !== 'Glasgow' || w.cond !== 'Rainy') fail('a push was shown as ' + JSON.stringify(w));
    weather = { condition: 'volcanic', temp: -2.4, city: null };
    await beat();
    const odd = await shown();
    if (!odd || !odd.svg || odd.temp !== '-2°' || odd.cond !== '') fail('a condition Home Assistant does not name was shown as ' + JSON.stringify(odd));
    weather = null;
    await beat();
    if (await shown()) fail('still shown once the heartbeat brought none');
    // Open-Meteo's weather carries its credit, in the corner, gone with the weather.
    const credit = () => page.evaluate(() => {
      const c = document.getElementById('wxCredit');
      return c.textContent && getComputedStyle(c).display !== 'none' ? c.textContent : '';
    });
    if (await credit()) fail('Home Assistant\'s weather credited to Open-Meteo');
    weather = { condition: 'cloudy', temp: 9.7, city: 'Glasgow', source: 'internet' };
    await beat();
    const net = await shown();
    if (!net || net.temp !== '10°' || net.cond !== 'Cloudy') fail('Open-Meteo\'s weather was shown as ' + JSON.stringify(net));
    if (await credit() !== 'Weather data by Open-Meteo.com') fail('Open-Meteo\'s weather shown without its credit');
    weather = null;
    await beat();
    if (await credit()) fail('the credit stayed once the weather went');
  } catch (e) {
    fail(e.message);
  }
  await page.close();
}

// The order beside the clock: the lines before the weather once chosen, and
// the Alternative View's own order kept whatever is chosen.
async function visitHomeTopOrder(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home top order: ' + e.message));
  const fail = what => problems.push('Home top order: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, hidden: { app: [] }, channels: [], hintSeen: true, searchHintSeen: true,
    topOrder: ['info', 'weather', 'board'] };
  const weather = { condition: 'sunny', temp: 6, city: 'Conflans' };
  const info = [{ icon: 'trash-can', label: 'Bin', value: 'Tuesday' }];
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1,
      apps: [{ id: 'app', title: 'App' }], devices: [], channels: [], sources: { channels: 0 }, order: { app: ['app', 'lg-home'] } });
    if (url.pathname.endsWith('/weather')) return reply(Object.assign({ ok: true }, weather));
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
    return reply({ ok: true, build: 'order', layoutVersion: 1, weather, info });
  });
  const lefts = () => page.evaluate(() => ({
    weather: document.getElementById('weather').getBoundingClientRect().left,
    info: document.getElementById('info').getBoundingClientRect().left }));
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    await page.clock.fastForward(5000);
    await page.waitForFunction(() => document.getElementById('info').className !== 'none' && document.getElementById('weather').className !== 'none');
    const chosen = await lefts();
    if (!(chosen.info < chosen.weather)) fail('the lines were not before the weather as chosen: ' + JSON.stringify(chosen));
    layout.view = 'alternative';
    await page.reload();
    await page.waitForSelector('.tile');
    await page.clock.fastForward(5000);
    await page.waitForFunction(() => document.getElementById('weather').className !== 'none');
    const alt = await page.evaluate(() => ({ inline: document.getElementById('weather').style.order,
      shown: getComputedStyle(document.getElementById('weather')).order }));
    if (alt.inline !== '' || alt.shown !== '4') fail('the Alternative View did not keep its own order: ' + JSON.stringify(alt));
  } catch (e) {
    fail(e.message);
  }
  await page.close();
}

// The Home tab's Order beside the clock: the saved order listed, a move saved
// as the whole order, and the row left out in the Alternative View.
async function visitHomeTopOrderSetting(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home top order setting: ' + e.message));
  const fail = what => problems.push('Home top order setting: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, sort: { app: 'custom' }, hidden: { app: [] }, channels: [],
    hintSeen: true, searchHintSeen: true, topOrder: ['weather', 'info', 'board'], view: 'standard' };
  let haLines = { api: true, mqtt: false };
  const saves = [];
  await page.route('**/api/home**', async route => {
    const url = new URL(route.request().url());
    let body;
    if (url.pathname === '/api/home') body = { ok: true, supported: { ok: true }, installed: true, enabled: true, active: true, writable: true, layout, haLines, history: true };
    else if (url.pathname.endsWith('/catalogue')) body = { ok: true, apps: [], channels: [], devices: [], layout, order: { app: ['lg-home'] } };
    else if (url.pathname.endsWith('/layout')) {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (patch.topOrder) layout.topOrder = patch.topOrder;
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    } else body = { ok: true };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  const names = () => page.locator('#home-top-order .ss-li-name').allTextContents();
  try {
    await page.goto(base + '/?tab=home');
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    await page.waitForFunction(() => { const r = document.getElementById('home-top-order-row'); return r && r.offsetParent && r.querySelector('.ss-li-name'); });
    const before = await names();
    if (before[0] !== 'Weather' || before.length !== 3) fail('listed as ' + JSON.stringify(before));
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await page.locator('#home-top-order .ss-li-item').nth(1).getByRole('button', { name: 'Move up' }).click();
    await saved;
    if (JSON.stringify(saves[saves.length - 1]) !== JSON.stringify({ topOrder: ['info', 'weather', 'board'] })) fail('a move saved ' + JSON.stringify(saves));
    await page.waitForFunction(() => document.querySelector('#home-top-order .ss-li-name').textContent !== 'Weather');
    layout.view = 'alternative';
    await page.reload();
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    await page.waitForFunction(() => { const s = document.getElementById('home-weather-sel'); return s && s.offsetParent; });
    if (await page.locator('#home-top-order-row').isVisible()) fail('offered in the Alternative View');
    layout.view = 'standard';
    haLines = { api: false, mqtt: false };
    await page.reload();
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    await page.waitForFunction(() => { const s = document.getElementById('home-weather-sel'); return s && s.offsetParent; });
    if (await page.locator('#home-top-order-row').isVisible()) fail('offered without Home Assistant');
  } catch (e) {
    fail(e.message);
  }
  await page.close();
}

// The Home tab's Weather setting: the source, and a place found by name for
// Open-Meteo. The search is answered here, so the check never reaches Open-Meteo.
// The remote's battery after the date: a percentage, or a step remote's word,
// orange once low, and gone when the heartbeat brings none.
async function visitHomeRemoteBattery(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home remote battery: ' + e.message));
  const fail = what => problems.push('Home remote battery: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, hidden: { app: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  let battery = null;
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1,
      apps: [{ id: 'app', title: 'App' }], devices: [], channels: [], sources: { channels: 0 }, order: { app: ['app', 'lg-home'] } });
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
    return reply({ ok: true, build: 'battery', layoutVersion: 1, remoteBattery: battery });
  });
  const beat = async () => {
    const replied = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/beat');
    await page.clock.fastForward(5000);
    await replied;
    await page.evaluate(() => 0);
  };
  const shown = () => page.evaluate(() => {
    const b = document.getElementById('rbat');
    if (getComputedStyle(b).display === 'none') return null;
    return { text: document.getElementById('rbatPct').textContent, low: b.classList.contains('low'),
      colour: getComputedStyle(b).color, label: b.getAttribute('aria-label') };
  });
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    if (await shown()) fail('shown before the heartbeat brought it');
    battery = { level: 87, step: null, low: false };
    await beat();
    const pct = await shown();
    if (!pct || pct.text !== '87%' || pct.low || pct.label !== 'Remote battery: 87%') fail('87% was shown as ' + JSON.stringify(pct));
    battery = { level: null, step: 'mid', low: false };
    await beat();
    const mid = await shown();
    if (!mid || mid.text !== 'Medium' || mid.low) fail('a MID step was shown as ' + JSON.stringify(mid));
    battery = { level: null, step: 'low', low: true };
    await beat();
    const low = await shown();
    if (!low || low.text !== 'Low' || !low.low || low.colour !== 'rgb(255, 138, 76)') fail('a LOW step was shown as ' + JSON.stringify(low));
    battery = { level: 15, step: null, low: true };
    await beat();
    const lowPct = await shown();
    if (!lowPct || lowPct.text !== '15%' || !lowPct.low) fail('15% was shown as ' + JSON.stringify(lowPct));
    battery = null;
    await beat();
    if (await shown()) fail('still shown once the heartbeat brought none');
  } catch (e) {
    fail(e.message);
  } finally { await page.close(); }
}

// The setting is offered only where the badge could ever show.
async function visitHomeRemoteBatterySetting(browser, base, problems) {
  const fail = what => problems.push('Home remote battery setting: ' + what);
  for (const available of [true, false]) {
    const page = await browser.newPage();
    page.on('pageerror', e => problems.push('Home remote battery setting: ' + e.message));
    const layout = { rows: ['app'], order: { app: [] }, sort: { app: 'custom' }, hidden: { app: [] }, channels: [],
      hintSeen: true, searchHintSeen: true, remoteBattery: 'low' };
    const saves = [];
    await page.route('**/api/home**', async route => {
      const url = new URL(route.request().url());
      let body;
      if (url.pathname === '/api/home') body = { ok: true, supported: { ok: true }, installed: true, enabled: true, active: true,
        writable: true, layout, history: true, remoteBatteryAvailable: available };
      else if (url.pathname.endsWith('/catalogue')) body = { ok: true, apps: [], channels: [], devices: [], layout, order: { app: ['lg-home'] } };
      else if (url.pathname.endsWith('/layout')) {
        const patch = route.request().postDataJSON();
        saves.push(patch);
        if (patch.remoteBattery) layout.remoteBattery = patch.remoteBattery;
        body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
      } else body = { ok: true };
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    try {
      await page.goto(base + '/?tab=home');
      await page.locator('#home-subnav button[data-home-view="behavior"]').click();
      // Weather's row, beside it, shows once the tab has drawn.
      await page.waitForFunction(() => { const s = document.getElementById('home-weather-sel'); return s && s.offsetParent; });
      const sel = page.locator('#home-remote-battery-sel');
      if (!available) {
        if (await sel.isVisible()) fail('offered with no battery to show');
      } else {
        if (!await sel.isVisible()) fail('not offered with a remote whose battery is read');
        else {
          if (await sel.inputValue() !== 'low') fail('read ' + await sel.inputValue() + ' for When low');
          const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
          await sel.selectOption('always');
          await saved;
          if (JSON.stringify(saves) !== '[{"remoteBattery":"always"}]') fail('choosing Always saved ' + JSON.stringify(saves));
        }
      }
    } catch (e) {
      fail(e.message);
    } finally { await page.close(); }
  }
}

// Home button opens Glasshouse Bar: with Glasshouse Home on, on webOS 11 with a native bar too, not with a webOS 2 relay, and with the Bar's own rows beside it.
async function visitHomeOpensBarSetting(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home opens the Bar setting: ' + e.message));
  const fail = what => problems.push('Home opens the Bar setting: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, sort: { app: 'custom' }, hidden: { app: [] }, channels: [], homeOpensBar: false };
  const bar = { enabled: false, offered: true };
  const saves = [];
  await page.route('**/api/home**', async route => {
    const url = new URL(route.request().url());
    let body = { ok: true };
    if (url.pathname === '/api/home') body = { ok: true, supported: { ok: true }, installed: true, enabled: true, active: true, writable: true, layout, bar };
    else if (url.pathname.endsWith('/catalogue')) body = { ok: true, apps: [], channels: [], devices: [], layout, order: { app: ['lg-home'] } };
    else if (url.pathname.endsWith('/layout')) {
      saves.push(route.request().postDataJSON());
      Object.assign(layout, saves[saves.length - 1]);
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=home');
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    const pill = page.locator('#home-opens-bar');
    await pill.waitFor();
    if (await pill.textContent() !== 'Off') fail('read ' + await pill.textContent() + ' while off');
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await pill.click();
    await saved;
    await page.waitForFunction(() => document.getElementById('home-opens-bar').textContent === 'On');
    if (JSON.stringify(saves) !== '[{"homeOpensBar":true}]') fail('saved ' + JSON.stringify(saves));
    await page.locator('#home-subnav button[data-home-view="appearance"]').click();
    if (!await page.locator('#home-bar-clock-row').isVisible()) fail('the Bar\'s own rows not shown');
    bar.relay = 'Magic Remote only';
    await page.goto(base + '/?tab=home');
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    await page.locator('#home-nav-sound-sel').waitFor();
    if (await pill.isVisible()) fail('offered with a relay bar');
  } finally {
    await page.close();
  }
}

// Each radio screen on offer is saved as itself: the wireframe was once offered and saved as Now playing.
// Stop on the web dashboard closes the station it showed, and leaves any other channel alone.
async function visitRadioStop(browser, base, problems) {
  const channels = [{ id: 'p1:x1', pl: 'p1', key: 'x1', name: 'Harbour TV', group: 'TV', number: '1' },
    { id: 'p1:x2', pl: 'p1', key: 'x2', name: 'Hill Radio', group: 'Radio', number: '2', radio: true }];
  for (const app of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const fail = m => problems.push('Radio stop' + (app ? ' in the app' : '') + ': ' + m);
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(() => {
      HTMLMediaElement.prototype.load = function () {};
      HTMLMediaElement.prototype.pause = function () {};
      HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      Object.defineProperty(HTMLMediaElement.prototype, 'onerror', { set: function () {}, get: function () { return null; } });
    });
    await page.route('**/api/home/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/catalogue')) return route.fulfill({ json: { ok: true, layoutVersion: 1,
        layout: { rows: ['radio', 'iptv'], order: {}, sort: {}, hidden: {}, channels: [], hintSeen: true, searchHintSeen: true, livePreview: false },
        apps: [], devices: [], channels: [], iptv: channels, iptvStatus: { count: 2, lineup: 2, lineupRevision: 1 }, sources: { iptv: true }, order: { iptv: ['p1:x1'], radio: ['p1:x2'] } } });
      return route.fulfill({ json: { ok: true, layoutVersion: 1 } });
    });
    const leases = [];
    await page.route('**/api/iptv/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/lease')) leases.push(route.request().postDataJSON());
      if (url.pathname.endsWith('/lineup')) return route.fulfill({ json: { ok: true, revision: 1, channels, sections: [], favourites: ['p1:x1', 'p1:x2'] } });
      if (url.pathname.endsWith('/stream')) return route.fulfill({ json: { ok: true, url: 'http://s.test/a.mp3', format: 'mp3', radio: url.searchParams.get('key') === 'x2' } });
      return route.fulfill({ json: { ok: true, guide: {} } });
    });
    const relaunch = detail => page.evaluate(d => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: d })), detail);
    try {
      await page.goto(base + '/assets/home.html?' + (app ? 'mode=iptv&pl=p1&key=x2' : ''));
      if (!app) {
        await page.waitForSelector('.row[data-key="radio"] .tile.focus');
        // OK opens a tile as it is let go: held, it is the tile's menu.
        await page.evaluate(() => ['keydown', 'keyup'].forEach(type => document.dispatchEvent(new KeyboardEvent(type, { keyCode: 13, bubbles: true }))));
      }
      await page.waitForSelector('#stage.playing', { timeout: 8000 });
      await relaunch({ glasshouse: 'stopRadio', id: 'p1:x1' });
      await page.waitForTimeout(300);
      if (leases.length && !leases[leases.length - 1].on) fail('a Stop for another channel closed it');
      await relaunch({ glasshouse: 'stopRadio', id: 'p1:x2' });
      await page.waitForSelector('#stage:not(.playing)', { timeout: 8000 });
      await page.waitForTimeout(300);
      if (!leases.length || leases[leases.length - 1].on) fail('the station was not let go: ' + JSON.stringify(leases.slice(-1)));
      const guide = await page.locator('#stage.guiding').count() === 1;
      if (guide !== app) fail(app ? 'the app is left without its guide' : 'the guide opened over Home');
    } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
  }
}

// The station playing under the header on every tab but Radio's own, and its Stop.
async function visitRadioLine(browser, base, problems) {
  for (const width of [1280, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const fail = what => problems.push('Radio line at ' + width + ': ' + what);
    page.on('pageerror', e => fail(e.message));
    let radio = { id: 'p1:x2', name: 'Hill Radio', artist: 'An artist with a name too long for the width of a phone', title: 'Night <b>' }, refuse = false, stops = 0;
    await page.route('**/api/stats*', async route => {
      const d = await (await route.fetch()).json();
      Object.assign(d, { powerState: { raw: 'Active', label: 'On', systemOn: true, screenOn: true } });
      delete d.radio;
      if (radio) d.radio = radio;
      return route.fulfill({ json: d });
    });
    await page.route('**/api/iptv/stop', route => {
      stops++;
      if (refuse) return route.fulfill({ json: { ok: false, error: 'The TV did not answer.' } });
      radio = null;
      return route.fulfill({ json: { ok: true } });
    });
    try {
      await page.goto(base + '/?tab=control');
      await page.waitForSelector('#radio-line:not([hidden])');
      const s = await page.evaluate(() => {
        const line = q('radio-line').getBoundingClientRect(), stop = q('radio-line-stop').getBoundingClientRect();
        return { name: q('radio-line-name').textContent, track: q('radio-line-track').textContent, height: line.height, gap: stop.left - q('radio-line-track').getBoundingClientRect().right, in: stop.right <= innerWidth, sideways: document.documentElement.scrollWidth > innerWidth };
      });
      if (s.name !== 'Hill Radio' || !/phone \u2013 Night <b>$/.test(s.track)) fail('it reads ' + s.name + ' / ' + s.track);
      if (width > 620 && s.gap > 40) fail('Stop is ' + s.gap + ' pixels from the track');
      if (s.height > 64 || !s.in || s.sideways) fail('it does not fit: ' + JSON.stringify(s));
      await page.evaluate(() => showTab('audio'));
      if (!await page.locator('#radio-line').isVisible()) fail('another tab does not show it');
      await page.evaluate(() => { showTab('iptv'); q('iptvpane').dataset.iptvView = 'radio'; renderRadioLine(); });
      if (await page.locator('#radio-line').isVisible()) fail('the Radio tab shows it twice');
      await page.evaluate(() => showTab('control'));
      refuse = true;
      await page.click('#radio-line-stop');
      await page.waitForFunction(() => /did not answer/.test(document.getElementById('err').textContent));
      if (!await page.locator('#radio-line').isVisible()) fail('it went though the station plays on');
      refuse = false;
      await page.click('#radio-line-stop');
      await page.waitForSelector('#radio-line', { state: 'hidden' });
      if (stops !== 2) fail(stops + ' stops were sent');
    } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {}); await page.close(); }
  }
}

async function visitRadioScreenSetting(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Radio screen setting: ' + e.message));
  const fail = what => problems.push('Radio screen setting: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, sort: { app: 'custom' }, hidden: { app: [] }, channels: [], hintSeen: true, searchHintSeen: true, radioScreen: 'nowPlaying' };
  const saves = [];
  await page.route('**/api/home**', async route => {
    const url = new URL(route.request().url());
    let body = { ok: true };
    if (url.pathname === '/api/home') body = { ok: true, supported: { ok: true }, installed: true, enabled: true, active: true, writable: true, layout, history: true };
    else if (url.pathname.endsWith('/catalogue')) body = { ok: true, apps: [], channels: [], devices: [], layout, order: { app: ['lg-home'] } };
    else if (url.pathname.endsWith('/layout')) {
      const patch = route.request().postDataJSON();
      saves.push(patch.radioScreen);
      Object.assign(layout, patch);
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=iptv');
    await page.waitForFunction(() => typeof homeTvRadioScreenHtml === 'function' && homeLayout && iptvWritable());
    // A copy of the row: the tab shows its own once a playlist is ready.
    const offered = await page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<div id="radio-row-copy">' + homeTvRadioScreenHtml() + '</div>');
      return [...document.querySelectorAll('#radio-row-copy [data-look]')].map(o => o.dataset.look);
    });
    if (offered.indexOf('wireframe') === -1 || offered.indexOf('waveform') === -1) fail('the wireframe or the waveform is not offered');
    for (const v of offered.slice(1).concat(offered[0])) {
      const before = saves.length;
      await page.evaluate(value => document.querySelector('#radio-row-copy [data-look="' + value + '"]').click(), v);
      for (let i = 0; i < 40 && saves.length === before; i++) await page.waitForTimeout(50);
      if (saves[before] !== v) fail(v + ' was saved as ' + saves[before]);
      const picked = () => page.evaluate(() => [...document.querySelectorAll('#radio-row-copy .ss-card.on, #radio-row-copy [aria-pressed="true"]')].map(o => o.dataset.look).join());
      if (!await waitUntil(page, async () => await picked() === v)) fail(await picked() + ' is marked with ' + v + ' chosen');
    }
    // A wide control beside a long explanation goes below it, at every width, rather than squeeze it to a few letters.
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="wide-row"><div class="prot-row"><div class="prot-main"><div class="prot-title">A row</div><div class="prot-desc">What this setting does, in a sentence of the usual length.</div></div>' +
      '<div class="prot-status"><select class="pill-sel"><option>A choice with a rather long name to it</option></select></div></div></div>'));
    for (const width of [280, 340, 420, 700]) {
      const text = await page.evaluate(width => { document.getElementById('wide-row').style.width = width + 'px'; return document.querySelector('#wide-row .prot-main').offsetWidth; }, width);
      if (text < 200) fail('the text beside a wide list is ' + text + 'px in ' + width);
    }
  } catch (e) {
    fail(e.message.split('\n')[0]);
  } finally { await page.close(); }
}

async function visitHomeWeatherSetting(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home weather setting: ' + e.message));
  const fail = what => problems.push('Home weather setting: ' + what);
  const layout = { rows: ['app'], order: { app: [] }, sort: { app: 'custom' }, hidden: { app: [] }, channels: [],
    hintSeen: true, searchHintSeen: true, weather: 'ha', weatherPlace: null };
  const saves = [], searches = [];
  const glasgow = { name: 'Glasgow', admin: 'Scotland', country: 'United Kingdom', countryCode: 'GB', lat: 55.8652, lon: -4.2576 };
  await page.route('**/api/home**', async route => {
    const url = new URL(route.request().url());
    let body;
    if (url.pathname === '/api/home') body = { ok: true, supported: { ok: true }, installed: true, enabled: true, active: true, writable: true, layout, history: true };
    else if (url.pathname.endsWith('/catalogue')) body = { ok: true, apps: [], channels: [], devices: [], layout, order: { app: ['lg-home'] } };
    else if (url.pathname.endsWith('/weather/places')) {
      searches.push(url.searchParams.get('q'));
      body = { ok: true, places: url.searchParams.get('q') === 'Glasgow' ? [glasgow] : [] };
    } else if (url.pathname.endsWith('/layout')) {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (patch.weather) layout.weather = patch.weather;
      if (patch.weatherPlace !== undefined) layout.weatherPlace = patch.weatherPlace;
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    } else body = { ok: true };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=home');
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    const sel = page.locator('#home-weather-sel');
    await page.waitForFunction(() => { const s = document.getElementById('home-weather-sel'); return s && !s.disabled && s.offsetParent; });
    if (await sel.inputValue() !== 'ha') fail('the source read ' + await sel.inputValue() + ' for Home Assistant');
    if (await page.locator('#home-weather-place').isVisible()) fail('the place search shown for Home Assistant');
    let saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await sel.selectOption('internet');
    await saved;
    await page.locator('#home-weather-place').waitFor();
    if (!/Search for your town/.test(await page.locator('#home-weather-chosen').textContent())) fail('no prompt to choose a place');
    await page.locator('#home-weather-q').fill('Nowhere');
    await page.locator('#home-weather-go').click();
    await page.locator('#home-weather-results').getByText('No places found').waitFor();
    await page.locator('#home-weather-q').fill('Glasgow');
    await page.locator('#home-weather-q').press('Enter');
    const pick = page.locator('#home-weather-results button');
    await pick.first().waitFor();
    if (await pick.first().textContent() !== 'Glasgow, Scotland, United Kingdom') fail('a place read ' + await pick.first().textContent());
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await pick.first().click();
    await saved;
    const last = saves[saves.length - 1];
    if (last.weather !== 'internet' || !last.weatherPlace || last.weatherPlace.lat !== glasgow.lat) fail('choosing a place saved ' + JSON.stringify(last));
    await page.waitForFunction(() => /Glasgow, Scotland/.test(document.getElementById('home-weather-chosen').textContent));
    if (JSON.stringify(searches) !== '["Nowhere","Glasgow"]') fail('searched for ' + JSON.stringify(searches));
    if (!/GeoNames/.test(await page.locator('#home-weather-place').textContent())) fail('no credit for the place search');
    const unit = page.locator('#home-weather-unit');
    if (await unit.inputValue() !== 'auto') fail('the temperature read ' + await unit.inputValue() + ' before a choice');
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await unit.selectOption('F');
    await saved;
    if (saves[saves.length - 1].weatherUnit !== 'F') fail('choosing Fahrenheit saved ' + JSON.stringify(saves[saves.length - 1]));
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await sel.selectOption('off');
    await saved;
    await page.waitForFunction(() => document.getElementById('home-weather-unit-row').hidden);
    await page.waitForFunction(() => document.getElementById('home-weather-place').hidden);
  } catch (e) {
    fail(e.message);
  } finally { await page.close(); }
}

// The TV's tile, Keep the preview on and Preview in the tile.
// webOS 4 (a C8, 4.4.3, #1208): its browser has no broadcast-preview type, and
// its channels report no signal, so a playing channel must not be blanked.
async function visitHomePreviewWebos4(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home preview on webOS 4: ' + e.message));
  const layout = { rows: ['dev'], order: { dev: [] }, hidden: { dev: [] }, channels: [], hintSeen: true, searchHintSeen: true,
    livePreview: true, previewAlways: false, previewInTile: false, picture: false };
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1,
      supported: { ok: true, webos: '4.4.3', standalone: true },
      apps: [], channels: [], sources: { channels: 1 },
      devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0, channel: { id: 'two', number: '2', name: 'Two' } }],
      order: { dev: ['tv'] } });
    if (url.pathname.endsWith('/now')) return reply({ kind: 'input', port: 1 });
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
    // As the C8 answers: no videooutput service, so never a signal.
    if (url.pathname.endsWith('/picture')) return reply({ ok: true, input: 'dtv', signal: null, range: 'sdr', mode: null, light: null, oled: true });
    return reply({ ok: true, build: 'preview', layoutVersion: 1 });
  });
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    if (!await page.locator('.tile.dev.tuner .dhead .dico svg').count()) {
      problems.push('Home preview on webOS 4: the TV tuner tile has no icon');
    }
    await page.clock.fastForward(400);
    await page.waitForTimeout(100);
    const type = await page.evaluate(() => {
      const s = document.querySelector('#pvVideo source');
      return s ? s.getAttribute('type') + ' ' + s.getAttribute('src') : null;
    });
    if (type !== 'service/webos-broadcast tv://two') problems.push('Home preview on webOS 4: the channel did not play as service/webos-broadcast, ' + type);
    if (type) await page.locator('#pvVideo').dispatchEvent('playing');
    // Past every try for a signal (0.5 s, then 15 at 0.4 s).
    for (let i = 0; i < 8; i++) { await page.clock.fastForward(1000); await page.waitForTimeout(30); }
    const cls = await page.evaluate(() => document.getElementById('preview').className);
    if (!/\bon\b/.test(cls) || /blank/.test(cls)) problems.push('Home preview on webOS 4: a playing channel with no signal was blanked (' + cls + ')');
  } finally {
    await page.close();
  }
}

// Preview size (#1210): Medium and Large keep the small preview's top and right
// edges in both views, and the rows start below the picture.
async function visitHomePreviewSize(browser, base, problems) {
  const boxes = {};
  for (const view of ['standard', 'alternative']) {
    for (const size of ['small', 'medium', 'large']) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      page.on('pageerror', e => problems.push('Home preview size: ' + e.message));
      const layout = { rows: ['dev'], order: { dev: [] }, hidden: { dev: [] }, channels: [], hintSeen: true, searchHintSeen: true,
        livePreview: true, previewAlways: false, previewInTile: false, previewSize: size, view, picture: false };
      await page.addInitScript(() => {
        HTMLMediaElement.prototype.load = function () {};
        HTMLMediaElement.prototype.pause = function () {};
        HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      });
      await page.route('**/api/home/**', route => {
        const url = new URL(route.request().url());
        const reply = body => route.fulfill({ json: body });
        if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1,
          supported: { ok: true, webos: '9.2.0' }, apps: [], channels: [], sources: { channels: 1 },
          devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0, channel: { id: 'two', number: '2', name: 'Two' } }],
          order: { dev: ['tv'] } });
        if (url.pathname.endsWith('/now')) return reply({ kind: 'input', port: 1 });
        if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
        if (url.pathname.endsWith('/picture')) return reply({ ok: true, input: 'dtv', signal: 'ok', range: 'sdr', mode: null, light: null, oled: true });
        return reply({ ok: true, build: 'preview', layoutVersion: 1 });
      });
      try {
        await page.clock.install();
        await page.goto(base + '/assets/home.html');
        await page.waitForSelector('.tile');
        await page.clock.fastForward(400);
        await page.waitForTimeout(100);
        boxes[view + ' ' + size] = await page.evaluate(() => {
          const pv = document.getElementById('preview').getBoundingClientRect();
          return { on: /\bon\b/.test(document.getElementById('preview').className), top: pv.top, right: pv.right, bottom: pv.bottom,
                   width: pv.width, height: pv.height, rows: document.getElementById('rows').getBoundingClientRect().top };
        });
      } finally {
        await page.close();
      }
    }
    const small = boxes[view + ' small'];
    [['small', 356, 200], ['medium', 512, 288], ['large', 640, 360]].forEach(([size, w, h]) => {
      const b = boxes[view + ' ' + size];
      const name = 'Home preview size, ' + view + ' ' + size + ': ';
      if (!b.on) return problems.push(name + 'the preview did not show');
      if (b.width !== w || b.height !== h) problems.push(name + 'the preview is ' + b.width + 'x' + b.height + ', not ' + w + 'x' + h);
      if (Math.abs(b.top - small.top) > 1 || Math.abs(b.right - small.right) > 1) problems.push(name + 'the preview moved from the small one\'s top right corner');
      if (b.rows < b.bottom + 30) problems.push(name + 'the rows start at ' + b.rows + ', under the preview, which ends at ' + b.bottom);
    });
  }
}

// Small stacks the source and details beside the picture. Larger previews
// put them underneath because the strip has no room left beside them.
async function visitHomePreviewSizeDetails(browser, base, problems) {
  for (const view of ['standard', 'alternative']) {
    for (const size of ['small', 'medium', 'large']) {
      const name = 'Home preview details, ' + view + ' ' + size + ': ';
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      page.on('pageerror', e => problems.push(name + e.message));
      const layout = { rows: ['dev'], order: { dev: [] }, hidden: { dev: [] }, channels: [], hintSeen: true, searchHintSeen: true,
        livePreview: true, previewAlways: false, previewInTile: false, previewSize: size, view, picture: true };
      await page.addInitScript(() => {
        HTMLMediaElement.prototype.load = function () {};
        HTMLMediaElement.prototype.pause = function () {};
        HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      });
      await page.route('**/api/home/**', route => {
        const url = new URL(route.request().url());
        const reply = body => route.fulfill({ json: body });
        if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1,
          supported: { ok: true, webos: '9.2.0' }, apps: [], channels: [], sources: { channels: 0 },
          devices: [{ id: 'player', name: 'A long player name for the strip', input: 'hdmi1', port: 1 }],
          order: { dev: ['player'] } });
        if (url.pathname.endsWith('/now')) return reply({ kind: 'input', port: 1, title: 'A long player name for the strip', devices: ['player'] });
        if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
        if (url.pathname.endsWith('/signal')) return reply({ ok: true, signal: true });
        if (url.pathname.endsWith('/picture')) return reply({ ok: true, signal: { width: 3840, height: 2160, hz: 60, hdr: 'hdr10' },
          mode: { display: 'Filmmaker Mode' }, light: 80, oled: true });
        return reply({ ok: true, build: 'details', layoutVersion: 1 });
      });
      try {
        await page.clock.install();
        await page.goto(base + '/assets/home.html');
        await page.waitForSelector('.tile');
        await page.clock.fastForward(400);
        await page.waitForTimeout(100);
        if (await page.locator('#pvVideo source').count()) await page.locator('#pvVideo').dispatchEvent('playing');
        for (let i = 0; i < 6; i++) { await page.clock.fastForward(1000); await page.waitForTimeout(30); }
        const box = await page.evaluate(() => {
          const r = id => document.getElementById(id).getBoundingClientRect();
          const pv = document.getElementById('preview');
          return { source: r('source'), via: r('srcVia'), live: document.getElementById('srcKind').classList.contains('live'),
            cls: pv.className, pv: r('preview'), info: r('pvInfo'), name: r('pvName'), rows: r('rows').top,
            title: document.getElementById('pvNameTitle').textContent,
            sourceShown: getComputedStyle(document.getElementById('source')).visibility !== 'hidden',
            infoShown: getComputedStyle(document.getElementById('pvInfo')).display !== 'none' };
        });
        if (!/\binfo\b/.test(box.cls) || !box.infoShown) { problems.push(name + 'the picture details did not show (' + box.cls + ')'); continue; }
        if (size === 'small') {
          if (!box.sourceShown || !box.live || box.via.bottom > box.info.top || box.source.top < box.pv.top ||
              box.info.bottom > box.pv.bottom || box.source.right !== box.info.right || box.source.right >= box.pv.left ||
              box.pv.left - box.source.right > 32) problems.push(name + 'source and details should line up beside the picture');
          continue;
        }
        if (box.info.top < box.pv.bottom) problems.push(name + 'the details are not under the preview');
        if (box.info.left < box.pv.left - 1 || box.info.right > box.pv.right + 1) problems.push(name + 'the details reach past the preview');
        if (box.title !== 'A long player name for the strip') problems.push(name + 'the preview is not named under it, ' + JSON.stringify(box.title));
        if (Math.abs(box.name.left - box.pv.left) > 1 || box.name.top < box.pv.bottom) problems.push(name + 'the name is not under the preview on the left');
        if (box.name.right > box.info.left) problems.push(name + 'the name runs into the details');
        if (box.sourceShown) problems.push(name + 'Last watched is still shown beside the preview');
        if (box.rows < Math.max(box.info.bottom, box.name.bottom) + 20) problems.push(name + 'the rows start at ' + box.rows + ', under the name and details');
      } finally {
        await page.close();
      }
    }
  }
}

async function visitHomePreviewOptions(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home preview options: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: ['one'], hintSeen: true, searchHintSeen: true,
    livePreview: true, previewAlways: false, previewInTile: false, picture: false };
  let version = 1, now = { kind: 'input', port: 1 }, covered = false, signalOn = true;
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: version,
      apps: [{ id: 'app', title: 'App' }],
      devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0, channel: { id: 'two', number: '2', name: 'Two' } },
        { id: 'player', name: 'Player', port: 1 }],
      channels: [{ id: 'one', name: 'One', number: '1' }], sources: { channels: 2 },
      order: { app: ['app', 'lg-home'], dev: ['tv', 'player'], ch: ['one'] } });
    if (url.pathname.endsWith('/now')) return reply(now);
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
    if (url.pathname.endsWith('/signal')) return reply({ ok: true, signal: signalOn });
    if (url.pathname.endsWith('/picture')) return reply({ ok: true, signal: { width: 1920, height: 1080, hz: 25, hdr: 'sdr' } });
    return reply({ ok: true, build: 'preview', layoutVersion: version, covered, saver: covered });
  });
  async function changeLayout(change) {
    Object.assign(layout, change);
    version++;
    const updated = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await page.clock.fastForward(5000);
    await updated;
    await page.waitForTimeout(100);
  }
  const source = () => page.evaluate(() => {
    const s = document.querySelector('#pvVideo source');
    return s ? s.getAttribute('type') + ' ' + s.getAttribute('src') : null;
  });
  const shownIn = () => page.evaluate(() => {
    const pv = document.getElementById('preview');
    if (pv.parentNode.closest && pv.parentNode.closest('.tile')) return 'reparented:' + pv.parentNode.closest('.tile').querySelector('.nm').textContent;
    if (!pv.classList.contains('intile')) return pv.parentNode.id;
    const tile = document.querySelector('#rows .tile.live');
    if (!tile) return 'unmarked:' + pv.parentNode.id;
    const a = tile.getBoundingClientRect(), b = pv.getBoundingClientRect();
    const aligned = ['left', 'top', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) < 2);
    return aligned ? tile.querySelector('.nm').textContent : 'misaligned:' + tile.querySelector('.nm').textContent;
  });
  async function rest() {
    await page.clock.fastForward(400);
    await page.waitForTimeout(100);
    if (await page.locator('#pvVideo source').count()) await page.locator('#pvVideo').dispatchEvent('playing');
    await page.waitForTimeout(50);
  }
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    // Apps first: nothing to preview there unless kept on.
    await rest();
    if (await source()) problems.push('Home preview options: an app tile had a preview');
    await page.keyboard.press('ArrowDown');
    await rest();
    if (await source() !== 'service/webos-broadcast-preview tv://two') problems.push('Home preview options: the TV tile did not preview its last channel, ' + await source());
    if (await shownIn() !== 'now') problems.push('Home preview options: the preview was not beside the clock');
    // The screen saver over the view stops the preview, and its end brings it back (#1209).
    const before = await source();
    if (!before) problems.push('Home preview options: nothing previewed before the screen saver');
    // The next heartbeat's reply, not a time: on a slow runner it can arrive
    // after a fixed fast-forward, and the preview then starts after the check.
    const heartbeat = async () => {
      const replied = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/beat');
      await page.clock.fastForward(5000);
      await replied;
      await page.evaluate(() => 0);
    };
    covered = true;
    await heartbeat();
    await rest();
    if (await source()) problems.push('Home preview options: the preview kept playing under the screen saver');
    covered = false;
    await heartbeat();
    await rest();
    if (await source() !== before) problems.push('Home preview options: the preview did not come back after the screen saver, ' + await source());
    await changeLayout({ previewInTile: true });
    if (await shownIn() !== 'TV') problems.push('Home preview options: Preview in the tile left it at ' + await shownIn());
    if (await page.locator('#now.previewing').count()) problems.push('Home preview options: the top strip still named the preview in the tile');
    // A rebuilt row keeps the preview in its tile.
    await changeLayout({ hintSeen: false });
    await changeLayout({ hintSeen: true });
    if (await shownIn() !== 'TV') problems.push('Home preview options: a rebuilt row lost the preview, ' + await shownIn());
    await page.keyboard.press('ArrowRight');
    await rest();
    if (await source() !== 'service/webos-external ext://hdmi:1' || await shownIn() !== 'Player') problems.push('Home preview options: the input tile did not take the preview');
    // Picture details arriving, and no picture, set the preview's state: it
    // stays over its tile (#1436), and with no picture is hidden there.
    await changeLayout({ picture: true });
    await rest();
    if (await shownIn() !== 'Player') problems.push('Home preview options: picture details moved the preview off its tile, ' + await shownIn());
    await page.keyboard.press('ArrowLeft');
    await rest();
    signalOn = false;
    await page.keyboard.press('ArrowRight');
    await rest();
    for (let i = 0; i < 20; i++) { await page.clock.fastForward(500); await page.waitForTimeout(20); }
    const blank = await page.evaluate(() => {
      const pv = document.getElementById('preview');
      return { blank: pv.classList.contains('blank'), intile: pv.classList.contains('intile'), shown: getComputedStyle(pv).display !== 'none' };
    });
    if (!blank.blank) problems.push('Home preview options: an input with no signal did not go blank');
    else if (!blank.intile || blank.shown) problems.push('Home preview options: with no picture the preview left its tile, ' + JSON.stringify(blank));
    signalOn = true;
    await changeLayout({ picture: false });
    await page.keyboard.press('ArrowUp');
    await rest();
    if (await source()) problems.push('Home preview options: the preview stayed with Keep the preview on off');
    await changeLayout({ previewAlways: true });
    await rest();
    if (await source() !== 'service/webos-external ext://hdmi:1' || await shownIn() !== 'Player') problems.push('Home preview options: Keep the preview on did not show the input last watched');
    now = { kind: 'app' };
    await changeLayout({ previewInTile: false });
    if (await shownIn() !== 'now') problems.push('Home preview options: switching Preview in the tile off left it in a tile');
  } catch (e) {
    problems.push('Home preview options: ' + e.message);
  }
  await page.close();
}

// Each animated background draws, the pictures step aside, and Off puts them back.
async function visitHomeAnimations(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home animations: ' + e.message));
  const layout = { rows: ['app'], order: { app: [], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] },
    channels: [], hintSeen: true, searchHintSeen: true, wallAnim: 'off', animTheme: 'auto',
    animThemes: [{ id: 'auto' }, { id: 'sunset', sky: '#3a0f3d', light: '#ff8a4c' }] };
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1,
      apps: [{ id: 'app', title: 'App' }], devices: [], channels: [], sources: {}, order: { app: ['app', 'lg-home'], dev: [], ch: [] },
      wallpapers: { available: true, slots: { morning: true, afternoon: true, evening: true, night: true }, revision: '1' } });
    if (url.pathname.endsWith('/now')) return reply({ kind: null });
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: {} });
    return reply({ ok: true, build: 'anim', layoutVersion: 1 });
  });
  // Something drawn on the canvas, over the background the page sets behind it.
  const drawn = () => page.evaluate(() => {
    const c = document.getElementById('anim'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 3; i < d.length; i += 16) if (d[i] > 8) lit++;
    return lit;
  });
  const open = async style => {
    layout.wallAnim = style;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
  };
  try {
    for (const style of ['waves', 'particles', 'aquarium', 'aurora', 'glow', 'stars', 'ripples']) {
      layout.animTheme = style === 'glow' ? 'sunset' : 'auto';
      await open(style);
      // Ripples start with a still surface; a drop falls within a few seconds.
      await page.waitForTimeout(style === 'ripples' ? 3500 : 800);
      if (await page.locator('#anim.on').count() !== 1) { problems.push('Home animations: ' + style + ' did not show'); continue; }
      if (!await drawn()) problems.push('Home animations: ' + style + ' drew nothing');
      const pictures = await page.evaluate(() => Array.prototype.some.call(document.querySelectorAll('#wall .layer'), l => +l.style.opacity > 0));
      if (pictures) problems.push('Home animations: the wallpaper showed under ' + style);
    }
    await open('off');
    await page.waitForTimeout(800);
    if (await page.locator('#anim.on').count()) problems.push('Home animations: Off left the canvas showing');
    if (await page.evaluate(() => document.getElementById('anim').width)) problems.push('Home animations: with none chosen, the canvas held pixels');
  } catch (e) {
    problems.push('Home animations: ' + e.message);
  }
  await page.close();
}

async function visitHomePreview(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home preview: ' + e.message));
  const layout = { rows: ['dev', 'ch', 'app'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: ['one'], hintSeen: true, searchHintSeen: true,
    livePreview: true, picture: false };
  let version = 1, holdPicture = false, latePicture = null, holdGuide = false, lateGuide = null, lateOpen = null;
  await page.addInitScript(() => {
    // Desktop Chrome has no webOS media service. Deliver its playing event
    // separately so the page still owns the dwell and metadata lifecycle.
    window.previewPlays = 0;
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { window.previewPlays++; return Promise.resolve(); };
  });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: version,
      apps: [], devices: [{ id: 'player', name: 'Player', port: 1 }],
      channels: [{ id: 'one', name: 'One', number: '1' }], sources: { channels: 1 },
      order: { app: ['lg-home'], dev: ['player'], ch: ['one'] } });
    if (url.pathname.endsWith('/now')) return reply({ kind: null });
    if (url.pathname.endsWith('/guide')) {
      if (holdGuide) { holdGuide = false; lateGuide = () => reply({ ok: true, guide: {} }); return; }
      return reply({ ok: true, guide: {} });
    }
    if (url.pathname.endsWith('/open')) { lateOpen = ok => reply({ ok }); return; }
    if (url.pathname.endsWith('/signal')) return reply({ ok: true, signal: true });
    if (url.pathname.endsWith('/picture')) {
      const body = { ok: true, mode: { display: 'Cinema' }, light: 95, oled: true,
        signal: { width: 1920, height: 1080, hz: 25, hdr: 'sdr' } };
      if (holdPicture) { holdPicture = false; latePicture = () => reply(body); return; }
      return reply(body);
    }
    return reply({ ok: true, build: 'preview', layoutVersion: version });
  });
  async function changeLayout(change) {
    Object.assign(layout, change);
    version++;
    const updated = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await page.clock.fastForward(5000);
    await updated;
    await page.waitForTimeout(100);
  }
  async function startPreview() {
    await page.clock.fastForward(400);
    await page.waitForSelector('#pvVideo source', { state: 'attached' });
    await page.locator('#pvVideo').dispatchEvent('playing');
    await page.clock.fastForward(1000);
    await page.waitForTimeout(100);
  }
  const waitFor = ready => waitUntil(page, ready);
  async function checkDetails(on, label) {
    // Shown details are waited for; hidden ones are checked as they are, so
    // details that appear late are not missed.
    const shown = on ? await waitFor(() => page.locator('#pvInfo').isVisible()) : await page.locator('#pvInfo').isVisible();
    if (shown !== on) problems.push('Home preview: ' + label);
    if (on && !await waitFor(async () => await page.locator('#pvMode').textContent() === 'Cinema')) problems.push('Home preview: missing picture mode');
  }
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    for (const kind of ['input', 'channel']) {
      if (kind === 'channel') await page.keyboard.press('ArrowDown');
      await startPreview();
      const plays = await page.evaluate(() => window.previewPlays);
      await checkDetails(false, kind + ' started with details disabled');
      await changeLayout({ picture: true });
      await checkDetails(true, kind + ' did not show details when enabled');
      await changeLayout({ picture: false });
      await checkDetails(false, kind + ' kept details after disabling');
      if (await page.evaluate(() => window.previewPlays) !== plays) problems.push('Home preview: changing details restarted ' + kind);
    }
    await changeLayout({ livePreview: false });
    if (await page.locator('#pvVideo source').count()) problems.push('Home preview: switching off kept its media source');
    await page.keyboard.press('ArrowUp');
    await changeLayout({ livePreview: true, picture: true });
    holdPicture = true;
    await startPreview();
    if (!await waitFor(() => !!latePicture)) throw new Error('no preview picture reply to delay');
    await changeLayout({ picture: false });
    await latePicture();
    await page.waitForTimeout(100);
    await checkDetails(false, 'a delayed reply restored disabled details');
    await changeLayout({ picture: true });
    await checkDetails(true, 'a delayed picture was unavailable after enabling details');
    await changeLayout({ livePreview: false });
    if (await page.locator('#preview').isVisible() || await page.locator('#pvVideo source').count()) {
      problems.push('Home preview: switching off kept its picture or media source');
    }
    holdGuide = true;
    await changeLayout({ livePreview: true });
    await startPreview();
    await page.keyboard.press('Enter');
    if (!await waitFor(() => !!(lateOpen && lateGuide))) throw new Error('no launch or guide reply to delay');
    await lateGuide();
    await page.waitForTimeout(100);
    await page.clock.fastForward(400);
    if (await page.locator('#pvVideo source').count()) problems.push('Home preview: a delayed guide reopened a source after OK');
    await lateOpen(false);
    await page.waitForTimeout(100);
    await page.clock.fastForward(400);
    if (!await page.locator('#pvVideo source').count()) problems.push('Home preview: a refused launch prevented retrying its preview');
    lateOpen = null;
    await page.keyboard.press('Enter');
    if (!await waitFor(() => !!lateOpen)) throw new Error('no second launch to complete');
    await lateOpen(true);
    await changeLayout({ showCec: false });
    await page.clock.fastForward(400);
    if (await page.locator('#pvVideo source').count()) problems.push('Home preview: a catalogue refresh reopened an accepted launch');
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await page.waitForTimeout(100);
    await page.clock.fastForward(400);
    if (!await page.locator('#pvVideo source').count()) problems.push('Home preview: returning to Home kept its preview suppressed');
  } finally { await page.close(); }
}

async function visitHomeVisibility(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home visibility: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true,
    showLastOn: false, showAppCount: false, showCec: false };
  let version = 1, releaseCatalogue = null;
  const zlib = require('zlib');
  const crc32 = buf => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0); b.write(type, 4, 4, 'ascii');
    data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const iconPng = (r, g, b, transBg) => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(24, 0); ihdr.writeUInt32BE(24, 4); ihdr[8] = 8; ihdr[9] = 6;
    const raw = Buffer.alloc(24 * (1 + 24 * 4));
    for (let y = 0; y < 24; y++) {
      const row = y * 97;
      for (let x = 0; x < 24; x++) {
        const inside = !transBg || (x >= 8 && x < 16 && y >= 8 && y < 16);
        const o = row + 1 + x * 4;
        raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = inside ? 255 : 0;
      }
    }
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  };
  const darkTransPng = iconPng(0, 0, 0, true), brightPng = iconPng(255, 255, 255, false);
  const iconPngs = { airplay: darkTransPng, darkred: darkTransPng, logo: iconPng(255, 255, 255, true), white: iconPng(255, 255, 255, true) };
  const reply = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === '/api/home/icon') {
      const body = iconPngs[url.searchParams.get('id')] || brightPng;
      return route.fulfill({ contentType: 'image/png', body });
    }
    if (pathname === '/api/home/now') return reply(route, { kind: 'input', port: 1, title: 'Player' });
    if (pathname === '/api/home/catalogue') {
      const body = { ok: true, layout, layoutVersion: String(version),
        apps: [{ id: 'airplay', title: 'AirPlay', icon: '/api/home/icon?id=airplay' },
          { id: 'opaque', title: 'Opaque', icon: '/api/home/icon?id=opaque', color: '#e50914', card: '/api/home/icon?id=wide' },
          { id: 'logo', title: 'Logo', icon: '/api/home/icon?id=logo', color: '#e50914' },
          { id: 'white', title: 'White', icon: '/api/home/icon?id=white', color: '#ffffff' },
          { id: 'darkred', title: 'Dark', icon: '/api/home/icon?id=darkred', color: '#e50914' }],
        devices: [{ id: 'player', name: 'Player', port: 1, address: '1.0.0.0' }], channels: [],
        sources: { channels: 0 }, order: { app: ['airplay', 'opaque', 'logo', 'white', 'darkred', 'lg-home'], dev: ['player'], ch: [] } };
      const snapshot = JSON.parse(JSON.stringify(body));
      releaseCatalogue = () => reply(route, snapshot);
      return;
    }
    return reply(route, { ok: true, build: 'one', layoutVersion: String(version) });
  });
  async function check(shown) {
    const actual = await page.evaluate(() => {
      const tile = document.querySelector('.tile.dev');
      const pathEl = tile.querySelector('.path');
      const st = tile.querySelector('.st');
      const scale = document.getElementById('stage').getBoundingClientRect().width / 1920 || 1;
      const tr = tile.getBoundingClientRect(), pr = pathEl.getBoundingClientRect(), sr = st.getBoundingClientRect();
      return {
        source: document.getElementById('srcTitle').textContent.trim(),
        last: !!document.querySelector('.tile.dev.last'),
        count: !!document.querySelector('[data-key="app"] h2 span'),
        cec: tile.querySelector('.st span').textContent.trim(),
        gap: Math.round((sr.top - pr.bottom) / scale * 10) / 10,
        bottomPad: Math.round((tr.bottom - sr.bottom) / scale * 10) / 10,
        clock: document.getElementById('clock').getBoundingClientRect().left
      };
    });
    if (actual.source !== (shown ? 'Player' : '') || actual.last !== shown || actual.count !== shown ||
        actual.cec !== (shown ? 'CEC 1.0.0.0' : '')) {
      problems.push('Home visibility: details did not follow the loaded switches: ' + JSON.stringify(actual));
    }
    if (!(actual.gap >= 10) || !(actual.bottomPad >= 16)) {
      problems.push('Home visibility: input tile path and status are cramped: ' + JSON.stringify(actual));
    }
    return actual.clock;
  }
  async function release() {
    for (let n = 0; !releaseCatalogue && n < 100; n++) await page.waitForTimeout(20);
    if (!releaseCatalogue) throw new Error('Home visibility: no catalogue request');
    const received = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await releaseCatalogue();
    releaseCatalogue = null;
    await received;
    await page.waitForTimeout(50);
  }
  try {
    await page.clock.install();
    const firstNow = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/now');
    await page.goto(base + '/assets/home.html');
    await firstNow;
    await page.waitForTimeout(50);
    if ((await page.locator('#srcTitle').textContent()).trim()) problems.push('Home visibility: last watched appeared before the layout loaded');
    if (await page.evaluate(() => getComputedStyle(document.getElementById('when')).visibility) !== 'hidden') {
      problems.push('Home visibility: the clock appeared before the layout loaded');
    }
    await release();
    await page.waitForSelector('.tile');
    const clock = await check(false);
    // Layouts saved before these switches existed retain all three details.
    delete layout.showLastOn; delete layout.showAppCount; delete layout.showCec;
    version++;
    await page.clock.fastForward(5000);
    await release();
    if (await check(true) !== clock) problems.push('Home visibility: the clock moved when last watched appeared');
    layout.showLastOn = layout.showAppCount = layout.showCec = false;
    version++;
    await page.clock.fastForward(5000);
    await release();
    if (await check(false) !== clock) problems.push('Home visibility: the clock moved when last watched was hidden');
    // The clock switched off keeps its space; the rows along the bottom sit lower.
    const place = () => page.evaluate(() => ({
      when: getComputedStyle(document.getElementById('when')).visibility,
      rowTop: document.querySelector('.row').getBoundingClientRect().top,
      rowsBottom: document.getElementById('rows').getBoundingClientRect().bottom,
      // The row in focus: along the bottom, the rows after it wait below the screen.
      lastBottom: document.querySelector('.row.active').getBoundingClientRect().bottom
    }));
    const centred = await place();
    layout.showClock = false;
    layout.rowsBottom = true;
    version++;
    await page.clock.fastForward(5000);
    await release();
    const bottom = await place();
    if (bottom.when !== 'hidden') problems.push('Home visibility: the clock stayed with it switched off');
    // Only a row's own margin is left below the row in focus.
    const gap = p => p.rowsBottom - p.lastBottom;
    if (!(bottom.rowTop > centred.rowTop) || !(gap(bottom) < gap(centred) / 3)) {
      problems.push('Home visibility: the rows are not along the bottom: ' + JSON.stringify({ centred, bottom }));
    }
    // Alternative View: the clock on the right, and the row titles hidden.
    layout.showClock = true;
    layout.view = 'alternative';
    version++;
    await page.clock.fastForward(5000);
    await release();
    const alt = await page.evaluate(() => ({
      when: document.getElementById('when').getBoundingClientRect().left,
      source: document.getElementById('source').getBoundingClientRect().left,
      titles: [].slice.call(document.querySelectorAll('.row > h2')).filter(h => h.offsetHeight).length
    }));
    if (!(alt.when > alt.source) || alt.titles) problems.push('Home visibility: Alternative View did not apply: ' + JSON.stringify(alt));
    await page.waitForSelector('.tile.app img.dark-ico');
    await page.waitForFunction(() => [].slice.call(document.querySelectorAll('.tile.app img')).every(i => i.complete && i.naturalWidth));
    const iconBg = await page.evaluate(() => [].slice.call(document.querySelectorAll('.tile.app img')).map(i => ({
      src: i.getAttribute('src'), dark: i.classList.contains('dark-ico'), bg: getComputedStyle(i).backgroundColor
    })));
    const ap = iconBg.find(i => i.src.includes('id=airplay')), op = iconBg.find(i => i.src.includes('id=opaque'));
    if (!ap || !ap.dark || ap.bg !== 'rgb(236, 231, 223)' || !op || op.dark) {
      problems.push('Home visibility: dark transparent icon check failed: ' + JSON.stringify(iconBg));
    }
    // An app's own colour goes behind a logo alone that stands out from it, and nothing else.
    const plates = ['logo', 'darkred', 'white', 'opaque'].map(id => (iconBg.find(i => i.src.endsWith('id=' + id)) || {}).bg);
    if (plates.join() !== ['rgb(229, 9, 20)', 'rgb(229, 9, 20)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'].join()) {
      problems.push('Home visibility: app colours behind icons: ' + JSON.stringify(iconBg));
    }
    layout.showAppLabels = false;
    version++;
    await page.clock.fastForward(5000);
    await release();
    const labelBox = await page.evaluate(() => {
      const stage = document.getElementById('stage');
      const nm = document.querySelector('.tile.app .nm');
      return { cls: stage.classList.contains('no-app-labels'), h: nm ? nm.offsetHeight : -1 };
    });
    if (!labelBox.cls || labelBox.h !== 0) problems.push('Home visibility: App labels off left app titles visible: ' + JSON.stringify(labelBox));
    layout.appCards = true;
    version++;
    await page.clock.fastForward(5000);
    await release();
    await page.waitForSelector('.card img.dark-ico');
    const cards = await page.evaluate(() => {
      const icon = document.querySelector('.card img.dark-ico'), logo = document.querySelector('.card img.logo');
      const card = getComputedStyle(logo.parentNode);
      return icon.offsetWidth === 104 && getComputedStyle(icon.parentNode).backgroundImage.includes('gradient') &&
        card.backgroundImage === 'none' && card.backgroundColor === 'rgb(0, 0, 0)' &&
        logo.offsetWidth === logo.parentNode.offsetWidth && !document.querySelector('.tile.app .nm').offsetHeight;
    });
    if (!cards) problems.push('Home visibility: fallback icons, wide artwork or hidden labels changed in card view');
  } finally { await page.close(); }
}

// The Magic Remote's pointer on a row of 30 apps: hover only focuses, resting
// at the screen's side glides the row, a click opens the tile under the
// pointer, the wheel scrolls, the keys go on from what is in view, and
// closing the app switcher leaves the rows scrolling.
async function visitHomeScrolling(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home scrolling: ' + e.message));
  const apps = Array.from({ length: 30 }, (_, i) => ({ id: 'app' + i, title: 'App ' + i }));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true };
  const opened = [];
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/catalogue')) {
      return reply({ ok: true, layout, apps, devices: [{ id: 'hdmi1:box', name: 'Box', port: 1 }], channels: [],
        sources: { channels: 0 }, order: { app: apps.map(a => a.id), dev: ['hdmi1:box'], ch: [] } });
    }
    if (url.pathname.endsWith('/now')) return reply({ kind: null });
    if (url.pathname.endsWith('/open')) { opened.push(JSON.parse(route.request().postData() || '{}')); return reply({ ok: true }); }
    if (url.pathname.endsWith('/switcher')) return reply({ ok: true, cards: apps.slice(0, 10).map(a => ({ id: a.id, name: a.title })) });
    return reply({ ok: true, build: 'one' });
  });
  const x = sel => page.evaluate(sel => {
    const m = /translateX\((-?[\d.]+)px\)/.exec(document.querySelector(sel).style.transform || '');
    return m ? -parseFloat(m[1]) : 0;
  }, sel);
  const settle = async (sel, from) => {
    const deadline = Date.now() + 4000;
    let last = await x(sel), stable = 0;
    while (Date.now() < deadline) {
      await page.waitForTimeout(50);
      const cur = await x(sel);
      if (cur === last && (from === undefined || cur !== from)) {
        if (++stable >= 3) return cur;
      } else {
        last = cur;
        stable = 0;
      }
    }
    return last;
  };
  const apps0 = '.row[data-key="app"] .track';
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="app"] .tile');
    const rowY = await page.evaluate(() => { const r = document.querySelector('.row[data-key="app"] .wrap').getBoundingClientRect(); return r.top + r.height / 2; });
    await page.mouse.move(900, rowY);
    await page.waitForTimeout(300);
    if (await x(apps0) !== 0) problems.push('Home scrolling: hovering a tile moved its row');
    await page.mouse.move(1880, rowY, { steps: 3 });
    await page.waitForTimeout(600);
    const glided = await x(apps0);
    if (glided < 200) problems.push('Home scrolling: resting at the screen\'s side did not glide the row (' + glided + ' px)');
    // Held still over a tile near the end while the row glides under it, a
    // click, with no move before it, opens the tile under the pointer.
    const still = [1760, rowY];
    await page.mouse.move(still[0], still[1]);
    await page.waitForTimeout(500);
    const under = await page.evaluate(([px, py]) => { let t = document.elementFromPoint(px, py); while (t && !/\btile\b/.test(t.className)) t = t.parentNode; return t && t.querySelector('.nm').textContent; }, still);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(150);
    const last = opened[opened.length - 1];
    if (!last || 'App ' + last.id.slice(3) !== under) problems.push('Home scrolling: a click opened ' + (last && last.id) + ', not the tile under the pointer, ' + under);
    await page.mouse.move(900, rowY);
    const stopped = await settle(apps0);
    await page.waitForTimeout(300);
    if (await x(apps0) !== stopped) problems.push('Home scrolling: the glide went on after the pointer left the end');
    await page.mouse.wheel(0, 100);
    const notched = await settle(apps0, stopped);
    if (Math.round(notched - stopped) !== 176) problems.push('Home scrolling: a wheel notch did not move the row one tile');
    // Wheel steps move tiles under a still pointer: a click then opens the
    // tile now under it, and moving down a row leaves this row where it is.
    await page.mouse.wheel(0, 300);
    const wheeled = await settle(apps0, notched);
    const underWheel = await page.evaluate(([px, py]) => { let t = document.elementFromPoint(px, py); while (t && !/\btile\b/.test(t.className)) t = t.parentNode; return t && t.querySelector('.nm').textContent; }, [900, rowY]);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(150);
    const afterWheel = opened[opened.length - 1];
    if (!afterWheel || 'App ' + afterWheel.id.slice(3) !== underWheel) problems.push('Home scrolling: after the wheel a click opened ' + (afterWheel && afterWheel.id) + ', not ' + underWheel);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(400);
    if (Math.abs(await x(apps0) - wheeled) > 1) problems.push('Home scrolling: moving down a row pulled the wheeled row back');
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(300);
    const before = await x(apps0);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(400);
    if (Math.abs(await x(apps0) - before) > 1) problems.push('Home scrolling: moving down a row pulled the scrolled row above back');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(500);
    if (Math.abs(await x(apps0) - before) > 200) problems.push('Home scrolling: the keys pulled a scrolled row back');
    if (!(await page.evaluate(() => { const f = document.querySelector('.row .tile.focus'), w = f.parentNode.parentNode.getBoundingClientRect(), r = f.getBoundingClientRect(); return r.right > w.left && r.left < w.right; })))
      problems.push('Home scrolling: the keys focused a tile out of view');
    // The switcher takes the wheel until a pointer click opens a card.
    await page.keyboard.press('Backspace');
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 461, bubbles: true })));
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 461, bubbles: true })));
    await page.waitForSelector('#switchRow .picked');
    await page.mouse.wheel(0, 120);
    await page.waitForSelector('#switchRow .picked[data-i="1"]');
    await page.click('#switchRow .sc[data-i="2"]');
    await page.waitForSelector('#switcher', { state: 'hidden' });
    if (opened[opened.length - 1].id !== 'app2') problems.push('Home scrolling: wrong switcher card opened');
    const rowsAt = await x(apps0);
    await page.mouse.move(1870, rowY, { steps: 3 });
    await page.waitForTimeout(500);
    if (await x(apps0) <= rowsAt) problems.push('Home scrolling: after the switcher closed, the rows no longer glide');

    // With no overflow the tiles stay still. The pointer stays over App 1
    // while the wheel moves focus to App 2.
    apps.length = 4;
    apps[0].icon = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>';
    await page.reload();
    const shortRow = page.locator(apps0 + ' .tile');
    await shortRow.nth(1).hover();
    const focused = index => shortRow.nth(index).evaluate(tile => tile.classList.contains('focus'));
    const notch = async delta => {
      await page.evaluate(d => document.querySelector('.row[data-key="app"] .tile[data-c="1"]')
        .dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: d })), delta);
    };
    await notch(1);
    if (!await focused(2) || await x(apps0)) problems.push('Home: a wheel notch on a short row should move only focus');
    await notch(1);
    await notch(1);
    if (!await focused(3)) problems.push('Home: wheel went past the end of a short row');
    await notch(-1);
    if (!await focused(2)) problems.push('Home: reversing the wheel did not step back');
    const clicked = page.waitForRequest(r => r.url().endsWith('/api/home/open'));
    await page.mouse.down();
    await page.mouse.up();
    if ((await clicked).postDataJSON().id !== 'app2') problems.push('Home: stationary wheel click missed the highlighted tile');
    await shortRow.nth(0).hover();
    if (!await focused(0)) problems.push('Home: moving the pointer after a wheel step did not restore hover');
    const icon = shortRow.first().locator('img');
    const box = await icon.count() && await icon.boundingBox();
    if (!box) problems.push('Home: missing app icon');
    else {
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 10, y, { steps: 3 });
      const open = page.waitForRequest(r => r.url().endsWith('/api/home/open'), { timeout: 1500 }).catch(() => null);
      await page.mouse.up();
      const request = await open;
      if (!request || request.postDataJSON().id !== 'app0') problems.push('Home: slight movement cancelled the app icon click');
    }
    layout.wheelDirection = 'vertical';
    await page.reload();
    await shortRow.nth(1).hover();
    const dimmed = await shortRow.nth(1).evaluate(tile => {
      tile.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 1 }));
      const track = tile.closest('.track');
      return Number(getComputedStyle(tile).opacity) * Number(getComputedStyle(track).opacity);
    });
    if (Math.abs(dimmed - 0.85) > 0.001) problems.push('Home: scrolling changed the brightness of inactive apps');
    if (!await page.locator('.row[data-key="dev"] .tile.focus').count()) problems.push('Home: wheel down missed Inputs');
    await notch(-1);
    if (!await page.locator('.row[data-key="app"] .tile.focus').count()) problems.push('Home: wheel up missed Apps');
    await notch(1);
    const inputClick = page.waitForRequest(r => r.url().endsWith('/api/home/open'));
    await page.evaluate(() => document.querySelector('.row[data-key="app"] .tile[data-c="0"]').click());
    if ((await inputClick).postDataJSON().id !== 'hdmi1:box') problems.push('Home: vertical wheel click missed the highlighted input');

    // Bottom alignment moves the rows even with just two short lists.
    layout.rowsBottom = true;
    await page.reload();
    await shortRow.first().waitFor();
    const appRow = page.locator('.row[data-key="app"]');
    await page.evaluate(() => document.fonts.ready);
    // The web font can change the row height after the initial layout.
    const bottomGap = row => row.evaluate(el => document.getElementById('rows').getBoundingClientRect().bottom
      - el.getBoundingClientRect().bottom - parseFloat(getComputedStyle(el).marginBottom));
    const initialY = (await appRow.boundingBox()).y;
    await page.evaluate(() => {
      window.__emptyLoads = 0;
      document.getElementById('pvVideo').load = () => { window.__emptyLoads++; };
    });
    await notch(1);
    await page.waitForFunction(y => document.querySelector('.row[data-key="app"]').getBoundingClientRect().top < y - 5, initialY);
    await notch(-1);
    await notch(1);
    await notch(-1);
    await page.waitForFunction(() => !document.getElementById('rows').hasAttribute('data-wheeling'));
    const gap = await bottomGap(appRow);
    if (Math.abs(gap) > 1)
      problems.push(`Home: reversing a wheel burst left Apps ${gap}px from its bottom alignment`);
    if (await appRow.locator('.tile.focus').count() !== 1)
      problems.push('Home: reversing a wheel burst did not return focus to Apps');
    if (await page.evaluate(() => window.__emptyLoads)) problems.push('Home: scrolling reloaded an empty preview');
    layout.smoothScroll = false;
    await page.reload();
    await shortRow.first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await notch(1);
    // The final row can stop flush with the clip edge if scrollHeight
    // excludes its trailing margin. Check the entire row is already visible.
    const inputs = await page.locator('.row[data-key="dev"]').boundingBox();
    const clip = await page.locator('#rows').boundingBox();
    if (inputs.y < clip.y || inputs.y + inputs.height > clip.y + clip.height + 1)
      problems.push('Home: with Smooth scrolling off Inputs should be fully visible immediately');
  } finally { await page.close(); }
}

async function visitMinimalWheel(browser, base, problems) {
  const page = await browser.newPage();
  try {
    const kit = fs.readFileSync(path.join(__dirname, '../server/assets/home-kit.js'), 'utf8');
    let wheelDirection;
    await page.route('**/api/home/**', route => route.fulfill({ json: { ok: true, wheelDirection,
      layout: { wheelDirection }, apps: [{ title: 'First' }, { title: 'Second' }], devices: [{ name: 'HDMI' }] } }));
    await page.addInitScript({ content: kit });
    for (const direction of ['horizontal', 'vertical']) {
      wheelDirection = direction;
      await page.goto(base + '/assets/home-minimal.html?' + direction);
      await page.waitForSelector('#items .on');
      const titles = await page.evaluate(() => [1, -1].map(deltaY => {
        document.dispatchEvent(new WheelEvent('wheel', { deltaY }));
        return document.querySelector('#items .on').textContent;
      }));
      if (titles.join() !== (direction === 'vertical' ? 'Second,First' : 'HDMI,First'))
        problems.push('Minimal wheel: ' + direction + ' selected ' + titles.join());
    }
  } finally { await page.close(); }
}

/*
 * A row's place frame by frame, read in a frame callback: a flick to the
 * screen's side gathers speed over several frames, the row brakes into its
 * end, and moving the pointer away lets it slow to a stop.
 */
async function visitHomeMotion(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home motion: ' + e.message));
  const apps = Array.from({ length: 30 }, (_, i) => ({ id: 'app' + i, title: 'App ' + i }));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true };
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/catalogue')) {
      return reply({ ok: true, layout, apps, devices: [], channels: [],
        sources: { channels: 0 }, order: { app: apps.map(a => a.id), dev: [], ch: [] } });
    }
    if (url.pathname.endsWith('/now')) return reply({ kind: null });
    return reply({ ok: true, build: 'one' });
  });
  const mark = () => page.evaluate(() => window.xs.length);
  const steps = from => page.evaluate(from => {
    const d = [];
    for (let i = from + 1; i < window.xs.length; i++) if (window.xs[i] !== window.xs[i - 1]) d.push(window.xs[i] - window.xs[i - 1]);
    return d;
  }, from);
  const show = d => d.map(v => v.toFixed(1)).join(', ');
  /*
   * The row's speed in px/s at the start of its movement from a mark, and at
   * its end, each over at least ms: a frame's own step is too uneven where
   * frames come at uneven times, and at 120 Hz is half the 60 Hz one.
   */
  const speeds = (from, ms) => page.evaluate(([from, ms]) => {
    const xs = window.xs, times = window.glideTimes;
    let first = -1, last = -1;
    for (let i = from + 1; i < xs.length; i++) if (xs[i] !== xs[i - 1]) { if (first < 0) first = i - 1; last = i; }
    if (first < 0) return { start: 0, end: 0 };
    let a = first + 1;
    while (a < last && times[a] - times[first] < ms) a++;
    let b = last - 1;
    while (b > first && times[last] - times[b] < ms) b--;
    const rate = (i, j) => times[j] > times[i] ? 1000 * (xs[j] - xs[i]) / (times[j] - times[i]) : 0;
    return { start: rate(first, a), end: rate(b, last) };
  }, [from, ms]);
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="app"] .tile');
    const rowY = await page.evaluate(() => { const r = document.querySelector('.row[data-key="app"] .wrap').getBoundingClientRect(); return r.top + r.height / 2; });
    await page.mouse.move(900, rowY);
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      window.xs = [];
      window.glideTimes = [];
      const track = document.querySelector('.row[data-key="app"] .track');
      requestAnimationFrame(function read(time) {
        window.glideTimes.push(time);
        const m = /translateX\((-?[\d.]+)px\)/.exec(track.style.transform || '');
        window.xs.push(m ? -parseFloat(m[1]) : 0);
        requestAnimationFrame(read);
      });
    });
    let at = await mark();
    await page.mouse.move(1880, rowY);
    await page.waitForTimeout(400);
    let d = await steps(at);
    if (d.length < 3) problems.push('Home motion: a flick to the screen\'s side did not glide the row');
    else {
      // At 60 Hz, 10 and 14 px in the first two frames: 720 px/s over them.
      const s = await speeds(at, 33);
      if (s.start > 720) problems.push('Home motion: a glide started at full speed (' + s.start.toFixed(0) + ' px/s over its first 33 ms)');
    }
    await page.waitForFunction(() => { const xs = window.xs, n = xs.length; return n > 12 && xs[n - 1] > 1000 && xs[n - 1] === xs[n - 12]; }, null, { timeout: 10000 });
    d = await steps(at);
    const end = await page.evaluate(() => { const w = document.querySelector('.row[data-key="app"] .wrap'); return w.querySelector('.track').scrollWidth - (w.clientWidth - 44); });
    const rest = await page.evaluate(() => window.xs[window.xs.length - 1]);
    if (Math.abs(rest - end) > 1) problems.push('Home motion: the glide stopped at ' + rest + ' px, not at the row\'s end, ' + end);
    // At 120 Hz even a 1400 px/s glide moves less than 12 px a frame.
    // Keep the 18 px at 60 Hz threshold and measure over at least 100 ms.
    const peak = await page.evaluate(from => {
      const xs = window.xs, times = window.glideTimes;
      let speed = 0, start = from;
      for (let i = from + 1; i < xs.length; i++) {
        const elapsed = times[i] - times[start];
        if (elapsed < 100) continue;
        speed = Math.max(speed, 1000 * (xs[i] - xs[start]) / elapsed);
        start = i;
      }
      return speed;
    }, at);
    if (peak < 1080) problems.push('Home motion: the glide never reached its speed (' + peak.toFixed(1) + ' px/s)');
    // At 60 Hz, at most 12 px a frame over the last three: 720 px/s over 50 ms.
    const intoEnd = (await speeds(at, 50)).end;
    if (intoEnd > 720) problems.push('Home motion: the row ran into its end (' + intoEnd.toFixed(0) + ' px/s over its last 50 ms)');
    await page.mouse.move(20, rowY);
    await page.waitForTimeout(700);
    at = await mark();
    await page.mouse.move(900, rowY);
    await page.waitForFunction(from => { const xs = window.xs, n = xs.length; return n > from + 10 && xs[n - 1] === xs[n - 6]; }, at, { timeout: 5000 });
    d = await steps(at);
    // At 60 Hz, at least six frames of it and 3 px in the last: 180 px/s over 50 ms.
    const easing = Math.abs((await speeds(at, 50)).end);
    if (d.length < 6 || easing > 180) problems.push('Home motion: the glide stopped dead when the pointer left the end (' + show(d) + ' px, ' + easing.toFixed(0) + ' px/s over its last 50 ms)');
  } finally { await page.close(); }
}

/*
 * A channel's programme moves on through the minute's refresh with its tile
 * left in place: the rows are not rebuilt for the progress bar.
 */
async function visitHomeGuide(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home guide: ' + e.message));
  const start = Date.parse('2026-10-20T20:00:00Z');
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: ['ch1'], hintSeen: true };
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/catalogue')) {
      return reply({ ok: true, layout, apps: [{ id: 'app0', title: 'App 0' }], devices: [],
        channels: [{ id: 'ch1', number: '1', name: 'One' }], sources: { channels: 1 },
        order: { app: ['app0'], dev: [], ch: ['ch1'] } });
    }
    if (url.pathname.endsWith('/guide')) {
      return reply({ ok: true, guide: { ch1: [{ title: 'News', start, end: start + 3600000 },
        { title: 'Film', start: start + 3600000, end: start + 7200000 }] } });
    }
    if (url.pathname.endsWith('/now')) return reply({ kind: null });
    return reply({ ok: true, build: 'one' });
  });
  try {
    await page.clock.install({ time: start + 600000 });
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.ch .bar i');
    const clearance = await page.locator('.ch .next').evaluate(next =>
      next.closest('.ch').getBoundingClientRect().bottom - next.getBoundingClientRect().bottom);
    if (clearance < 10) problems.push('Home guide: next programme too close to the bottom edge');
    const first = await page.evaluate(() => { window.bar = document.querySelector('.ch .bar i'); return window.bar.style.width; });
    if (first !== '16.7%') problems.push('Home guide: ten minutes into an hour showed as ' + first);
    await page.clock.fastForward(60000);
    await page.waitForFunction(w => document.querySelector('.ch .bar i').style.width !== w, first, { timeout: 5000 });
    if (!(await page.evaluate(() => document.querySelector('.ch .bar i') === window.bar)))
      problems.push('Home guide: the minute\'s refresh rebuilt the rows to move a programme\'s progress on');
  } finally { await page.close(); }
}

// A return comes as a relaunch and the page shown again, in either order: one
// catalogue and one /now, and a catalogue with the rev the view has leaves
// the rows as they are.
async function visitHomeReturnOnce(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home return: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  let covered = false;
  const asked = { catalogue: 0, now: 0 };
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/beat')) return reply({ ok: true, covered, build: 'one' });
    if (url.pathname.endsWith('/catalogue')) {
      asked.catalogue++;
      return reply({ ok: true, rev: 'r1', layoutVersion: '1', layout, apps: [{ id: 'app0', title: 'App 0' }], devices: [], channels: [],
        sources: { channels: 0 }, order: { app: ['app0'], dev: [], ch: [] } });
    }
    if (url.pathname.endsWith('/now')) { asked.now++; return reply({ kind: null }); }
    return reply({ ok: true, build: 'one' });
  });
  try {
    const homeResponse = endpoint => page.waitForResponse(response => new URL(response.url()).pathname === '/api/home/' + endpoint);
    const startNow = homeResponse('now');
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    await startNow;
    await page.evaluate(() => {
      window.__hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__hidden ? 'hidden' : 'visible' });
      window.__tile = document.querySelector('.tile');
    });
    for (const order of [['shown', 'relaunch'], ['relaunch', 'shown']]) {
      await page.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
      // The CX still names the previous app when the first beat reaches the server.
      covered = true;
      const before = Object.assign({}, asked);
      const replies = Promise.all([homeResponse('catalogue'), homeResponse('now')]);
      await page.evaluate(steps => {
        for (const step of steps) {
          if (step === 'relaunch') document.dispatchEvent(new Event('webOSRelaunch'));
          else { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); }
        }
      }, order);
      await page.waitForFunction(() => document.documentElement.classList.contains('resting'), null, { timeout: 1500 });
      covered = false;
      await replies;
      await page.waitForFunction(() => !document.documentElement.classList.contains('resting'), null, { timeout: 1500 });
      // Leave time for a duplicate request queued behind the first reply.
      await page.waitForTimeout(300);
      const what = order.join(' then ');
      if (asked.catalogue - before.catalogue !== 1) problems.push('Home return: ' + what + ' asked for the catalogue ' + (asked.catalogue - before.catalogue) + ' times');
      if (asked.now - before.now !== 1) problems.push('Home return: ' + what + ' asked what is on ' + (asked.now - before.now) + ' times');
      if (!(await page.evaluate(() => document.querySelector('.tile') === window.__tile))) problems.push('Home return: ' + what + ' rebuilt the rows for the same catalogue');
    }
  } finally { await page.close(); }
}

/*
 * Where Home is an app of its own (webOS 2 to 6), a view that was opened closes itself two minutes behind another
 * app. One loaded ahead stays, however long: the server loads it again as soon
 * as it closes, so Home was loaded every two minutes while a film was on.
 */
async function visitHomeLoadedAhead(browser, base, problems) {
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  for (const ahead of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const fail = m => problems.push('Home ' + (ahead ? 'loaded ahead: ' : 'opened, then left: ') + m);
    page.on('pageerror', e => fail(e.message));
    await page.clock.install();
    await page.addInitScript(() => { window.closes = 0; window.close = () => { window.closes++; }; });
    let beats = 0, catalogues = 0, programmes = 0;
    await page.route('**/api/home/**', route => {
      const path = new URL(route.request().url()).pathname;
      const reply = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      if (path.endsWith('/beat')) { beats++; return reply({ ok: true, covered: true, enabled: true, build: 'one' }); }
      if (path.endsWith('/catalogue')) {
        catalogues++;
        return reply({ ok: true, rev: 'r1', layoutVersion: '1', layout, apps: [{ id: 'app0', title: 'App 0' }], devices: [], channels: [],
          supported: { ok: true, webos: '4.4.3', standalone: true }, sources: { channels: 0 }, order: { app: ['app0'], dev: [], ch: [] } });
      }
      if (path.endsWith('/now')) { programmes++; return reply({ kind: null }); }
      return reply({ ok: true, build: 'one' });
    });
    // The next heartbeat, asked for by the page's own timer once the clock moves on.
    const wait = async ms => {
      const next = beats + 1;
      await page.clock.fastForward(ms);
      for (let i = 0; i < 100 && beats < next; i++) await page.waitForTimeout(20);
      if (beats < next) fail('the heartbeat stopped');
      await page.waitForTimeout(100);
    };
    const closes = () => page.evaluate(() => window.closes);
    try {
      await page.goto(base + '/assets/home.html' + (ahead ? '?preload=1' : ''));
      await page.waitForSelector('.tile');
      await wait(6000);
      await wait(130000);
      if (!ahead) {
        if (!await closes()) fail('it did not close after two minutes');
        continue;
      }
      await wait(600000);
      if (catalogues !== 1 || programmes !== 1) fail('the preload kept refreshing in the background');
      if (await closes()) fail('it closed itself');
      // Read in the same turn as the relaunch, before any reply could redraw it.
      const clock = await page.evaluate(() => {
        const read = () => document.getElementById('hm').textContent, before = read();
        document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: {} }));
        return { before, after: read() };
      });
      if (clock.before === clock.after) fail('it opened on an old time');
      await wait(6000);
      await wait(130000);
      if (!await closes()) fail('once opened, it did not close after two minutes');
    } finally { await page.close(); }
  }
}

// Glasshouse Home's fading and its Inputs row without the inputs that have
// nothing plugged in, each where the layout asks for it.
async function visitHomeFadeAndInputs(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home fade: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true, colours: null, fade: false, hideUnused: true };
  let version = 1;
  let sleeps = 0;
  let screenOff = false;
  let openFails = false;
  let holdCatalogue = null;
  const opened = [];
  const catalogue = () => ({ ok: true, layout, layoutVersion: String(version),
    apps: [{ id: 'netflix', title: 'Netflix', icon: null }, { id: 'com.webos.app.voice', title: 'Search', icon: null, overlay: true }],
    devices: [{ id: 'hdmi1', name: 'Xbox', input: 'hdmi1', port: 1, via: null, address: null },
      { id: 'hdmi2', name: 'HDMI 2', input: 'hdmi2', port: 2, via: null, address: null, unused: true }],
    channels: [], sources: { channels: 0 },
    order: { app: ['netflix', 'com.webos.app.voice', 'lg-home'], dev: ['hdmi1', 'hdmi2'], ch: [] } });
  await page.route('**/api/home/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/catalogue' && holdCatalogue) await holdCatalogue;
    if (pathname === '/api/home/open') {
      opened.push({ id: JSON.parse(route.request().postData() || '{}').id, at: Date.now() });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(openFails ? { ok: false, error: 'no' } : { ok: true }) });
    }
    const body = pathname === '/api/home/catalogue' ? catalogue()
      : pathname === '/api/home/now' ? { kind: 'none' }
      : { ok: true, build: 'one', layoutVersion: String(version), sleeps, screenOff };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  const faded = () => page.evaluate(() => / ?faded/.test(document.documentElement.className));
  const devTiles = () => page.locator('.tile.dev').count();
  async function returned() {
    const reply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await reply;
    await page.waitForTimeout(150);
  }
  async function visible(hidden) {
    await page.evaluate(h => {
      Object.defineProperty(document, 'hidden', { value: h, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await page.waitForTimeout(150);
  }
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile.dev');
    if (await devTiles() !== 1) problems.push('Home inputs: an input with nothing plugged in showed with hideUnused on');
    layout.hideUnused = false;
    version++;
    await returned();
    if (await devTiles() !== 2) problems.push('Home inputs: an input with nothing plugged in was left out with hideUnused off');
    // Hidden one by one, an input with something plugged in is left out too.
    layout.hidden.dev = ['hdmi1'];
    version++;
    await returned();
    if (await devTiles() !== 1 || await page.locator('.tile.dev.unused').count() !== 1) problems.push('Home inputs: a hidden input showed, or the unplugged one went with it');
    layout.hidden.dev = [];
    version++;
    await returned();
    if (await faded()) problems.push('Home fade: the view was dark without fading chosen');

    layout.fade = true;
    layout.surfaceTone = 'black';
    version++;
    await returned();
    // Netflix, the first tile: dark at once, opened only once the fade is over.
    await page.keyboard.press('Enter');
    const pressedAt = Date.now();
    await waitUntil(page, faded);
    if (!await faded()) problems.push('Home fade: opening a tile did not fade out');
    if (opened.length) problems.push('Home fade: the tile opened before the fade was over');
    await waitUntil(page, () => opened.length > 0);
    if (opened.length !== 1 || opened[0].id !== 'netflix') problems.push('Home fade: the tile did not open after the fade');
    else if (opened[0].at - pressedAt < 300) problems.push('Home fade: the tile opened ' + (opened[0].at - pressedAt) + ' ms after OK, before the fade');
    // Off screen and back: dark, then in.
    await visible(true);
    if (!await faded()) problems.push('Home fade: off screen, the view was not left dark');
    await visible(false);
    await waitUntil(page, async () => !await faded());
    if (await faded()) problems.push('Home fade: back on screen, the view did not fade in');
    if (!await page.evaluate(() => document.documentElement.classList.contains('tone-black'))) problems.push('Home fade: fading took the colour chosen with it');

    // Search opens over Home: no fade, and opened at once.
    await page.keyboard.press('ArrowRight');
    opened.length = 0;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    if (await faded()) problems.push('Home fade: an overlay of LG\'s faded the view out');
    // Not faded is what "at once" means; the open itself is given time, as
    // 120 ms was too short with the other groups sharing CI's cores (#1161).
    for (let waited = 120; !opened.length && waited < 1500; waited += 50) await page.waitForTimeout(50);
    if (!opened.length || opened[0].id !== 'com.webos.app.voice') problems.push('Home fade: an overlay was not opened');

    // A failed open brings the view back.
    await page.keyboard.press('ArrowLeft');
    openFails = true;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    if (await faded()) problems.push('Home fade: a failed open left the view dark');
    openFails = false;

    // Back on screen: dark while the rows and what was last on are refreshed, then in.
    await visible(true);
    await waitUntil(page, faded, 2000);
    let releaseRows;
    holdCatalogue = new Promise(r => { releaseRows = r; });
    await visible(false);
    await page.waitForTimeout(250);
    if (!await faded()) problems.push('Home fade: coming back faded in before the rows were refreshed');
    releaseRows();
    holdCatalogue = null;
    await page.waitForTimeout(150);
    const cls = await page.evaluate(() => document.documentElement.className);
    if (/faded/.test(cls)) problems.push('Home fade: the refreshed rows did not fade in');
    else if (!/\bin\b/.test(cls)) problems.push('Home fade: coming back did not use the fade in (' + cls + ')');
    // A refresh that does not come: in all the same, before long.
    await visible(true);
    await waitUntil(page, faded, 2000);
    holdCatalogue = new Promise(r => { releaseRows = r; });
    await visible(false);
    await page.waitForTimeout(1000);
    if (await faded()) problems.push('Home fade: a slow refresh kept the view dark');
    releaseRows();
    holdCatalogue = null;
    await page.waitForTimeout(200);

    // Screen off (TV into standby): stays as it was, and waking shows it without a fade.
    sleeps++;
    screenOff = true;
    await visible(true);
    await page.waitForTimeout(1200);
    if (await faded()) problems.push('Home fade: screen going off darkened the view');
    screenOff = false;
    await visible(false);
    if (await faded()) problems.push('Home fade: waking from standby left the view dark');

    // Arranging: the input with nothing plugged in shows, greyed out, and is not hidden on its own.
    layout.hideUnused = true;
    version++;
    await returned();
    await page.waitForTimeout(400);
    await page.keyboard.down('Enter');
    await page.waitForTimeout(900);
    await page.keyboard.up('Enter');
    await page.waitForTimeout(150);
    if (await page.locator('.tile.dev.unused').count() !== 1) problems.push('Home inputs: arranging did not show the input with nothing plugged in');
    // Picked up, then Back: an input is hidden one by one, beside the switch.
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(100);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461, bubbles: true }));
    });
    await page.waitForTimeout(150);
    if (await page.locator('.tile.dev.hidden').count() !== 1) problems.push('Home inputs: Back did not hide an input while arranging');

    // From cold with fading chosen: dark before the catalogue, in once it comes.
    let release;
    holdCatalogue = new Promise(r => { release = r; });
    await page.reload();
    await page.waitForTimeout(150);
    if (!await faded()) problems.push('Home fade: from cold with fading on, the view did not start dark');
    release();
    holdCatalogue = null;
    await page.waitForSelector('.tile');
    await page.waitForTimeout(600);
    if (await faded()) problems.push('Home fade: from cold, the view did not fade in after the catalogue');
  } finally { await page.close(); }
}

// The Home tab's Inputs row: a switch for inputs with nothing plugged in,
// beside show or hide for each input.
async function visitHomeInputsEditor(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home inputs editor: ' + e.message));
  const layout = { rows: ['dev', 'app', 'ch'], order: { app: [], dev: [], ch: [] }, sort: { app: 'custom', dev: 'custom', ch: 'custom' },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true, hideUnused: false };
  const saves = [];
  await page.route('**/api/inputs', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, writable: true }) }));
  await page.route('**/api/home**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body;
    if (pathname === '/api/home') body = { ok: true, supported: { ok: true }, installed: true, enabled: true, active: true, writable: true, layout, history: true };
    else if (pathname.endsWith('/catalogue')) body = { ok: true, apps: [], channels: [], layout,
      devices: [{ id: 'hdmi1', name: 'Xbox', input: 'hdmi1', port: 1 }, { id: 'hdmi2', name: 'HDMI 2', input: 'hdmi2', port: 2, unused: true }],
      order: { app: ['lg-home'], dev: ['hdmi1', 'hdmi2'], ch: [] } };
    else if (pathname.endsWith('/layout')) {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (typeof patch.hideUnused === 'boolean') layout.hideUnused = patch.hideUnused;
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    } else body = { ok: true };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=home');
    await page.locator('.home-row[data-kind="dev"]').waitFor();
    if (await page.locator('details.home-row[data-kind="dev"]').count()) {
      problems.push('Home inputs editor: per-input list remained expandable on the Home tab');
    }
    await page.goto(base + '/?tab=inputs');
    const list = page.locator('#inputs-list');
    await list.locator('.home-tile').first().waitFor();
    if (await list.locator('button#home-hide-unused.pill').count() !== 1) problems.push('Home inputs editor: the Inputs tab has no On and Off switch for inputs with nothing connected');
    const toggles = await list.locator('.home-tile').getByText(/^(Shown|Hidden)$/).count();
    if (toggles !== 2) problems.push('Home inputs editor: inputs did not each offer show or hide beside the switch (' + toggles + ')');
    await list.locator('#home-hide-unused').click();
    const until = Date.now() + 5000;
    while (Date.now() < until && !/Left out/.test(await list.textContent())) await page.waitForTimeout(100);
    if (!saves.some(p => p.hideUnused === true)) problems.push('Home inputs editor: the switch did not save hideUnused');
    const out = await list.locator('.home-tile').filter({ hasText: 'HDMI 2' }).getByText('Left out').count();
    if (out !== 1) problems.push('Home inputs editor: the input with nothing connected was not marked Left out');
  } finally { await page.close(); }
}

async function visitHomeColours(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home colours: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true, colours: null };
  let version = 1;
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    const body = pathname === '/api/home/catalogue'
      ? { ok: true, layout, layoutVersion: String(version), apps: [{ id: 'netflix', title: 'Netflix' }], devices: [], channels: [],
          sources: { channels: 0 }, order: { app: ['netflix', 'lg-home'], dev: [], ch: [] } }
      : { ok: true, build: 'one', layoutVersion: String(version) };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(v => parseInt(v, 16)).join(', ') + ')';
  const rgba = (hex, a) => 'rgba(' + hex.slice(1).match(/../g).map(v => parseInt(v, 16)).join(', ') + ', ' + a + ')';
  const shadeRgb = (hex, f, a) => 'rgba(' + hex.slice(1).match(/../g).map(v => Math.round(parseInt(v, 16) * f)).join(', ') + ', ' + a + ')';
  async function check(text, accent, focusBg, idleBg) {
    const actual = await page.evaluate(() => {
      const tiles = document.querySelectorAll('.row .tile');
      return {
        text: getComputedStyle(document.getElementById('clock')).color,
        focus: getComputedStyle(document.querySelector('.tile.focus')).outlineColor,
        focusBg: getComputedStyle(document.querySelector('.tile.focus')).backgroundColor,
        idleBg: tiles[1] ? getComputedStyle(tiles[1]).backgroundColor : null
      };
    });
    if (actual.text !== rgb(text)) problems.push('Home colours: text ' + text + ' rendered as ' + actual.text);
    if (actual.focus !== rgb(accent)) problems.push('Home colours: accent ' + accent + ' rendered as ' + actual.focus);
    if (focusBg && actual.focusBg !== focusBg) problems.push('Home colours: tile focus bg expected ' + focusBg + ', got ' + actual.focusBg);
    if (idleBg && actual.idleBg !== idleBg) problems.push('Home colours: tile idle bg expected ' + idleBg + ', got ' + actual.idleBg);
  }
  try {
    await page.clock.install();
    // Chosen colours can coincide with any original colour in the stylesheet.
    for (const accent of ['#ece7df', '#a39d93', '#6b665e', '#e9ad55', '#231d12', '#30de61']) {
      layout.colours = { text: '#d4e6f4', accent };
      await page.goto(base + '/assets/home.html');
      await page.waitForSelector('.tile.focus');
      await check('#d4e6f4', accent);
    }
    // Changes made elsewhere, including reset, arrive through the heartbeat.
    for (const colours of [{ text: '#f4dcdc', accent: '#30de61' }, null]) {
      layout.colours = colours;
      version++;
      await page.clock.fastForward(5000);
      const text = colours ? colours.text : '#ece7df';
      await page.waitForFunction(expected => getComputedStyle(document.getElementById('clock')).color === expected, rgb(text));
      await check(text, colours ? colours.accent : text);
    }
    // Custom tile highlight fill applies in standard view, Alternative View, and resets to the view default.
    layout.tileHighlight = '#1c4f82';
    version++;
    await page.clock.fastForward(5000);
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.tile.focus')).backgroundColor === expected, rgba('#1c4f82', 0.86));
    await check('#ece7df', '#ece7df', rgba('#1c4f82', 0.86));
    layout.view = 'alternative';
    layout.colours = { text: '#d4e6f4', accent: '#5fc4ee' };
    version++;
    await page.clock.fastForward(5000);
    await page.waitForSelector('#stage.alternative .tile:not(.focus)');
    await check('#d4e6f4', '#5fc4ee', rgba('#1c4f82', 0.86), shadeRgb('#1c4f82', 0.6, 0.45));
    layout.tileHighlight = null;
    version++;
    await page.clock.fastForward(5000);
    await page.waitForFunction(expected => getComputedStyle(document.querySelector('.tile.focus')).backgroundColor === expected, rgb('#f5f7fa'));
    await check('#d4e6f4', '#5fc4ee', rgb('#f5f7fa'));
    const restored = await page.evaluate(() => ({
      ring: getComputedStyle(document.querySelector('.tile.focus')).boxShadow,
      label: getComputedStyle(document.querySelector('.tile.focus .nm')).color,
      idle: getComputedStyle(document.querySelector('.row .tile:not(.focus)')).backgroundImage
    }));
    if (!restored.ring.includes(rgb('#5fc4ee'))) problems.push('Home colours: Alternative View lost the accent ring');
    if (restored.label !== rgb('#111921') || !restored.idle.includes('54, 56, 60')) problems.push('Home colours: Alternative View did not restore dark labels and idle shading');
    layout.surfaceTone = 'blue-grey';
    version++;
    await page.clock.fastForward(5000);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.row .tile:not(.focus)')).backgroundImage.includes('52, 65, 80'));
    await check('#d4e6f4', '#5fc4ee', rgb('#f5f7fa'));
    // Black: no fill in focus, and the ring in the accent.
    layout.surfaceTone = 'black';
    version++;
    await page.clock.fastForward(5000);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.tile.focus')).backgroundColor === 'rgb(0, 0, 0)');
    await page.waitForFunction(() => /^rgba?\(0, 0, 0(, 1)?\)$/.test(getComputedStyle(document.querySelector('.row .tile:not(.focus)')).backgroundColor));
    await check('#d4e6f4', '#5fc4ee', 'rgb(0, 0, 0)');
    if (!await page.evaluate(c => getComputedStyle(document.querySelector('.tile.focus')).boxShadow.includes(c), rgb('#5fc4ee'))) problems.push('Home colours: black lost the accent ring');
  } finally { await page.close(); }
}

async function visitHomeArrangement(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home arranging: ' + e.message));
  const layout = {
    rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, folder: [], channels: [], hintSeen: true, searchHintSeen: true
  };
  const defaultOrder = ['netflix', 'youtube', 'lg-home'];
  const saves = [];
  let catalogueReads = 0, staleReply = null, build = 'first';
  await page.route('**/api/home/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body = { ok: true, build };
    if (pathname === '/api/home/catalogue') {
      body = {
        ok: true, apps: [{ id: 'netflix', title: 'Netflix' }, { id: 'youtube', title: 'YouTube' }],
        devices: [], channels: [], sources: { channels: 0 }, layout,
        order: { app: layout.order.app.length ? layout.order.app : defaultOrder, dev: [], ch: [] }
      };
      // Keep the response as sent, even if a later save changes the fixture.
      const reply = { contentType: 'application/json', body: JSON.stringify(body) };
      if (++catalogueReads === 2) { staleReply = () => route.fulfill(reply); return; }
      return route.fulfill(reply);
    }
    if (pathname === '/api/home/layout') {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (patch.reset) {
        layout.rows = ['app', 'dev', 'ch'];
        layout.order = { app: [], dev: [], ch: [] };
        layout.hidden = { app: [], dev: [], ch: [] };
        layout.folder = [];
      } else {
        if (patch.order) Object.assign(layout.order, patch.order);
        if (patch.rows) layout.rows = patch.rows;
        if (patch.hidden) layout.hidden = patch.hidden;
        if (patch.folder) layout.folder = patch.folder;
      }
      body = { ok: true, layout };
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  async function arrange() {
    await page.keyboard.down('Enter');
    await page.clock.fastForward(900);
    await page.keyboard.up('Enter');
  }
  async function back() {
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461, bubbles: true }));
    });
  }
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    const pending = page.waitForRequest(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await page.clock.fastForward(5 * 60000);
    await pending;
    await arrange();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    const received = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await staleReply();
    await received;
    await page.waitForTimeout(50);
    await page.keyboard.press('Enter');
    let saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await back();
    await saved;
    if (JSON.stringify(saves[0].order.app) !== JSON.stringify(['youtube', 'netflix', 'lg-home'])) {
      problems.push('Home arranging: a late catalogue reply lost the moved tile order');
    }
    await page.waitForTimeout(50);
    await arrange();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    const resetCatalogue = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/catalogue');
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 405, bubbles: true })));
    await saved;
    await resetCatalogue;
    await page.waitForTimeout(50);
    // Up from the top row reaches the bottom bar without losing the focused app, and Down returns.
    await page.keyboard.press('ArrowUp');
    if (!await page.locator('#btnHide.focus').count()) {
      problems.push('Home arranging: Up from top row did not focus the bottom bar');
    }
    await page.keyboard.press('ArrowDown');
    if (await page.locator('#banner .btn.focus').count()) {
      problems.push('Home arranging: Down did not return from the top-row bar jump');
    }
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    if (!await page.locator('#btnFolder.focus').count()) {
      problems.push('Home arranging: Right did not focus More apps');
    }
    await page.keyboard.press('Enter');
    if (!await page.locator('#bannerState', { hasText: '(in More apps)' }).count()) {
      problems.push('Home arranging: More apps from the top row did not folder the app');
    }
    // Green toggles More apps even while a tile is picked up, dropping the held state.
    await page.keyboard.press('ArrowRight');
    // The bar names the keys that work at that moment: its buttons only once the tile is put down.
    const bar = () => page.evaluate(() => [document.getElementById('bannerKeys').textContent, Array.from(document.querySelectorAll('#banner .btn')).filter(b => b.offsetWidth).map(b => b.textContent).join(' ')].join(' | '));
    if (await bar() !== 'OKPick up | Hide More apps Reset Done') problems.push('Home arranging: the bar with a tile in focus: ' + await bar());
    await page.keyboard.press('Enter');
    if (await bar() !== 'MoveMove the rowOKPut downBackHide | ') problems.push('Home arranging: the bar with a tile picked up: ' + await bar());
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 404, bubbles: true })));
    if (await page.locator('.tile.held').count() || !await page.locator('#bannerState', { hasText: 'YouTube (in More apps)' }).count()) {
      problems.push('Home arranging: Green key did not folder the held app cleanly');
    }
    // An update noticed while arranging must still reload after arranging ends.
    build = 'second';
    const beat = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/beat');
    await page.clock.fastForward(5000);
    await beat;
    let navigations = 0;
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await back();
    await saved;
    if (Object.keys(saves[saves.length - 1].order).length) {
      problems.push('Home arranging: finishing after Reset pinned the Apps order again');
    }
    // Waited for, not timed: on a slow runner the reload comes later than 100 ms.
    const reloaded = navigations ? Promise.resolve(true)
      : page.waitForEvent('framenavigated', { predicate: f => f === page.mainFrame(), timeout: 15000 }).then(() => true, () => false);
    await page.clock.fastForward(5000);
    if (!await reloaded) problems.push('Home arranging: an update seen while arranging was never reloaded');
  } finally { await page.close(); }
}



// Each row's Order, on Glasshouse Home's own view, the Home tab and the TV app's Home section.
/*
 * The Home tab's Recent apps: every app listed with its switch, and hiding one
 * saves the list with it while its tile stays on the Apps row.
 */
async function visitHomeRecentsHidden(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', e => problems.push('Home Recents: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    sort: { app: 'custom', dev: 'custom', ch: 'custom' }, hidden: { app: [], dev: [], ch: [] }, folder: [], channels: [],
    hintSeen: true, searchHintSeen: true, excludedRecents: [] };
  const saves = [];
  await page.route('**/api/home**', route => {
    const url = new URL(route.request().url());
    const catalogue = { ok: true, apps: [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }], devices: [], channels: [],
      sources: { channels: 0 }, order: { app: ['one', 'two', 'lg-home'], dev: [], ch: [] }, layout };
    let body = { ok: true };
    if (url.pathname === '/api/home') body = Object.assign({ ok: true, available: true, supported: { ok: true }, enabled: true, active: true,
      writable: true, layout, history: true }, url.searchParams.get('with') ? { catalogue, channels: [] } : {});
    else if (url.pathname === '/api/home/catalogue') body = catalogue;
    else if (url.pathname === '/api/home/layout') {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (patch.excludedRecents) layout.excludedRecents = patch.excludedRecents;
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=home');
    await page.waitForFunction(() => document.querySelectorAll('#home-recents details .prot-row').length === 2);
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    await page.evaluate(() => { document.querySelector('#home-recents details').open = true; });
    await page.locator('#home-recents details .prot-row').first().locator('button').click();
    await page.waitForFunction(() => /1/.test((document.querySelector('#home-recents .home-row-move') || {}).textContent || ''));
    if (JSON.stringify(saves) !== JSON.stringify([{ excludedRecents: ['one'] }])) problems.push('Home Recents: hiding One saved ' + JSON.stringify(saves));
    if (layout.hidden.app.length) problems.push('Home Recents: hiding from Recents hid the tile too');
  } catch (e) {
    problems.push('Home Recents: ' + e.message);
  } finally { await page.close(); }
}

async function visitHomeSwitcherSettings(browser, base, problems) {
  const page = await browser.newPage();
  const fail = what => problems.push('Home switcher settings: ' + what);
  page.on('pageerror', e => fail(e.message));
  const layout = { rows: ['app'], order: { app: [] }, sort: { app: 'custom' }, hidden: { app: [] }, channels: [],
    hintSeen: true, searchHintSeen: true, backAction: 'switcher', backAsk: false, switcherInputs: true, switcherChannel: false };
  await page.route('**/api/home**', route => {
    const url = new URL(route.request().url());
    const catalogue = { ok: true, apps: [], devices: [], channels: [], layout, order: { app: ['lg-home'] } };
    let body = { ok: true };
    if (url.pathname === '/api/home') body = { ok: true, available: true, supported: { ok: true }, installed: true,
      enabled: true, active: true, writable: true, layout, history: true, catalogue };
    else if (url.pathname === '/api/home/catalogue') body = catalogue;
    else if (url.pathname === '/api/home/layout') {
      Object.assign(layout, route.request().postDataJSON());
      body = { ok: true, layout };
    }
    return route.fulfill({ json: body });
  });
  try {
    await page.goto(base + '/?tab=home');
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    const group = page.locator('#home-g-switcher');
    const action = group.locator('#home-back-action');
    const enabledAction = group.locator('#home-back-action:enabled');
    const askRow = group.locator('#home-back-ask-row');
    await enabledAction.waitFor();
    if (await askRow.isVisible()) fail('Ask first is shown for switcher');
    const save = async (change, expected) => {
      const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
      await change();
      const patch = (await saved).request().postDataJSON();
      if (JSON.stringify(patch) !== JSON.stringify(expected)) fail('saved ' + JSON.stringify(patch) + ' for ' + JSON.stringify(expected));
      await enabledAction.waitFor();
    };
    await save(() => action.selectOption('last'), { backAction: 'last' });
    await askRow.waitFor();
    await save(() => askRow.locator('button').click(), { backAsk: true });
    await save(() => group.locator('#home-switcher-inputs').click(), { switcherInputs: false });
    await save(() => group.locator('#home-switcher-channel').click(), { switcherChannel: true });
    for (const value of ['none', 'switcher']) {
      await save(() => action.selectOption(value), { backAction: value });
      if (await askRow.isVisible()) fail('Ask first is shown for ' + value);
    }
  } catch (e) {
    fail(e.message);
  } finally { await page.close(); }
}

// #1212: with the pointer switched off, the cursor is hidden, moving it
// focuses nothing, and a click opens the tile in focus, once.
async function visitHomePointerOff(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home pointer off: ' + e.message));
  const layout = { rows: ['app'], order: { app: [] }, hidden: { app: [] }, channels: [], hintSeen: true, searchHintSeen: true,
    showPointer: false };
  const apps = [0, 1, 2, 3].map(i => ({ id: 'app' + i, title: 'App ' + i }));
  const opened = [];
  await page.addInitScript(() => {
    window.EventSource = function () {
      window.__wheelStream = this;
      this.readyState = 1;
      this.close = () => { this.readyState = 2; };
    };
    window.__cursor = [];
    window.PalmSystem = { setCursor: function (c) { window.__cursor.push(c); }, launchParams: '{}' };
  });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1, apps, channels: [], devices: [],
      order: { app: apps.map(a => a.id) } });
    if (url.pathname.endsWith('/open')) { opened.push(route.request().postDataJSON().id); return reply({ ok: true }); }
    if (url.pathname.endsWith('/now')) return reply({});
    return reply({ ok: true, build: 'pointer', layoutVersion: 1 });
  });
  const focused = () => page.evaluate(() => { const t = document.querySelector('#rows .tile.focus'); return t ? +t.getAttribute('data-c') : -1; });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#rows .tile.focus');
    const cursor = await page.evaluate(() => window.__cursor.slice());
    if (cursor[cursor.length - 1] !== 'blank') problems.push('Home pointer off: the cursor was not hidden (' + cursor.join(', ') + ')');
    await page.evaluate(() => {
      window.__wheelStream.onmessage({ data: '1' });
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
    });
    if (await focused() !== 1) problems.push('Home pointer off: expected one step for a relayed and native notch');
    await page.evaluate(() => window.__wheelStream.onmessage({ data: '-1' }));
    const last = await page.locator('#rows .tile[data-c="3"]').boundingBox();
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
    await page.waitForTimeout(300);
    if (await focused() !== 0) problems.push('Home pointer off: moving the pointer moved the focus to tile ' + await focused());
    await page.mouse.click(last.x + last.width / 2, last.y + last.height / 2);
    await page.waitForTimeout(500);
    if (opened.join() !== 'app0') problems.push('Home pointer off: a click opened ' + (opened.join() || 'nothing') + ', not the tile in focus (app0)');
    // One of Glasshouse's bars opens over it: the pointer is the bar's until it closes.
    const over = await page.evaluate(() => {
      const seen = window.__cursor, says = on => document.dispatchEvent(new CustomEvent('cursorStateChange', { detail: { visibility: on } }));
      document.hasFocus = () => false;
      window.dispatchEvent(new Event('blur'));
      says(false); says(true);
      const covered = seen[seen.length - 1];
      document.hasFocus = () => true;
      window.dispatchEvent(new Event('focus'));
      return covered + ' ' + seen[seen.length - 1];
    });
    if (over !== 'default blank') problems.push('Home pointer off: under a bar and back the cursor was ' + over);
  } finally {
    await page.close();
  }
}

// The wheel changes channel in the full-screen player, with the pointer on:
// the steps come over the server's stream, open only while the player is.
async function visitPlayerWheel(browser, base, problems) {
  const page = await browser.newPage();
  const fail = m => problems.push('the wheel in the player: ' + m);
  page.on('pageerror', e => fail(e.message));
  const channels = ['One', 'Two', 'Three'].map((n, i) => ({ id: 'p1:x' + i, pl: 'p1', key: 'x' + i, sid: 's1', number: String(i + 1), name: 'Harbour ' + n, group: 'News' }));
  const opened = [];
  await page.addInitScript(() => {
    window.EventSource = function () {
      window.__wheelStream = this;
      this.readyState = 1;
      this.close = () => { this.readyState = 2; };
    };
    window.PalmSystem = { setCursor: function () {}, launchParams: '{}' };
  });
  await page.route('**/api/iptv/**', r => r.fulfill({ json: new URL(r.request().url()).pathname.endsWith('/lineup')
    ? { ok: true, revision: 1, channels, favourites: channels.map(c => c.id), lists: [], sections: [{ id: 's1', kind: 'pick', name: 'News', count: 3, state: 'ready' }] }
    : { ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] } }));
  await page.route('**/api/home/**', r => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/open')) { opened.push(r.request().postDataJSON().id); return r.fulfill({ json: { ok: true } }); }
    if (!path.endsWith('/catalogue')) return r.fulfill({ json: { ok: true, build: 'wheel', layoutVersion: 1, kind: null } });
    return r.fulfill({ json: { ok: true, layoutVersion: 1,
      layout: { rows: ['iptv'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] }, channels: [], hintSeen: true, searchHintSeen: true, showPointer: true },
      apps: [], devices: [], channels: [], iptv: channels, iptvStatus: { count: 3, lineup: 3, lineupRevision: 1 }, sources: { iptv: true }, order: { iptv: channels.map(c => c.id) } } });
  });
  const streamOpen = () => page.evaluate(() => !!window.__wheelStream && window.__wheelStream.readyState === 1);
  try {
    await page.goto(base + '/assets/home.html');
    await page.locator('.tile', { hasText: 'Harbour One' }).waitFor();
    if (await streamOpen()) fail('the stream is open on Home with the pointer on');
    await page.locator('.tile', { hasText: 'Harbour One' }).click();
    await page.waitForFunction(() => /full/.test(document.getElementById('preview').className));
    if (!await streamOpen()) fail('the stream did not open with the player');
    await page.evaluate(() => {
      window.__wheelStream.onmessage({ data: '-1' });
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
    });
    if (!await waitUntil(page, () => opened.length > 1)) fail('a notch up did not change channel');
    else if (opened.join() !== 'p1:x0,p1:x1') fail('one notch, relayed and native, opened ' + opened.join());
    await page.evaluate(() => {
      document.dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { keyCode: 461 }));
      document.dispatchEvent(Object.assign(new Event('keyup', { bubbles: true }), { keyCode: 461 }));
      document.dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { keyCode: 461 }));
    });
    await page.waitForFunction(() => !/full/.test(document.getElementById('preview').className));
    if (await streamOpen()) fail('the stream stayed open after the player closed');
  } catch (e) { fail(e.message); } finally { await page.close(); }
}

// #1213: Up and Down go to the tile above or below on screen, not to the
// tile last focused in that row: app tiles over wider input tiles.
async function visitHomeUpDown(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home up and down: ' + e.message));
  const layout = { rows: ['app', 'dev'], order: { app: [], dev: [] }, hidden: { app: [], dev: [] }, channels: [],
    hintSeen: true, searchHintSeen: true };
  const apps = [];
  for (let i = 0; i < 8; i++) apps.push({ id: 'app' + i, title: 'App ' + i });
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1, apps, channels: [],
      devices: [1, 2, 3, 4].map(p => ({ id: 'hdmi' + p, name: 'HDMI ' + p, input: 'hdmi' + p, port: p })),
      order: { app: apps.map(a => a.id), dev: ['hdmi1', 'hdmi2', 'hdmi3', 'hdmi4'] } });
    if (url.pathname.endsWith('/now')) return reply({});
    return reply({ ok: true, build: 'updown', layoutVersion: 1 });
  });
  const focused = () => page.evaluate(() => {
    const t = document.querySelector('#rows .tile.focus');
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { row: t.closest('.row').getAttribute('data-key'), c: +t.getAttribute('data-c'), left: r.left, right: r.right };
  });
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0;
  const press = async key => { await page.keyboard.press(key); await page.waitForTimeout(700); };
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#rows .tile.focus');
    const aligned = await page.evaluate(() => {
      const inputs = document.querySelectorAll('#rows .tile.dev');
      const left = el => el.getBoundingClientRect().left;
      const stage = document.querySelector('#stage').getBoundingClientRect();
      return inputs.length === 4 && inputs[3].getBoundingClientRect().right <= stage.right - (left(inputs[0]) - stage.left) + 1 &&
        Array.from(inputs).every(tile => left(tile.querySelector('.nm')) === left(tile.querySelector('.path')) &&
          left(tile.querySelector('.nm')) === left(tile.querySelector('.st')));
    });
    if (!aligned) problems.push('Home inputs: four aligned HDMI tiles should fit inside the row margins');
    // Remembered in the input row: its first tile.
    await press('ArrowDown');
    await press('ArrowUp');
    for (let i = 0; i < 5; i++) await press('ArrowRight');
    const above = await focused();
    await press('ArrowDown');
    const below = await focused();
    if (!above || !below || below.row !== 'dev') problems.push('Home up and down: Down did not reach the input row');
    else if (!overlaps(above, below)) problems.push('Home up and down: Down went to input ' + below.c + ', not the one under app ' + above.c);
    await press('ArrowUp');
    const back = await focused();
    if (!back || back.row !== 'app' || !overlaps(back, below)) problems.push('Home up and down: Up did not go to the app above the input');
  } finally {
    await page.close();
  }
}

// The More apps grid holds fewer cards than icons a line; the keys follow the lines it shows.
async function visitHomeFolderKeys(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home More apps keys: ' + e.message));
  const apps = [];
  for (let i = 0; i < 8; i++) apps.push({ id: 'app' + i, title: 'App ' + i });
  const layout = { rows: ['app'], order: { app: [] }, hidden: { app: [] }, channels: [], appCards: true,
    folder: apps.map(a => a.id), hintSeen: true, searchHintSeen: true };
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layout, layoutVersion: 1, apps, channels: [], devices: [],
      order: { app: apps.map(a => a.id) } });
    if (url.pathname.endsWith('/now')) return reply({});
    return reply({ ok: true, build: 'folderkeys', layoutVersion: 1 });
  });
  const focused = () => page.evaluate(() => {
    const t = document.querySelector('#folderGrid .tile.focus');
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { f: +t.getAttribute('data-f'), top: r.top, left: r.left, right: r.right };
  });
  const press = async key => { await page.keyboard.press(key); await page.waitForTimeout(400); };
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#rows .tile.focus');
    await press('Enter');
    await page.waitForSelector('#folderGrid .tile.focus');
    if (!await waitUntil(page, () => page.locator('#folderGrid .tile.focus').evaluate(t => getComputedStyle(t).outlineColor !== 'rgba(0, 0, 0, 0)'))) {
      problems.push('Home More apps keys: focus disappeared inside the folder in card view');
    }
    await press('ArrowRight');
    const above = await focused();
    await press('ArrowDown');
    const below = await focused();
    if (!above || !below || below.top <= above.top) problems.push('Home More apps keys: Down did not reach the next line of cards');
    else if (Math.min(above.right, below.right) - Math.max(above.left, below.left) <= 0) {
      problems.push('Home More apps keys: Down went to app ' + below.f + ', not the one under app ' + above.f);
    }
    await press('ArrowUp');
    const back = await focused();
    if (!back || !above || back.f !== above.f) problems.push('Home More apps keys: Up did not return to app ' + (above && above.f));
    for (let i = 0; i < 9; i++) await press('ArrowRight');
    const end = await focused(), first = await page.evaluate(() => document.querySelector('#folderGrid .tile').getBoundingClientRect().top);
    if (!end || end.top !== first) problems.push('Home More apps keys: Right went past the end of the first line');
  } finally {
    await page.close();
  }
}

// Glasshouse Bar's apps and inputs in one list on the Home tab, with Glasshouse Home off.
async function visitHomeBarOrder(browser, base, problems) {
  const fail = what => problems.push('Order on Glasshouse Bar: ' + what);
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => fail(e.message));
  const layout = { rows: ['app', 'dev'], order: { app: [], dev: [] }, sort: { app: 'custom', dev: 'custom' }, hidden: { app: [], dev: [] },
    channels: [], hintSeen: true, searchHintSeen: true, barOrder: [], barHidden: [] };
  const usual = ['one', 'two', 'HDMI_1', 'HDMI_2'];
  const saves = [];
  await page.route('**/api/home**', route => {
    const pathname = new URL(route.request().url()).pathname;
    const catalogue = { ok: true, apps: [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }],
      devices: [{ id: 'HDMI_1', name: 'Console', port: 1, kind: 'input' }, { id: 'HDMI_2', name: 'Player', port: 2, kind: 'input' }], channels: [],
      sources: { channels: 0 }, order: { app: ['one', 'two'], dev: ['HDMI_1', 'HDMI_2'], ch: [] }, layout, bar: layout.barOrder.length ? layout.barOrder : usual };
    const wallpapers = { choice: 'black', choices: ['black'], pictures: [], videoUrls: [] };
    if (pathname === '/api/home') return route.fulfill({ json: Object.assign({ ok: true, supported: { ok: true }, enabled: false, active: false,
      writable: true, layout, wallpapers, history: true, bar: { enabled: true, offered: true } },
      new URL(route.request().url()).searchParams.get('with') ? { catalogue, channels: [] } : {}) });
    if (pathname === '/api/home/catalogue') return route.fulfill({ json: catalogue });
    if (pathname === '/api/home/layout') {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      Object.assign(layout, patch);
      return route.fulfill({ json: { ok: true, layout: JSON.parse(JSON.stringify(layout)) } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  const row = '#home-rows .home-row[data-kind="bar"]';
  const names = () => page.locator(row + ' .home-tile .prot-title').allInnerTexts().then(x => x.map(s => s.trim()).join());
  const shows = async (want, what) => {
    for (let i = 0; i < 40 && await names() !== want; i++) await page.waitForTimeout(50);
    if (await names() !== want) fail(what + ': ' + await names());
  };
  try {
    await page.goto(base + '/?tab=home');
    await page.locator(row + ' summary').click();
    await shows('One,Two,Console,Player', 'the apps and inputs are not all listed');
    if (await page.locator('#home-bar-order-reset').count()) fail('the usual order is offered with nothing changed');
    await page.locator(row + ' .home-tile').nth(2).getByRole('button', { name: 'Earlier' }).click();
    await shows('One,Console,Two,Player', 'an input did not move between the apps');
    await page.locator('#home-rows .home-row[data-kind="app"] summary').click();
    if (!await page.locator('#home-rows .home-row[data-kind="app"] .home-move[aria-label="Later"]').first().isDisabled()) {
      fail('the Apps row can still be put in order, which the Bar no longer follows');
    }
    const tiles = page.locator(row + ' .home-tile');
    const box = await tiles.nth(1).boundingBox();
    await tiles.nth(0).locator('.drag-grip').dragTo(tiles.nth(1), { targetPosition: { x: box.width - 12, y: 20 } });
    await shows('Console,One,Two,Player', 'dragging did not put the input first');
    await tiles.nth(1).getByRole('button', { name: 'Shown' }).click();
    await page.waitForSelector(row + ' .home-tile.home-hidden');
    if (JSON.stringify(layout.barHidden) !== '["one"]' || layout.hidden.app.length) fail('hiding an app here did not hide it from the Bar alone');
    if (process.env.SHOT_DIR) await page.locator(row).screenshot({ path: process.env.SHOT_DIR + '/home-bar-order.png' });
    await page.locator('#home-bar-order-reset').click();
    await shows('One,Two,Console,Player', 'the usual order did not come back');
    if (layout.barOrder.length || layout.barHidden.length) fail('the usual order left something behind');
  } catch (e) { fail(e.message.split('\n')[0]); } finally {
    await page.close();
  }
}

async function visitHomeOrder(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home order: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    sort: { app: 'custom', dev: 'custom', ch: 'custom' }, hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  const saves = [];
  let pauseSave = false, pauseCatalogue = false, saveHeld, catalogueHeld;
  const saveReady = new Promise(resolve => { saveHeld = resolve; });
  const catalogueReady = new Promise(resolve => { catalogueHeld = resolve; });
  let wallChoice = 'shuffle';
  const wallSaves = [];
  await page.route('**/api/home**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    // The server sends a Last opened row in that order: here, YouTube was opened last.
    const order = { app: layout.sort.app === 'recent' ? ['two', 'one', 'lg-home'] : ['one', 'two', 'lg-home'], dev: [], ch: [] };
    const catalogue = { ok: true, apps: [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }], devices: [], channels: [],
      sources: { channels: 0 }, order, layout };
    const wallpapers = { choice: wallChoice, choices: ['black', 'landscape', 'abstract', 'own', 'shuffle', 'video'], pictures: [], videoUrls: [] };
    let body = { ok: true };
    if (pathname === '/api/home') body = Object.assign({ ok: true, supported: { ok: true }, enabled: true, active: true,
      writable: true, layout, wallpapers, history: true }, new URL(route.request().url()).searchParams.get('with') ? { catalogue, channels: [] } : {});
    else if (pathname === '/api/home/catalogue') body = catalogue;
    else if (pathname === '/api/home/wallpapers') {
      const patch = route.request().postDataJSON();
      wallSaves.push(patch);
      if (patch && patch.choose === 'video') body = { ok: false, error: 'Add at least one video URL first.' };
      else {
        if (patch && patch.choose) wallChoice = patch.choose;
        body = { ok: true, wallpapers: Object.assign({}, wallpapers, { choice: wallChoice }) };
      }
    }
    else if (pathname === '/api/home/layout') {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (patch.sort) Object.assign(layout.sort, patch.sort);
      body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
    }
    const reply = { contentType: 'application/json', body: JSON.stringify(body) };
    if (pathname === '/api/home/layout' && pauseSave) {
      pauseSave = false;
      await new Promise(resolve => saveHeld(resolve));
    }
    if (pathname === '/api/home/catalogue' && pauseCatalogue) {
      pauseCatalogue = false;
      await new Promise(resolve => catalogueHeld(resolve));
    }
    await route.fulfill(reply);
  });
  const appTiles = () => page.evaluate(() => [...document.querySelectorAll('.row[data-key="app"] .tile .nm')].map(n => n.textContent).join(','));
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    await page.keyboard.down('Enter');
    await page.waitForTimeout(900);
    await page.keyboard.up('Enter');
    await page.keyboard.press('ArrowLeft');
    pauseSave = pauseCatalogue = true;
    let saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await page.keyboard.press('Enter');
    const releaseSave = await saveReady;
    const tryMoving = async () => {
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
    };
    await tryMoving();
    if (await appTiles() !== 'One,Two,LG Home') problems.push('Home order: an edit can be lost while Order is saving');
    releaseSave();
    const releaseCatalogue = await catalogueReady;
    await tryMoving();
    if (await appTiles() !== 'One,Two,LG Home') problems.push('Home order: an edit can be lost while the saved order is loading');
    releaseCatalogue();
    await saved;
    await waitUntil(page, async () => saves.length && saves[0].sort && saves[0].sort.app === 'recent' && await appTiles() === 'Two,One,LG Home');
    if (!saves.length || !saves[0].sort || saves[0].sort.app !== 'recent') problems.push('Home order: the Apps row\'s Order did not save Last opened');
    if (await appTiles() !== 'Two,One,LG Home') problems.push('Home order: arranging did not show the row in last opened order');
    // Picking a tile up keeps the order shown, now the row's own.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461, bubbles: true }));
    });
    await saved;
    const last = saves[saves.length - 1];
    if (last.sort.app !== 'custom' || JSON.stringify(last.order.app) !== JSON.stringify(['one', 'two', 'lg-home'])) {
      problems.push('Home order: moving a tile in a Last opened row did not keep the order shown as the row\'s own');
    }

    await page.waitForTimeout(200);
    await page.keyboard.down('Enter');
    await page.waitForTimeout(900);
    await page.keyboard.up('Enter');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await page.locator('.row[data-key="app"] .sort').click();
    await saved;
    if (JSON.stringify(saves[saves.length - 1].order.app) !== JSON.stringify(['two', 'one', 'lg-home'])) {
      problems.push('Home order: switching Order discarded the row\'s unsaved moves');
    }
    await page.waitForTimeout(200);
    await page.keyboard.press('ArrowRight');
    if (await page.locator('.tile.focus .nm').allTextContents() + '' !== 'Two') {
      problems.push('Home order: clicking Order while holding a tile did not release it');
    }

    layout.sort.app = 'recent';
    await page.goto(base + '/?tab=home');
    await page.locator('details.home-row[data-kind="app"] summary').click();
    await page.waitForSelector('#home-sort-app:not(:disabled)');
    if (!await page.locator('details.home-row[data-kind="app"] .home-tile button[aria-label="Later"]').first().isDisabled()) {
      problems.push('Home order: tiles in a Last opened row can be moved on the Home tab');
    }
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await page.locator('#home-sort-app').selectOption('custom');
    await saved;
    if (saves[saves.length - 1].sort.app !== 'custom') problems.push('Home order: the Home tab did not save Your order');

    // A card's grip drags it into the row's order, after the card it is dropped on.
    // Reloaded first, so the save's own reload has finished drawing the cards.
    await page.goto(base + '/?tab=home');
    await page.locator('details.home-row[data-kind="app"] summary').click();
    await page.waitForSelector('#home-rows .home-row[data-kind="app"] .drag-grip');
    const appCards = page.locator('#home-rows .home-row[data-kind="app"] .home-tile[data-home-app]');
    const cardCount = await appCards.count();
    if (cardCount !== 3) problems.push('Home order: the Apps row showed ' + cardCount + ' cards with a grip');
    const dropBox = await appCards.nth(1).boundingBox();
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await appCards.nth(0).locator('.drag-grip').dragTo(appCards.nth(1), { targetPosition: { x: dropBox.width - 12, y: 20 } });
    await saved;
    const dragged = saves[saves.length - 1].order && saves[saves.length - 1].order.app;
    if (JSON.stringify(dragged) !== JSON.stringify(['two', 'one', 'lg-home'])) {
      problems.push('Home order: dragging an app card did not save its new place: ' + JSON.stringify(dragged));
    }

    // Right to left, as in Arabic, a card's left half is the later one.
    await page.goto(base + '/?tab=home');
    await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
    await page.locator('details.home-row[data-kind="app"] summary').click();
    await page.waitForSelector('#home-rows .home-row[data-kind="app"] .drag-grip');
    const savesBefore = saves.length;
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout', { timeout: 5000 }).catch(() => null);
    await appCards.nth(0).locator('.drag-grip').dragTo(appCards.nth(1), { targetPosition: { x: 12, y: 20 } });
    await saved;
    const rtlDragged = saves.length > savesBefore && saves[saves.length - 1].order && saves[saves.length - 1].order.app;
    if (JSON.stringify(rtlDragged) !== JSON.stringify(['two', 'one', 'lg-home'])) {
      problems.push('Home order: right to left, dropping on a card\'s left half did not put the app after it: ' + JSON.stringify(rtlDragged));
    }

    // A regular app keeps its shape and offers its own upload, separate from wide cards.
    layout.iconShape = 'squircle';
    await page.goto(base + '/?tab=home');
    await page.locator('details.home-row[data-kind="app"] summary').click();
    await page.locator('[data-card-app="one"]').click();
    const preview = page.locator('#home-card-modal-preview');
    if (!await preview.isVisible() || await preview.evaluate(el => getComputedStyle(el).borderRadius) !== '34%' ||
        await page.locator('#home-card-modal-specs').isVisible() || await page.locator('#home-card-modal-remove').isVisible()) {
      problems.push('Home order: the regular icon dialog lost its squircle or offered card settings or removal');
    }
    await page.locator('#home-card-modal-close').click();
    delete layout.iconShape;

    // With Apps as cards, a card's icon opens its window on Rows and tiles itself, not only once another sub-tab is shown (#2054).
    layout.appCards = true;
    await page.goto(base + '/?tab=home');
    await page.locator('details.home-row[data-kind="app"] summary').click();
    const cardBtn = page.locator('#home-rows .home-row[data-kind="app"] .home-card-btn:not(:disabled)').first();
    await cardBtn.waitFor();
    await cardBtn.click();
    if (!await page.locator('#home-card-modal').isVisible()) problems.push('Home order: a card icon\'s window stayed hidden on Rows and tiles');
    await page.locator('#home-card-modal-close').click();
    delete layout.appCards;

    layout.folder = ['two'];
    layout.hiddenRows = ['ch'];
    await page.goto(base + '/assets/dashboard.html?tab=home');
    for (const name of ['Apps', 'Inputs', 'Channels']) {
      const entry = page.locator('#rows .row').filter({ hasText: new RegExp('^' + name) }).first();
      await entry.click();
      if (name === 'Apps') {
        const peek = await page.locator('#hintPeek span').allTextContents();
        if (peek.join(',') !== 'One,LG Home,More apps' || !(await entry.innerText()).includes('2 of 3 shown')) {
          problems.push('Home order: the TV app preview counted folder apps as individual row tiles');
        }
      }
      if (name === 'Channels' && !(await entry.innerText()).includes('Hidden')) problems.push('Home order: the TV app did not mark a hidden row');
      await page.keyboard.press('Enter');
      const order = page.locator('#rows .row.sel').filter({ hasText: /^Order/ });
      await order.waitFor();
      if (name === 'Apps' && !(await page.locator('#rows .row').filter({ hasText: /^Two/ }).innerText()).includes('In More apps')) {
        problems.push('Home order: a folder app was labelled Shown in the TV app');
      }
      saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
      await page.keyboard.press('Enter');
      await saved;
      await order.filter({ hasText: 'Last opened' }).waitFor();
      const kind = { Apps: 'app', Inputs: 'dev', Channels: 'ch' }[name];
      if (saves[saves.length - 1].sort[kind] !== 'recent') problems.push('Home order: the TV app did not save Order for ' + name);
      await page.keyboard.press('ArrowLeft');
      await page.locator('#rows .row.sel').filter({ hasText: new RegExp('^' + name) }).waitFor();
    }
    // Pictures on "Your own, shuffled" with no video URLs must wrap to Landscape rather than requesting "video" (#1711).
    const picRow = page.locator('#rows .row').filter({ hasText: /^Pictures/ }).first();
    await picRow.click();
    if (!(await picRow.innerText()).includes('Your own, shuffled')) {
      problems.push('Home order: Pictures row did not start on Your own, shuffled');
    }
    saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/wallpapers');
    await page.keyboard.press('Enter');
    await saved;
    if (!wallSaves.length || wallSaves[wallSaves.length - 1].choose !== 'landscape') {
      problems.push('Home order: Pictures cycling from Your own, shuffled did not skip video without URLs: ' + JSON.stringify(wallSaves));
    }
    await picRow.filter({ hasText: 'Landscape' }).waitFor();
  } finally { await page.close(); }
}

// Saves are acknowledged before another edit can replace a whole list.
async function visitHomeEditor(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home editor: ' + e.message));
  let layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: ['a'], appNames: {}, hintSeen: true, searchHintSeen: true };
  const baseApps = [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }];
  const channels = ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), number: id }));
  const saves = [];
  let release = null, refuse = false, pendingRestore = false, portChanged = false;
  await page.route('**/api/home**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body;
    if (pathname === '/api/home') body = { ok: true, supported: { ok: !portChanged }, installed: true,
      enabled: !pendingRestore, restorePending: pendingRestore, active: true, writable: true, layout, history: true };
    else if (pathname.endsWith('/catalogue')) body = { ok: true,
      apps: baseApps.map(a => layout.appNames[a.id] ? { id: a.id, title: layout.appNames[a.id], defaultTitle: a.title, renamed: true } : a),
      devices: [],
      channels: channels.filter(c => layout.channels.includes(c.id)),
      order: { app: layout.order.app.length ? layout.order.app : ['one', 'two', 'lg-home'], dev: [], ch: layout.channels }, layout };
    else if (pathname.endsWith('/channels')) body = { ok: true, channels };
    else if (pathname.endsWith('/layout')) {
      const patch = route.request().postDataJSON();
      saves.push(patch);
      if (refuse) body = { ok: false, error: 'save refused' };
      else {
        if (patch.channels) layout.channels = patch.channels;
        if (patch.order) Object.assign(layout.order, patch.order);
        if (patch.appNames) Object.entries(patch.appNames).forEach(([k, v]) => { if (v) layout.appNames[k] = v; else delete layout.appNames[k]; });
        if (typeof patch.showAppLabels === 'boolean') layout.showAppLabels = patch.showAppLabels;
        body = { ok: true, layout: JSON.parse(JSON.stringify(layout)) };
        if (saves.length === 1) await new Promise(resolve => { release = resolve; });
      }
    } else body = { ok: true };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=home');
    const appRows = page.locator('details.home-row[data-kind="app"] .home-tile');
    const ready = () => page.waitForFunction(() => {
      const button = document.querySelector('details.home-row[data-kind="app"] .home-tile button[aria-label="Later"]');
      return button && !button.disabled;
    });
    await ready();
    await page.locator('details.home-row[data-kind="app"] summary').click();
    await page.locator('details.home-row[data-kind="ch"] summary').click();
    await page.getByRole('button', { name: 'Show channels', exact: true }).click();
    const add = id => page.locator('#home-ch-list .prot-row').filter({ hasText: id + ' ' + id.toUpperCase() }).getByRole('button', { name: 'Add', exact: true });
    await add('b').click();
    await waitUntil(page, () => add('c').isDisabled());
    if (!await add('c').isDisabled()) problems.push('Home editor: controls remain enabled during a pending save');
    await add('c').click({ force: true });
    await page.waitForTimeout(100);
    if (saves.length !== 1) problems.push('Home editor: a pending save allowed a second stale channel list');
    release();
    await ready();
    if (await add('c').count()) { await add('c').click(); await ready(); }
    if (JSON.stringify(layout.channels) !== JSON.stringify(['a', 'b', 'c'])) problems.push('Home editor: an acknowledged channel was lost');
    refuse = true;
    const refused = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await appRows.first().getByRole('button', { name: 'Later', exact: true }).click();
    await refused; await ready();
    if (await appRows.first().locator('[translate="no"]').inputValue() !== 'One') problems.push('Home editor: refused move remained visible');
    refuse = false;
    const appName = appRows.first().locator('.home-app-name');
    const renameSave = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await appName.fill('Custom One');
    await appName.press('Enter');
    await renameSave;
    if (JSON.stringify(saves[saves.length - 1]) !== JSON.stringify({ appNames: { one: 'Custom One' } })) {
      problems.push('Home editor: renaming an app did not save appNames: ' + JSON.stringify(saves[saves.length - 1]));
    }
    await page.locator('#home-subnav button[data-home-view="behavior"]').click();
    const labelSave = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/layout');
    await page.locator('#home-show-app-labels').click();
    await labelSave;
    if (JSON.stringify(saves[saves.length - 1]) !== JSON.stringify({ showAppLabels: false })) {
      problems.push('Home editor: toggling App labels did not save showAppLabels');
    }
    pendingRestore = true;
    await page.reload();
    await page.waitForSelector('#home-switch:not(:disabled)');
    // The button is there, and enabled, before the status that names it arrives.
    try { await page.waitForFunction(() => /Retry/.test(document.getElementById('home-switch').textContent)); }
    catch (e) { problems.push('Home editor: failed restoration has no retry action'); }
    pendingRestore = false; portChanged = true;
    await page.reload();
    await page.waitForTimeout(200);
    if (await page.locator('#home-switch').isDisabled()) problems.push('Home editor: changing the port blocked switching Home off');
  } finally { await page.close(); }
}

// The wallpaper picker: a time of day chosen and uploaded to, the upload shown
// pending in another tab, an image dropped on another time of day, then one
// removed and all of them.
async function visitHomeUploads(browser, base, problems) {
  const context = await browser.newContext();
  const page = await context.newPage(), observer = await context.newPage();
  for (const p of [page, observer]) p.on('pageerror', e => problems.push('Home uploads: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  let uploading = false, hold = true, release, image, revision = 0, choice = 'black';
  const has = {};
  const wallpapers = () => ({ available: choice === 'own' && Object.keys(has).some(k => has[k]), uploading, choice,
    choices: ['black', 'landscape', 'abstract', 'own'],
    slots: { morning: !!has.morning, afternoon: !!has.afternoon, evening: !!has.evening, night: !!has.night }, revision: String(revision) });
  await context.route('**/api/home**', async route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    let body;
    if (pathname === '/api/home/wallpaper') return route.fulfill({ contentType: 'image/jpeg', body: image });
    if (pathname.endsWith('/upload')) {
      image = route.request().postDataBuffer();
      if (!image || image.readUInt16BE(0) !== 0xffd8 || route.request().headers()['content-type'] !== 'image/jpeg') {
        problems.push('Home uploads: PNG was not prepared as a JPEG');
      }
      uploading = true;
      if (hold) await new Promise(resolve => { release = resolve; });
      uploading = false; has[url.searchParams.get('slot')] = true; revision++;
      body = { ok: true, wallpapers: wallpapers() };
    } else if (pathname === '/api/home/wallpapers') {
      const req = route.request().postDataJSON();
      if (req.removeUploads) Object.keys(has).forEach(k => { has[k] = false; });
      else if (req.remove) has[req.remove] = false;
      else if (req.choose) choice = req.choose;
      revision++;
      body = { ok: true, wallpapers: wallpapers() };
    } else if (pathname === '/api/home') {
      body = { ok: true, supported: { ok: true }, installed: true, enabled: true, writable: true, layout, wallpapers: wallpapers() };
    } else {
      body = { ok: true, layout, apps: [], devices: [], channels: [], order: { app: [], dev: [], ch: [] }, sources: { channels: 0 } };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  const card = (p, slot) => p.locator(`.wall-card[data-slot="${slot}"]`);
  const ready = p => p.waitForSelector('.wall-card[data-slot="morning"] .wall-screen:not(:disabled)');
  try {
    await page.goto(base + '/?tab=home');
    await page.waitForFunction(() => typeof homeStatus !== 'undefined' && homeStatus && homeCat);
    await page.locator('#home-subnav button[data-home-view="appearance"]').click();
    // With None chosen, the pictures' settings are not shown; Pictures shows
    // the sets, without Black, which None is.
    await page.waitForSelector('#home-bg-kind button');
    if (await page.locator('#home-bg-pictures').isVisible()) problems.push('Home uploads: the pictures showed with None chosen');
    await page.locator('#home-bg-kind button', { hasText: 'Pictures' }).click();
    await page.waitForSelector('#home-wall-choice button');
    if (await page.locator('#home-wall-choice button', { hasText: 'Black' }).count()) problems.push('Home uploads: Black was offered among the pictures');
    if (!await card(page, 'morning').locator('.wall-screen').isDisabled()) problems.push('Home uploads: a time of day took uploads with a picture set chosen');
    await page.locator('#home-wall-choice button', { hasText: 'Your own' }).click();
    await ready(page);
    // Choosing Morning opens the file chooser for it.
    const chooser = page.waitForEvent('filechooser');
    await card(page, 'morning').locator('.wall-screen').click();
    const sent = page.waitForRequest(r => r.url().includes('/wallpapers/upload?slot=morning'));
    await (await chooser).setFiles(path.join(ASSETS, 'dashboard-app/assets/icon130.png'));
    await sent;
    await observer.goto(base + '/?tab=home');
    await observer.locator('#home-subnav button[data-home-view="appearance"]').click();
    await card(observer, 'morning').locator('.wall-sending').waitFor();
    if (!await card(observer, 'evening').locator('.wall-screen').isDisabled()) problems.push('Home uploads: another tab did not show the pending upload');
    release();
    await ready(observer);
    await ready(page);
    await page.waitForFunction(() => document.querySelector('.wall-card[data-slot="morning"].has .wall-screen').style.backgroundImage.includes('/api/home/wallpaper'));
    // An image dropped on Evening is Evening's.
    hold = false;
    const dropped = page.waitForRequest(r => r.url().includes('/wallpapers/upload?slot=evening'));
    await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 36;
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'evening.png', { type: 'image/png' }));
      document.querySelector('.wall-card[data-slot="evening"] .wall-screen').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await dropped;
    await page.waitForSelector('.wall-card[data-slot="evening"].has');
    // Remove takes one time of day's picture alone.
    await card(page, 'morning').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForSelector('.wall-card[data-slot="morning"]:not(.has)');
    if (!await card(page, 'evening').evaluate(el => el.classList.contains('has'))) problems.push('Home uploads: removing Morning took Evening\'s picture too');
    await page.locator('#home-wall-clear').click();
    await page.waitForFunction(() => !document.querySelector('.wall-card.has'));
  } finally { await context.close(); }
}

/*
 * Your own pictures, shuffled. On the Home tab: choosing it shows the
 * collection rather than the times of day, three images chosen at once are
 * uploaded one after another, the interval is saved, and Remove takes one
 * picture and Remove all the rest. On the view: a picture shows, and as the
 * minutes pass each of the others comes in turn before any comes again.
 */
async function visitHomeShuffle(browser, base, problems) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', e => problems.push('Home shuffle: ' + e.message));
  const layout = { rows: ['app'], order: { app: [], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] },
    channels: [], hintSeen: true, searchHintSeen: true, wallAnim: 'off', wallShuffleMinutes: 10, shuffleMinutes: [1, 5, 10, 15, 30, 60] };
  let choice = 'own', pictures = [], made = 0, image = null;
  const saved = [];
  const wallpapers = () => ({ available: choice === 'shuffle' ? pictures.length > 0 : false, uploading: false, choice,
    choices: ['black', 'landscape', 'abstract', 'own', 'shuffle'], pictures: pictures.slice(), maxPictures: 50,
    slots: { morning: false, afternoon: false, evening: false, night: false }, revision: choice + pictures.length });
  await context.route('**/api/home**', async route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    let body;
    // Slow enough that the view's heartbeats come while a picture loads.
    if (pathname === '/api/home/wallpaper') {
      await new Promise(resolve => setTimeout(resolve, 600));
      return route.fulfill({ contentType: 'image/jpeg', body: image || Buffer.alloc(0) });
    }
    if (pathname.endsWith('/upload')) {
      if (url.searchParams.get('slot') !== 'shuffle') problems.push('Home shuffle: a picture went to a time of day');
      image = route.request().postDataBuffer();
      pictures.push('pic' + String(++made).padStart(6, '0'));
      choice = 'shuffle';
      body = { ok: true, wallpapers: wallpapers() };
    } else if (pathname === '/api/home/wallpapers') {
      const req = route.request().postDataJSON();
      if (req.removePictures) pictures = [];
      else if (req.removePicture) pictures = pictures.filter(id => id !== req.removePicture);
      else if (req.choose) choice = req.choose;
      body = { ok: true, wallpapers: wallpapers() };
    } else if (pathname === '/api/home/layout') {
      const req = route.request().postDataJSON();
      saved.push(req);
      Object.assign(layout, req);
      body = { ok: true, layout, layoutVersion: 1 };
    } else if (pathname === '/api/home') {
      body = { ok: true, supported: { ok: true }, installed: true, enabled: true, writable: true, layout, wallpapers: wallpapers() };
    } else if (pathname.endsWith('/catalogue')) {
      body = { ok: true, layout, layoutVersion: 1, apps: [{ id: 'app', title: 'App' }], devices: [], channels: [], sources: {},
        order: { app: ['app'], dev: [], ch: [] }, wallpapers: wallpapers() };
    } else if (pathname.endsWith('/now')) {
      body = { kind: null };
    } else {
      // The heartbeat carries the wallpapers too, as the server's does.
      body = { ok: true, layout, build: 'shuffle', layoutVersion: 1, wallpapers: wallpapers(), apps: [], devices: [], channels: [], order: { app: [], dev: [], ch: [] }, sources: { channels: 0 } };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/?tab=home');
    await page.waitForFunction(() => typeof homeStatus !== 'undefined' && homeStatus && homeCat);
    await page.locator('#home-subnav button[data-home-view="appearance"]').click();
    await page.locator('#home-wall-choice button', { hasText: 'Your own, shuffled' }).click();
    await page.waitForSelector('#home-shuffle-add:not(:disabled)');
    if (await page.locator('#home-walls').isVisible()) problems.push('Home shuffle: the times of day showed with the collection chosen');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#home-shuffle-add').click();
    const icon = path.join(ASSETS, 'dashboard-app/assets/icon130.png');
    await (await chooser).setFiles([icon, icon, icon]);
    await page.waitForFunction(() => document.querySelectorAll('#home-shuffle [data-picture]').length === 3, null, { timeout: 15000 });
    if (made !== 3) problems.push('Home shuffle: three images chosen made ' + made + ' uploads');
    await page.selectOption('#home-shuffle-minutes', '5');
    await page.waitForFunction(() => homeLayout && homeLayout.wallShuffleMinutes === 5);
    if (!saved.some(r => r.wallShuffleMinutes === 5)) problems.push('Home shuffle: the interval was not saved as a number');
    await page.locator('#home-shuffle [data-picture="pic000001"]').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('#home-shuffle [data-picture="pic000001"]'));
    if (pictures.length !== 2) problems.push('Home shuffle: Remove took more than one picture');
    await page.locator('#home-wall-clear').click();
    await page.waitForFunction(() => !document.querySelector('#home-shuffle [data-picture]'));
    // On the view, with four pictures and a minute each.
    pictures = ['pica', 'picb', 'picc', 'picd'].map(id => id + '00000');
    layout.wallShuffleMinutes = 1;
    const view = await context.newPage({ viewport: { width: 1920, height: 1080 } });
    view.on('pageerror', e => problems.push('Home shuffle view: ' + e.message));
    await view.clock.install();
    await view.goto(base + '/assets/home.html');
    // The page's own timers run only as the clock is moved on.
    for (let i = 0; i < 40 && !await view.locator('.tile').count(); i++) {
      await view.clock.runFor(500);
      await view.waitForTimeout(50);
    }
    const shown = () => view.evaluate(() => {
      const front = Array.prototype.filter.call(document.querySelectorAll('#wall .layer'), l => +l.style.opacity > 0)[0];
      const m = front && /id=([0-9a-z]+)/.exec(front.style.backgroundImage);
      return m ? m[1] : null;
    });
    const seen = [];
    for (let i = 0; i < 4; i++) {
      if (i) await view.clock.runFor(70000);
      // The next picture shows once it has loaded, which takes real time on a slow machine.
      const before = seen[seen.length - 1] || null;
      let id = null;
      for (let k = 0; k < 100 && (!(id = await shown()) || id === before); k++) {
        await view.clock.runFor(200);
        await view.waitForTimeout(50);
      }
      seen.push(id);
      // Asked for more than once while it loaded, it is still the one picture showing after the next heartbeat.
      await view.clock.runFor(6000);
      await view.waitForTimeout(50);
      const up = await view.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('#wall .layer'), l => +l.style.opacity > 0)
        .map(l => (/id=([0-9a-z]+)/.exec(l.style.backgroundImage) || [])[1] || 'nothing'));
      if (up.join() !== id) problems.push('Home shuffle: ' + id + ' loaded, and what shows is ' + up.join(' under '));
    }
    if (new Set(seen).size !== 4 || seen.some(id => pictures.indexOf(id) === -1)) {
      problems.push('Home shuffle: four minutes did not show each of four pictures once: ' + seen.join(', '));
    }
  } catch (e) {
    problems.push('Home shuffle: ' + e.message);
  } finally { await context.close(); }
}

/*
 * A custom launcher in Glasshouse Home's place. On the Home tab: its button
 * opens the section, a web address with Glasshouse Home on is chosen at once,
 * the Apps and Inputs rows stay to arrange while it is in use without
 * Glasshouse Home's other settings, Use Glasshouse Home swaps back and Use
 * swaps again without a second press, an upload is offered only where
 * installing from a file is, and Remove takes it away. Then, against the real
 * server, an uploaded page is served with window.Glasshouse ready before its
 * own script runs.
 */
async function visitHomeLauncher(browser, base, problems) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', e => problems.push('Home launcher: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] },
    hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true };
  let kept = [], chosen = null, launcherUpload = true, enabled = true, barOffered = false, barEnabled = false;
  const sent = [];
  const minimal = { id: 'minimal', kind: 'builtin', title: 'Glasshouse Minimal', source: 'builtin' };
  const status = () => ({ chosen, launchers: [minimal].concat(kept).map(l => Object.assign({}, l, { chosen: l.id === chosen })) });
  await context.route('**/api/home**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    let body;
    if (pathname === '/api/home/launcher') {
      const req = route.request().postDataJSON();
      sent.push(JSON.stringify(req));
      if (req.address) kept = [{ id: 'own', kind: 'web', title: 'ha.local:8123', address: req.address, source: 'own' }];
      else if (req.remove) { kept = kept.filter(l => l.id !== req.remove); if (chosen === req.remove) chosen = null; }
      else if ('choose' in req) chosen = req.choose || null;
      body = { ok: true, launchers: status() };
    } else if (pathname === '/api/home/enable') {
      sent.push('enable');
      barEnabled = false;
      enabled = true;
      body = { ok: true };
    } else if (pathname === '/api/home/disable') {
      sent.push('disable');
      enabled = false;
      body = { ok: true };
    } else if (pathname === '/api/home/bar') {
      const req = route.request().postDataJSON();
      sent.push('bar:' + Boolean(req.on));
      barEnabled = Boolean(req.on);
      if (barEnabled) enabled = false;
      body = { ok: true };
    } else if (pathname === '/api/home/layout') {
      Object.assign(layout, route.request().postDataJSON());
      body = { ok: true, layout };
    } else if (pathname === '/api/home') {
      body = { ok: true, supported: { ok: true }, installed: true, enabled, active: enabled, writable: true, layout,
        bar: barOffered ? { offered: true, enabled: barEnabled, standing: 'supported' } : { offered: false, enabled: false },
        launchers: status(), launcherUpload, wallpapers: { choices: ['black'], choice: 'black', slots: {} } };
    } else {
      body = { ok: true, layout, apps: [], devices: [], channels: [], order: { app: [], dev: [], ch: [] }, sources: { channels: 0 } };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  let downloads = 0, requests = 0;
  await context.route('**/api/community**', async route => {
    requests++;
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { ok: true, writable: true, items: [] } });
    const data = request.postDataJSON();
    if (new URL(request.url()).pathname !== '/api/community/install' || data.kind !== 'launcher' || data.id !== 'prism-3d') {
      problems.push('Home launcher: unexpected download ' + request.url());
    }
    if (++downloads === 1) return route.fulfill({ json: { ok: false, error: 'Test download failed' } });
    kept.push({ id: 'community-prism-3d', title: 'Prism 3D', source: 'community', version: '1.0.0',
      sourceUrl: 'https://github.com/rorygallagher2024/glasshouse-catalog/tree/main/packages/launchers/prism-3d' });
    await route.fulfill({ json: { ok: true } });
  });
  const keptRow = title => page.locator('#home-launchers .prot-row', { hasText: title });
  const stateNames = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById('home-state-desc').textContent), re.source);
  const marked = async id => /\bon\b/.test(await page.locator('#' + id).getAttribute('class'));
  try {
    await page.goto(base + '/?tab=home');
    await page.waitForFunction(() => {
      const name = document.querySelector('#home-mode-minimal .ss-name');
      return typeof homeStatus !== 'undefined' && homeStatus && name && name.textContent === 'Glasshouse Minimal';
    });
    // Those shown: Glasshouse Bar is offered only where the input bar is.
    const names = await page.locator('#home-mode-btns button:not([hidden]) .ss-name').allTextContents();
    if (names.join() !== 'LG Home,Glasshouse Home,Glasshouse Minimal,Prism 3D,Solstice,Meridian,Custom') problems.push('Home launcher: the choices read ' + names.join());
    if (await page.locator('#home-launcher').isVisible()) problems.push('Home launcher: Custom\'s settings showed with Glasshouse Home chosen');
    if (requests) problems.push('Home launcher: opening the picker fetched the catalogue without installed launchers');
    const download = page.locator('[data-home-download="prism-3d"]');
    if (!await download.evaluate(card => {
      const picture = card.querySelector('img');
      card.focus();
      renderHome();
      return document.activeElement === card && picture && picture.isConnected;
    })) problems.push('Home launcher: a refresh lost focus or replaced the launcher picture');
    await download.click();
    await page.locator('#err', { hasText: 'Test download failed' }).waitFor();
    await download.click();
    const prism = page.locator('[data-home-launcher="community-prism-3d"]:enabled');
    await prism.waitFor();
    if (await download.count()) problems.push('Home launcher: installed card still offers a download');
    if (!/Official · v1.0.0/.test(await prism.innerText())) problems.push('Home launcher: missing official label or version after download');
    if (downloads !== 2 || sent.length || !await marked('home-switch') || await page.locator('#home-mode-btns .ss-name', { hasText: 'Prism 3D' }).count() !== 1) {
      problems.push('Home launcher: retry should install one Prism 3D card and keep Glasshouse Home selected');
    }
    // Custom with none set up opens its settings, and chooses nothing.
    await page.locator('#home-mode-launcher').click();
    await page.locator('#home-launcher').waitFor();
    if (sent.length) problems.push('Home launcher: Custom with none set up sent ' + sent.join());
    await page.locator('#home-launcher-url').fill('http://ha.local:8123/tv');
    await page.locator('#home-launcher-save').click();
    try { await stateNames(/ha\.local:8123/); } catch (e) { problems.push('Home launcher: the state did not name the launcher'); }
    if (sent.join() !== '{"address":"http://ha.local:8123/tv"},{"choose":"own"}') problems.push('Home launcher: a web address with Glasshouse Home on sent ' + sent.join());
    // The apps and inputs it shows stay arranged here; Glasshouse Home's own settings go.
    if (!await page.locator('#home-rows .home-row[data-kind="app"]').isVisible()) problems.push('Home launcher: the Apps row was not offered with a launcher chosen');
    if (await page.locator('#home-rows .home-row[data-kind="ch"]').isVisible()) problems.push('Home launcher: the Channels row showed with a launcher chosen');
    if (await page.locator('#home-tv').isVisible() || await page.locator('#home-looks').isVisible()) problems.push('Home launcher: Glasshouse Home\'s own settings showed with a launcher chosen');
    if (!await marked('home-mode-launcher')) problems.push('Home launcher: Custom was not marked as chosen');
    if (await page.locator('#home-launchers .prot-row', { hasText: 'Minimal' }).count()) problems.push('Home launcher: Minimal was listed among the owner\'s own');
    // Glasshouse Minimal, a choice beside the others; Custom's settings go with Custom.
    sent.length = 0;
    await page.locator('#home-mode-minimal').click();
    await stateNames(/Glasshouse Minimal/);
    if (sent.join() !== '{"choose":"minimal"}') problems.push('Home launcher: Glasshouse Minimal sent ' + sent.join());
    if (!await marked('home-mode-minimal') || await marked('home-mode-launcher')) problems.push('Home launcher: Glasshouse Minimal\'s button was not the one marked as chosen');
    if (await page.locator('#home-launcher').isVisible()) problems.push('Home launcher: Custom\'s settings showed with Glasshouse Minimal chosen');
    if (!await page.locator('#home-rows .home-row[data-kind="app"]').isVisible()) problems.push('Home launcher: the Apps row was not offered with Glasshouse Minimal chosen');
    sent.length = 0;
    await page.locator('#home-switch').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-switch').className));
    if (sent.join() !== '{"choose":false}') problems.push('Home launcher: Glasshouse Home sent ' + sent.join());
    if (await page.locator('#home-launcher').isVisible()) problems.push('Home launcher: Custom\'s settings showed with Glasshouse Home chosen, one set up');
    // Custom with one set up chooses it, as the others are chosen.
    sent.length = 0;
    await page.locator('#home-mode-launcher').click();
    await stateNames(/ha\.local:8123/);
    if (sent.join() !== '{"choose":"own"}') problems.push('Home launcher: Custom with one set up sent ' + sent.join());
    await page.locator('#home-launcher').waitFor();
    // All five launcher choices act on a single click, including from LG Home and Glasshouse Bar.
    barOffered = true;
    await page.evaluate(() => loadHome());
    await page.locator('#home-mode-bar').waitFor({ state: 'visible' });
    sent.length = 0;
    await page.locator('#home-mode-lg').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-mode-lg').className));
    if (sent.join() !== 'disable') problems.push('Home launcher: single-click LG Home sent ' + sent.join());
    sent.length = 0;
    await page.locator('#home-switch').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-switch').className));
    if (sent.join() !== '{"choose":false},enable') problems.push('Home launcher: single-click Glasshouse Home from LG Home sent ' + sent.join());
    sent.length = 0;
    await page.locator('#home-mode-bar').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-mode-bar').className));
    if (sent.join() !== 'bar:true') problems.push('Home launcher: single-click Glasshouse Bar sent ' + sent.join());
    sent.length = 0;
    await page.locator('#home-mode-minimal').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-mode-minimal').className));
    if (sent.join() !== '{"choose":"minimal"},enable') problems.push('Home launcher: single-click Glasshouse Minimal from Bar sent ' + sent.join());
    sent.length = 0;
    await page.locator('#home-mode-lg').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-mode-lg').className));
    if (sent.join() !== 'disable') problems.push('Home launcher: single-click LG Home from Minimal sent ' + sent.join());
    sent.length = 0;
    await page.locator('#home-mode-launcher').click();
    await page.waitForFunction(() => /\bon\b/.test(document.getElementById('home-mode-launcher').className));
    if (sent.join() !== '{"choose":"own"},enable') problems.push('Home launcher: single-click Custom from LG Home sent ' + sent.join());
    launcherUpload = false;
    await page.evaluate(() => loadHome());
    await page.locator('#home-launcher-upload-off').waitFor();
    if (!await page.locator('#home-launcher-pick').isDisabled()) problems.push('Home launcher: an upload was offered where installing from a file is off');
    if (!await page.locator('#home-launcher-save').isDisabled()) problems.push('Home launcher: saving a web address was offered where sideloading is off');
    await keptRow('ha.local').getByRole('button', { name: 'Remove' }).click();
    await page.waitForFunction(() => !document.querySelectorAll('#home-launchers .prot-row').length);
  } finally { await context.close(); }

  const tv = await browser.newContext();
  const view = await tv.newPage();
  view.on('pageerror', e => problems.push('Home launcher page: ' + e.message));
  try {
    await view.goto(base + '/');
    const html = '<!doctype html><html><head><title>wait</title></head><body><script>' +
      'Glasshouse.catalogue(function (e, c) { document.title = e ? "error " + e.message : "apps " + c.apps.length; });' +
      '</script></body></html>';
    const up = await view.evaluate(async h => (await fetch('/api/home/launcher/upload?name=check.html', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: h })).json(), html);
    if (!up.ok) problems.push('Home launcher: the upload was refused: ' + up.error);
    await view.evaluate(async () => fetch('/api/home/launcher', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choose: 'own' }) }));
    await view.goto(base + '/home/launcher/');
    await view.waitForFunction(() => document.title !== 'wait', null, { timeout: 15000 });
    const title = await view.title();
    if (!/^apps [1-9]/.test(title)) problems.push('Home launcher: the uploaded page read ' + title);
    await view.evaluate(async () => fetch('/api/home/launcher', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ remove: 'own' }) }));
  } catch (e) { problems.push('Home launcher page: ' + e.message); }
  finally { await tv.close(); }
}

/*
 * The Home tab: left out where neither Glasshouse Home nor LG's Home's options
 * are offered; with LG's Home's options alone (a B8) it shows only those, Open
 * Home at power-on among them, usable without Glasshouse Home; and
 * with Glasshouse Home on, LG's Home's layout and hidden system apps are
 * left out (lgHomeOptions in lib/routes.js offers no tile hiding then).
 * The banner's picture shows only where the layout offers it (webOS 10).
 */
async function visitHomeAvailability(browser, base, problems) {
  const lgHome = (enabled, banner) => ({ writable: true, glasshouseHome: enabled,
    homeScreen: { parts: [{ id: 'banner', title: 'Banner', desc: 'The banner.', shown: true }], inputs: null, experimental: null, banner: banner || null },
    tileHidingAvailable: !enabled, tileHidingEnabled: false, systemTiles: [], hiddenCount: 0 });
  const cases = [
    { name: 'unavailable', st: { available: false, enabled: false }, glasshouse: false },
    { name: 'LG\'s Home only', st: { available: true, enabled: false, lgHomeAvailable: true, lgHome: lgHome(false), homeAutoLaunch: false }, glasshouse: false },
    { name: 'webOS 10\'s banner', st: { available: true, enabled: false, lgHomeAvailable: true, homeAutoLaunch: false,
      lgHome: lgHome(false, { choice: 'black', own: false, width: 3492, height: 1685 }) }, glasshouse: false, banner: true },
    { name: 'LG Home on supported TV', st: { available: true, enabled: false, lgHomeAvailable: true, lgHome: lgHome(false), homeAutoLaunch: false }, glasshouse: true },
    { name: 'Glasshouse Home on', st: { available: true, enabled: true, lgHomeAvailable: true, lgHome: lgHome(true) }, glasshouse: true },
    ...['minimal', 'app', 'web'].map(kind => ({
      name: kind, glasshouse: true, wheel: kind === 'minimal' ? 'minimal' : kind === 'app' ? 'custom' : null,
      st: { available: true, enabled: true, lgHomeAvailable: true, lgHome: lgHome(true),
        launchers: { chosen: kind, launchers: [{ id: kind, title: kind, kind: kind === 'web' ? 'web' : 'app', source: kind === 'minimal' ? 'builtin' : 'own' }] } }
    })),
    // Keep restartsApps coverage alongside webOS 6 standalone (keeps preview options) and webOS 4 (Preview sound alone of them).
    { name: 'restartsApps', st: { available: true, enabled: true, lgHomeAvailable: true, lgHome: lgHome(true),
      supported: { ok: true, experimental: true, restartsApps: true } }, glasshouse: true },
    { name: 'webOS 6', st: { available: true, enabled: true, lgHomeAvailable: true, lgHome: lgHome(true),
      supported: { ok: true, webos: '6.5.3', experimental: true, standalone: true },
      layout: { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true, livePreview: true } }, glasshouse: true, previewOptions: true },
    { name: 'webOS 4', st: { available: true, enabled: true, lgHomeAvailable: true, lgHome: lgHome(true),
      supported: { ok: true, webos: '4.4.3', experimental: true, standalone: true, previewOptions: false, previewSound: true },
      layout: { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true, livePreview: true } }, glasshouse: true, previewOptions: false, previewSound: true }
  ];
  for (const c of cases) {
    const st = c.st;
    const page = await browser.newPage();
    page.on('pageerror', e => problems.push('Home availability: ' + e.message));
    await page.route('**/api/home**', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(Object.assign({
      ok: true, supported: { ok: c.glasshouse }, installed: true, restorePending: false, writable: true,
      layout: { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true },
      apps: [], devices: [], channels: [], order: { app: [], dev: [], ch: [] }, sources: { channels: 0 }, wallpapers: { slots: {} }
    }, st)) }));
    const fail = what => problems.push('Home availability (' + c.name + '): ' + what);
    try {
      await page.goto(base + '/?tab=home');
      await page.waitForFunction(() => homeAvailable !== null);
      await page.waitForTimeout(100);
      const hidden = await page.locator('#tab-btn-home').isHidden();
      if (hidden === st.available) fail('tab ' + (hidden ? 'hidden' : 'shown'));
      if (!st.available) {
        if (await page.evaluate(() => activeTab) !== 'control') fail('an unavailable Home tab stayed open');
        continue;
      }
      if (await page.locator('#home-hero').isVisible() !== c.glasshouse) fail('Glasshouse Home\'s switch ' + (c.glasshouse ? 'missing' : 'shown'));
      const restarts = !!(st.supported && st.supported.restartsApps);
      if (c.glasshouse && await page.locator('#home-restart-note').isVisible() !== restarts) {
        fail('the note that a switch closes apps ' + (restarts ? 'missing' : 'shown on a TV it does not apply to'));
      }
      if (c.glasshouse && await page.locator('#home-exp').isVisible() !== !!st.enabled) {
        fail('the experimental note ' + (st.enabled ? 'missing' : 'shown with LG Home selected'));
      }
      if (c.glasshouse && !st.enabled && await page.locator('#home-state-desc').isVisible()) {
        fail('the state description showed with LG Home selected');
      }
      if (c.glasshouse && st.enabled && (c.previewOptions !== undefined || st.homeAutoLaunch !== undefined)) {
        await page.locator('#home-subnav button[data-home-view="behavior"]').click();
      }
      if (c.wheel !== undefined || c.previewOptions !== undefined || !st.enabled) {
        const mode = c.previewOptions !== undefined ? 'home' : c.wheel;
        if (await page.locator('#home-wheel-direction').isVisible() !== !!mode) fail('wheel selector visibility');
        if (mode && !await page.locator('#home-wheel-' + mode).isVisible()) fail('missing wheel explanation');
      }
      if (c.previewOptions !== undefined) {
        for (const id of ['#home-preview-sound-row', '#home-preview-always-row', '#home-preview-tile-row']) {
          const want = c.previewOptions || (id === '#home-preview-sound-row' && c.previewSound === true);
          if (await page.locator(id).isVisible() !== want) fail(id + ' ' + (want ? 'missing' : 'shown'));
        }
      }
      if (await page.locator('#disc-system-tiles').isVisible() === !!st.enabled) fail('system apps ' + (st.enabled ? 'shown with Glasshouse Home on' : 'missing'));
      if (st.homeAutoLaunch !== undefined && (!await page.locator('#home-autolaunch').isVisible() || await page.locator('#home-autolaunch').isDisabled()))
        fail('Open Home at power-on missing or unusable');
      if (!c.glasshouse && await page.locator('#home-picture-row').isVisible()) fail('Glasshouse Home\'s options shown without it');
      if (await page.locator('#disc-homescreen').isVisible() === st.enabled) fail('LG\'s Home layout ' + (st.enabled ? 'shown with Glasshouse Home on' : 'missing'));
      if (!st.enabled) {
        await page.locator('#disc-homescreen summary').click();
        if (await page.locator('#apps-home-banner').isVisible() !== !!c.banner) fail('banner picture ' + (c.banner ? 'missing' : 'shown where it cannot be changed'));
      }
      if (c.banner) {
        const pressed = await page.locator('#apps-home-banner-choice button[aria-pressed="true"]').allTextContents();
        if (pressed.join() !== 'Black') fail('banner picture chosen: ' + pressed.join());
        if (await page.locator('#btn-home-banner-own').textContent() !== 'Your own…') fail('Your own does not ask for an upload before one is made');
        if (await page.locator('#btn-home-banner-replace').count()) fail('Upload another offered with nothing uploaded');
      }
    } finally { await page.close(); }
  }
}

// Finding, pairing and connecting a Bluetooth device on the Audio tab: what the card shows at each step.
async function visitBluetoothPairing(browser, base, problems) {
  const fail = m => problems.push('Bluetooth pairing: ' + m);
  const page = await browser.newPage();
  page.on('pageerror', e => fail(e.message));
  const A = 'aa:bb:cc:dd:ee:01', B = 'aa:bb:cc:dd:ee:02';
  const tv = { devices: [{ address: A, name: 'Living room speaker', state: 'disconnected' }], scan: { running: false, found: [], error: '' } };
  const sent = [];
  let answer = { ok: true, settled: false };
  await page.route('**/api/audio/bluetooth', route => {
    const state = { ok: true, available: true, writable: true, devices: tv.devices, scan: tv.scan };
    if (route.request().method() !== 'POST') return route.fulfill({ json: state });
    const body = route.request().postDataJSON();
    sent.push(body.action);
    if (body.action === 'scan') { tv.scan = { running: true, found: [], error: '' }; return route.fulfill({ json: Object.assign(state, { scan: tv.scan }) }); }
    return route.fulfill({ json: Object.assign({ devices: tv.devices }, answer) });
  });
  const card = page.locator('#audio-bt-card');
  const shows = async (state, text, what, asIs) => {
    if (!asIs) await page.evaluate(() => loadAudioBluetooth(true));
    await page.waitForFunction(s => q('audio-bt-card').dataset.state === s && !q('audio-bt-card').hidden, state, { timeout: 5000 })
      .catch(async () => fail(what + ': the card shows ' + await card.getAttribute('data-state')));
    if (!(await card.innerText()).includes(text)) fail(what + ': it reads ' + JSON.stringify(await card.innerText()));
    if (process.env.SHOTDIR) { await page.waitForTimeout(700); await card.screenshot({ path: process.env.SHOTDIR + '/bt-' + state + '.png' }); }
  };
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + '/?tab=audio');
    await page.locator('#audio-bt-scan-btn:enabled').waitFor();
    if (await card.isVisible()) fail('the card is open before it is asked for');
    const head = await page.locator('#audio-bt .audio-head .pv-sub').boundingBox();
    if (head.width < 300) fail('the introduction is squeezed to ' + Math.round(head.width) + 'px on a phone');
    await page.locator('#audio-bt-scan-btn').click();
    await shows('search', 'hold the Bluetooth or power button', 'searching');
    tv.scan.found = [{ address: B, name: 'Headphones' }];
    await shows('search', 'Headphones', 'one found');
    tv.scan.running = false;
    await shows('found', 'Headphones', 'search over');
    await page.locator('#audio-bt-found [data-bt-action="pair"]').click();
    await shows('link', 'Pairing with Headphones', 'pairing');
    if (await page.locator('#audio-bt-found button, #audio-bt-close').filter({ visible: true }).count()) fail('there is something to press while it pairs');
    tv.devices = tv.devices.concat({ address: B, name: 'Headphones', state: 'connected' });
    tv.scan.found = [];
    await shows('done', 'Headphones is connected', 'paired');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) fail(over + 'px too wide on a phone');
    await page.locator('#audio-bt-close').click();
    if (await card.isVisible()) fail('Close leaves the card open');
    // Refused by the TV: the drawing breaks and the reason is in the error box.
    tv.devices = tv.devices.slice(0, 1);
    await page.evaluate(() => loadAudioBluetooth());
    answer = { ok: false, error: 'the TV refused the request' };
    await page.locator('#audio-bt-list [data-bt-action="connect"]').click();
    await shows('failed', 'Not connected', 'refused', true);
    if (!(await page.locator('#audio-bt-error').innerText()).includes('The TV refused the request')) fail('the reason is not given');
    // A search under way as the page is opened, ending with nothing.
    tv.scan = { running: true, found: [], error: '' };
    await page.evaluate(() => { audioBtScanned = false; audioBtEnd = null; });
    await shows('search', 'hold the Bluetooth', 'a search already running');
    tv.scan.running = false;
    await shows('none', 'then find devices again', 'nothing found');
    if (sent.join() !== 'scan,pair,connect') fail('it sent ' + sent.join());
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

async function visitAudioOverride(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Web audio: ' + e.message));
  try {
    const state = await page.request.get(base + '/api/audio?with=settings').then(r => r.json());
    const output = state.lgSettings.find(row => row.id === 'soundOutput');
    const wowcastReason = 'Wi-Fi is connected to 5Ghz DFS';
    output.value = 'tv_speaker_external_arc';
    output.badge = 'WOW Orchestra';
    output.choices = [{ value: output.value, label: 'TV Speaker + HDMI ARC' }, { value: 'tv_speaker', label: 'TV Speaker' },
      { value: 'wow_cast', label: 'LG WOWCAST', active: false, reason: wowcastReason }];
    state.outputPreference = 'wow_cast';
    state.outputPreferenceChoices = output.choices.map(choice => ({
      id: choice.value, title: choice.label, active: choice.active, reason: choice.reason
    }));
    state.settings.soundOutput = output.value;
    state.outputName = output.choices[0].label;
    state.live.output = 'PCM';
    state.live.tvDelayMs = null;
    state.live.hdmi = { channels: 6, channelAllocation: 11, sampleRate: null };
    state.override = Object.assign({}, state.override, { available: true, verified: true, installed: true,
      enabled: false, running: true, canDisable: true, offered: true });
    const writes = [];
    let failed = false, holdRead = false, readHeld, releaseRead;
    await page.route('**/api/audio*', route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        writes.push(body);
        state.override.enabled = state.override.running = state.override.canDisable = body.enabled;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, status: state }) });
      }
      if (new URL(route.request().url()).searchParams.get('with') === 'settings-only') {
        return route.fulfill({ json: { ok: true, writable: state.writable,
          lgSettings: state.lgSettings, soundTestAvailable: state.soundTestAvailable,
          outputPreference: state.outputPreference, outputPreferenceChoices: state.outputPreferenceChoices } });
      }
      if (failed) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Audio service unavailable' }) });
      if (holdRead) {
        holdRead = false;
        const snapshot = JSON.stringify(state);
        releaseRead = () => route.fulfill({ contentType: 'application/json', body: snapshot });
        readHeld();
        return;
      }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(state) });
    });
    // A TV with no forwarding helper has no forwarding section.
    const offered = state.override;
    state.override = { ...offered, offered: false };
    const diagnosticsStarted = new Promise(resolve => { readHeld = resolve; });
    holdRead = true;
    await page.goto(base + '/?tab=audio');
    await diagnosticsStarted;
    await page.locator('#audio-settings [data-lgs]').first().waitFor();
    const combined = page.locator('#audio-settings select[data-lgs="soundOutput"]');
    if (await combined.count() !== 1 ||
        await combined.evaluate(el => el.value !== 'tv_speaker_external_arc' ||
          el.selectedOptions[0].textContent !== 'TV Speaker + HDMI ARC'))
      problems.push('Web audio: Sound output did not keep its regular selector');
    const wowcast = combined.locator('option[value="wow_cast"]');
    const wowcastNote = page.locator('#lgs-soundOutput-note');
    if (await wowcast.count() !== 1 || !await wowcast.isDisabled() ||
        await wowcastNote.count() !== 1 || await wowcastNote.innerText() !== 'LG WOWCAST unavailable:\n' + wowcastReason)
      problems.push('Web audio: WOWCAST should be disabled and its reason shown on a separate line');
    const preferred = page.locator('#audio-output-preference select');
    const preferredWowcast = preferred.locator('option[value="wow_cast"]');
    if (await preferredWowcast.count() !== 1 || !await preferredWowcast.isDisabled() ||
        await preferredWowcast.getAttribute('title') !== wowcastReason || await preferredWowcast.getAttribute('selected') === null ||
        await preferred.locator('option[value=""]').isDisabled())
      problems.push('Web audio: a blocked WOWCAST preference should show its reason and still allow Off');
    // The audio path holds its place at the top, with no readings until the response.
    if (!await page.locator('#audio-now').isVisible()) problems.push('Web audio: the audio path did not hold its place while reading');
    if (await page.locator('#audio-path li:not(.pending)').count()) problems.push('Web audio: receiver readings showed before the response');
    if (await page.evaluate(() => {
      const now = document.getElementById('audio-now'), settings = document.getElementById('audio-settings');
      return !(now.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING);
    })) problems.push('Web audio: the audio path is not above the sound settings');
    await releaseRead();
    await page.waitForFunction(() => audioState);
    const outputDetail = page.locator('#audio-path li').filter({
      has: page.locator('.audio-label').filter({ hasText: /^Sound output$/ })
    }).locator('.prot-desc');
    const desktop = page.viewportSize();
    for (const viewport of [desktop, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      if (await outputDetail.count() !== 1 || !await outputDetail.evaluate(el => {
        const value = el.previousElementSibling;
        return el.textContent === 'WOW Orchestra · PCM' && value.textContent === 'TV Speaker + HDMI ARC' &&
          el.getBoundingClientRect().top >= value.getBoundingClientRect().bottom;
      })) problems.push('Web audio: WOW Orchestra was missing from the sound output detail at width ' + viewport.width);
    }
    await page.setViewportSize(desktop);
    if (await page.locator('#audio-settings').getByText('WOW Orchestra', { exact: true }).count())
      problems.push('Web audio: WOW Orchestra is duplicated in settings');
    if (!await page.locator('#audio-forwarding').evaluate(el => el.hidden)) problems.push('Web audio: a TV with no forwarding helper shows the override');
    output.wowcastConnection = { detail: 'Connecting to LG WOWCAST…' };
    await page.evaluate(() => loadAudio(true));
    if (await wowcastNote.innerText() !== output.wowcastConnection.detail ||
        await combined.inputValue() !== output.value || !await wowcast.isDisabled())
      problems.push('Web audio: WOWCAST should show connection progress and keep the reported output selected');
    delete output.wowcastConnection;
    delete output.badge;
    state.override = offered;
    await page.goto(base + '/?tab=audio');
    await page.waitForFunction(() => audioState && audioState.override.running);
    if (!await page.locator('#audio-settings [data-lgs]').count()) problems.push('Audio tab: LG sound settings missing');
    if (await outputDetail.textContent() !== 'PCM') problems.push('Web audio: WOW Orchestra shown for regular combined output');
    if (!/HDMI channel information[\s\S]*6 channels/.test(await page.locator('#audio-path').textContent()))
      problems.push('Web audio: source channel metadata missing');
    // The readings, refresh button and override are folded below the settings.
    await page.locator('#audio-more > summary').click();
    await page.locator('#audio-override').click();
    await page.waitForFunction(() => !audioChanging);
    if (JSON.stringify(writes) !== '[{"enabled":false}]')
      problems.push('Audio override: a running helper without its startup marker did not offer immediate disable');
    await page.waitForFunction(() => !document.querySelector('#audio-refresh').disabled);
    const pendingRead = new Promise(resolve => { readHeld = resolve; });
    holdRead = true;
    const pendingLoad = page.evaluate(() => loadAudio(true));
    await pendingRead;
    await page.locator('#audio-override').click();
    if (writes.length !== 1) problems.push('Web audio: enabled without a second press');
    await page.locator('#audio-override').click();
    await page.waitForFunction(() => audioState.override.enabled && !audioChanging);
    await releaseRead();
    await pendingLoad;
    await page.waitForFunction(() => !document.querySelector('#audio-refresh').disabled);
    if (await page.locator('#audio-override').getAttribute('aria-pressed') !== 'true')
      problems.push('Web audio: a late read replaced a completed override change');
    failed = true;
    await page.locator('#audio-refresh').click();
    await page.waitForFunction(() => !document.querySelector('#audio-error').hidden);
    if (!await page.locator('#audio-override').isDisabled() || await page.locator('#audio-readings').isVisible() ||
        !(await page.locator('#audio-settings :enabled').count())) problems.push('Web audio: failed diagnostics blocked the independent sound settings');
    failed = false;
    await page.locator('#audio-refresh').click();
    await page.waitForFunction(() => document.querySelector('#audio-error').hidden);
    if (!await page.locator('#audio-readings').isVisible() || await page.locator('#audio-override').isDisabled())
      problems.push('Web audio: controls did not recover after a failed read');
  } catch (e) { problems.push('Web audio: ' + e.message); }
  await page.close();
}

// Issue #1984: the Audio tab's 8 s poll redrew the settings and readings even
// when nothing had changed, moving the page under the pointer so a click aimed
// at one setting landed on another.
async function visitAudioPollStill(browser, base, problems) {
  const page = await browser.newPage();
  const fail = msg => problems.push('Audio poll: ' + msg);
  page.on('pageerror', e => fail(e.message));
  try {
    await page.setViewportSize({ width: 1000, height: 500 });
    const state = await page.request.get(base + '/api/audio?with=settings').then(r => r.json());
    await page.route('**/api/audio*', route => route.request().method() === 'POST'
      ? route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, status: state }) })
      : route.fulfill({ contentType: 'application/json', body: JSON.stringify(state) }));
    await page.goto(base + '/?tab=audio');
    await page.waitForFunction(() => audioState && document.querySelectorAll('#audio-settings [data-lgs]').length);
    // The fake TV reports nothing of its formats or receiver, so that section is hidden until it does.
    if (await page.locator('#audio-more').isVisible()) fail('the receiver section shows on a TV that reports nothing for it');
    state.tv.dtsDecoder = true;
    await page.evaluate(() => loadAudio(true));
    const choice = (state.lgSettings || []).find(r => r.section === 'sound' && r.type === 'choice' && r.active !== false &&
      r.choices && r.choices.length > 1);
    if (!choice) return fail('the fake TV reports no sound setting with a choice to change');
    // Scroll to the receiver section below the settings, then poll.
    const mark = () => page.evaluate(() => {
      document.querySelector('#audio-settings [data-lgs]').dataset.still = '1';
      for (const id of ['audio-path', 'audio-formats', 'audio-playback']) if (q(id).firstElementChild) q(id).firstElementChild.dataset.still = '1';
    });
    const kept = id => page.evaluate(id => !!document.querySelector('#' + id + ' [data-still]'), id);
    const poll = () => page.evaluate(() => loadAudio(true));
    await page.locator('#audio-more').scrollIntoViewIfNeeded();
    const y = await page.evaluate(() => window.scrollY);
    if (!(y > 0)) fail('the Audio tab is not tall enough to scroll at 1000x500');
    await mark();
    await poll();
    for (const id of ['audio-settings', 'audio-path', 'audio-formats', 'audio-playback'])
      if (!await kept(id)) fail('a poll with nothing new redrew #' + id);
    if (await page.evaluate(() => window.scrollY) !== y) fail('a poll with nothing new moved the page');
    // A changed setting is drawn, and the page stays where it was.
    const other = choice.choices.find(c => c.value !== choice.value).value;
    choice.value = other;
    await poll();
    const shown = await page.locator('#audio-settings select[data-lgs="' + choice.id + '"]').inputValue();
    if (shown !== other) fail('a poll did not show a changed setting');
    if (await page.evaluate(() => window.scrollY) !== y) fail('a poll that redrew the settings moved the page');
    // A list with focus is left alone until it loses it.
    await page.locator('#audio-settings select[data-lgs="' + choice.id + '"]').focus();
    await mark();
    choice.value = choice.choices.find(c => c.value !== other).value;
    await poll();
    if (!await kept('audio-settings')) fail('a poll redrew the settings under a focused list');
    await page.evaluate(() => document.activeElement.blur());
    await poll();
    if (await kept('audio-settings')) fail('the settings stayed stale after the focused list lost focus');
  } catch (e) { fail(e.message); }
  await page.close();
}

async function visitHomeReadiness(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Home readiness: ' + e.message));
  let failed = true, release = null, beats = 0, escapes = 0;
  await page.route('**/api/home/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/beat')) beats++;
    if (pathname.endsWith('/open')) escapes++;
    if (pathname.endsWith('/catalogue')) {
      if (failed) return route.fulfill({ status: 503, body: '{}' });
      await new Promise(resolve => { release = resolve; });
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, apps: [], devices: [], channels: [],
        order: { app: ['lg-home'], dev: [], ch: [] }, sources: { channels: 0 },
        layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, order: { app: [], dev: [], ch: [] },
          channels: [], hintSeen: true, searchHintSeen: true } }) });
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, build: 'one', kind: null }) });
  });
  try {
    await page.clock.install();
    await page.goto(base + '/assets/home.html');
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowDown');
    if (!escapes) problems.push('Home readiness: failed first catalogue did not ask for LG Home');
    if (beats) problems.push('Home readiness: unusable view sent a healthy heartbeat');
    failed = false;
    await page.reload();
    await page.waitForTimeout(100);
    await page.clock.fastForward(6500);
    if (beats) problems.push('Home readiness: heartbeat preceded initial rendering');
    release();
    await page.waitForSelector('.tile');
    await page.waitForTimeout(100);
    if (beats !== 1) problems.push('Home readiness: delayed first render did not immediately send a heartbeat');
  } finally { await page.close(); }
}

// The key that ends the screen saver reaches Home before its heartbeat hears
// the screen saver has gone: it only wakes the screen. Back then opened Recents.
async function visitHomeSaverWake(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home saver wake: ' + e.message));
  let saver = true, beats = 0, catalogues = 0, programmes = 0;
  const reply = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/now') programmes++;
    if (pathname === '/api/home/catalogue') {
      catalogues++;
      return reply(route, {
        ok: true, apps: [], devices: [], channels: [], sources: {}, order: { app: ['lg-home'], dev: [], ch: [] },
        layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true }
      });
    }
    if (pathname === '/api/home/beat') { beats++; return reply(route, { ok: true, covered: saver, saver, build: 'one' }); }
    if (pathname === '/api/home/switcher') return reply(route, { ok: true, cards: [] });
    return reply(route, { ok: true, kind: null, build: 'one' });
  });
  const back = () => page.evaluate(() => {
    for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461 }));
  });
  try {
    await page.clock.install();
    const onNow = () => page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/now');
    const first = onNow();
    await page.goto(base + '/assets/home.html');
    await first;
    await page.waitForSelector('#rows .tile');
    await page.waitForFunction(() => document.documentElement.classList.contains('resting'));
    const before = await page.locator('#hm').textContent();
    const nextBeat = page.waitForResponse('**/api/home/beat');
    await page.clock.fastForward(5 * 60000);
    await nextBeat;
    if (await page.locator('#hm').textContent() === before) problems.push('Home saver wake: the clock stopped under the screen saver');
    if (catalogues !== 1 || programmes !== 1) problems.push('Home saver wake: Home kept polling under the screen saver');
    const resumed = onNow();
    saver = false;
    const heard = beats;
    await back();
    await waitUntil(page, () => beats > heard, 300);
    if (beats === heard) problems.push('Home saver wake: the waking key did not ask at once whether the screen saver had gone');
    await page.waitForFunction(() => !document.documentElement.classList.contains('resting'));
    await resumed;
    if (catalogues !== 2 || programmes !== 2) problems.push('Home saver wake: missed refreshes did not resume once');
    if (await page.locator('#stage.recents').count()) problems.push('Home saver wake: Back ending the screen saver opened Recents');
    await back();
    try { await page.waitForSelector('#stage.recents', { timeout: 5000 }); }
    catch (e) { problems.push('Home saver wake: Back after the screen saver did not open Recents'); }
  } finally { await page.close(); }
}

// App icons that fill the tile: edge to edge in each look, in a row no taller than before.
async function visitHomeFillIcons(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home icons: ' + e.message));
  let look = {};
  const icon = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'><rect width='80' height='80' fill='#2f6f8f'/></svg>";
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/icon') return route.fulfill({ contentType: 'image/svg+xml', body: icon });
    const body = pathname === '/api/home/catalogue' ? {
      ok: true, apps: ['a', 'b', 'c'].map(id => ({ id, title: 'App ' + id, icon: id === 'c' ? null : '/api/home/icon?id=' + id })), devices: [], channels: [], sources: {},
      order: { app: ['a', 'b', 'c'], dev: [], ch: [] },
      layout: Object.assign({ rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true }, look)
    } : { ok: true, covered: false, kind: null, build: 'one' };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  const measure = async layout => {
    look = layout;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#stage .tile.app.focus');
    return page.evaluate(() => {
      const row = document.querySelector('#rows .row[data-key="app"]').offsetHeight;
      return { row, tiles: Array.from(document.querySelectorAll('#rows .tile.app')).map(t => {
        const i = t.querySelector('img,.mono');
        return { tile: t.clientWidth, w: i.offsetWidth, h: i.offsetHeight, top: i.offsetTop, left: i.offsetLeft,
          corners: getComputedStyle(t).borderRadius === getComputedStyle(i).borderRadius };
      }) };
    });
  };
  try {
    for (const base of [{}, { showAppLabels: false }, { view: 'alternative' }, { view: 'alternative', showAppLabels: false }, { iconShape: 'circle' }]) {
      const name = JSON.stringify(base), off = await measure(base), on = await measure(Object.assign({ appIconFill: true }, base));
      if (!off.tiles.every(t => t.left > 0)) problems.push('Home icons: ' + name + ' fills the tile with the switch off');
      if (on.tiles.length !== 3 || !on.tiles.every(t => t.w === t.tile && t.h === t.w && !t.top && !t.left)) problems.push('Home icons: ' + name + ' does not fill the tile: ' + JSON.stringify(on.tiles));
      // A shaped icon with its name under it sits in a tile of its own shape.
      if (!base.iconShape && !on.tiles.every(t => t.corners)) problems.push('Home icons: ' + name + ' has corners that differ from their tile, so the frame in focus does not follow them');
      if (on.row > off.row + 6) problems.push('Home icons: ' + name + ' makes the row taller, ' + off.row + ' to ' + on.row);
    }
    await measure({ appIconFill: true, appCards: true });
    if (await page.locator('#stage.fill-icons').count()) problems.push('Home icons: the switch changed apps shown as cards');
  } finally { await page.close(); }
}

// Under the screen saver Home is covered, not hidden, and the pulse on the app
// in focus kept the page drawing: it stops with the rest, in each look it has.
async function visitHomePulseRests(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home pulse: ' + e.message));
  let look = {};
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    const body = pathname === '/api/home/catalogue' ? {
      ok: true, apps: [{ id: 'app0', title: 'App 0' }], devices: [], channels: [], sources: {}, order: { app: ['app0'], dev: [], ch: [] },
      layout: Object.assign({ rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true,
        searchHintSeen: true, focusPulse: true }, look)
    } : { ok: true, covered: false, kind: null, build: 'one' };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  const looks = [
    { name: 'a square tile', layout: {}, pulse: 'tilePulse' },
    { name: 'a card', layout: { appCards: true }, pulse: 'cardPulse' },
    { name: 'a shaped tile without its name', layout: { iconShape: 'circle', showAppLabels: false }, pulse: 'ringPulse' },
    { name: 'the Alternative View', layout: { view: 'alternative' }, pulse: 'ringPulse' },
    { name: 'an icon that fills its tile in the Alternative View', layout: { view: 'alternative', appIconFill: true }, pulse: 'wideRingPulse' }
  ];
  try {
    for (const { name, layout, pulse } of looks) {
      look = layout;
      await page.goto(base + '/assets/home.html');
      await page.waitForSelector('#stage.pulse .tile.app.focus');
      // In one step, so no heartbeat comes between.
      const seen = await page.evaluate(() => {
        const tile = document.querySelector('#stage .tile.app.focus'), card = tile.querySelector('.card');
        const running = () => [getComputedStyle(tile).animationName].concat(card ? getComputedStyle(card, ':after').animationName : [])
          .filter(n => n !== 'none').join();
        const root = document.documentElement.classList;
        const before = running();
        root.add('resting');
        const covered = running();
        root.remove('resting');
        return { before, covered, after: running() };
      });
      if (seen.before !== pulse || seen.after !== pulse) problems.push('Home pulse: ' + name + ' in focus did not pulse: ' + JSON.stringify(seen));
      if (seen.covered) problems.push('Home pulse: ' + name + ' went on pulsing under the screen saver (' + seen.covered + ')');
    }
  } finally { await page.close(); }
}

// Under the screen saver Home is covered, not hidden: the news line scrolling
// along the bottom stops with the rest, and goes on from there after it.
async function visitHomeNewsRests(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home news rest: ' + e.message));
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    const body = pathname === '/api/home/catalogue' ? {
      ok: true, apps: [], devices: [], channels: [], sources: {}, order: { app: ['lg-home'], dev: [], ch: [] },
      layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true,
        newsStyle: 'scroll' }
    } : { ok: true, covered: false, kind: null, build: 'one', news: [{ source: 'Source', title: 'Headline' }] };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#news:not(.none) #newsRun span');
    // In one step, so no heartbeat comes between.
    const seen = await page.evaluate(() => {
      const state = () => getComputedStyle(document.getElementById('newsRun')).animationPlayState;
      const root = document.documentElement.classList;
      const before = state();
      root.add('resting');
      const covered = state();
      root.remove('resting');
      return { before, covered, after: state() };
    });
    if (seen.before !== 'running' || seen.after !== 'running') problems.push('Home news rest: the line did not scroll: ' + JSON.stringify(seen));
    if (seen.covered !== 'paused') problems.push('Home news rest: the line went on scrolling under the screen saver');
  } finally { await page.close(); }
}

// Back on Home offers the channel just left as the first card; OK plays it in Home, not as an app.
async function visitHomeRecentsChannel(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home last channel: ' + e.message));
  const cards = [{ id: 'channel', channel: 'pl:c1', name: 'News HD', icon: '', last: 'Last watched', canClose: false },
    { id: 'first', name: 'First', canClose: true }];
  const asked = [];
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const body = url.pathname === '/api/home/catalogue' ? { ok: true, apps: [], devices: [], channels: [], sources: {},
      order: { app: ['lg-home'], dev: [], ch: [] },
      layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true } } :
      { ok: true, cards, closeAll: 'Close all', close: 'Close' };
    if (url.pathname === '/api/home/switcher') asked.push(url.search);
    if (url.pathname === '/api/home/open') asked.push('open ' + route.request().postData());
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#rows .tile');
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461 }));
    });
    await page.waitForSelector('#stage.recents');
    await page.locator('.sc.picked .sc-last').waitFor();
    if (await page.locator('.sc.picked .sc-name').textContent() !== 'News HD') problems.push('Home last channel: not picked first');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.sc'));
    if (!/home=1/.test(asked[0] || '')) problems.push('Home last channel: Home asked without saying so: ' + asked[0]);
    if (asked.some(a => /^open .*"(app|dev)"/.test(a))) problems.push('Home last channel: opened as an app: ' + asked);
  } catch (e) {
    problems.push('Home last channel: ' + e.message);
  } finally { await page.close(); }
}

// Switched off, Back on Home opens nothing and asks for nothing.
async function visitHomeRecentsOff(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home switcher off: ' + e.message));
  let asked = 0;
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/switcher' || pathname === '/api/home/open') asked++;
    const body = pathname === '/api/home/catalogue' ? { ok: true, apps: [{ id: 'one', title: 'One' }], devices: [], channels: [], sources: {},
      order: { app: ['one', 'lg-home'], dev: [], ch: [] },
      layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true,
        backAction: 'none' } } : { ok: true, cards: [{ id: 'one', name: 'One' }] };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#rows .tile');
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461 }));
    });
    await page.waitForTimeout(500);
    if (asked || await page.locator('#stage.recents').count()) problems.push('Home switcher off: Back still opened it');
  } catch (e) {
    problems.push('Home switcher off: ' + e.message);
  } finally { await page.close(); }
}

async function visitHomeBackToLast(browser, base, problems) {
  for (const backAsk of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const fail = what => problems.push('Home Back ' + (backAsk ? 'with Ask first' : 'straight to last') + ': ' + what);
    page.on('pageerror', e => fail(e.message));
    const target = { id: 'com.webos.app.hdmi1', name: 'Console', deviceId: 'hdmi1', input: true, port: 1 };
    const backTo = 'Back to Console';
    const opened = [];
    const isOpen = r => new URL(r.url()).pathname === '/api/home/open';
    await page.route('**/api/home/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/api/home/catalogue') return route.fulfill({ json: {
        ok: true, apps: [], devices: [], channels: [], sources: {}, order: { app: ['lg-home'], dev: [], ch: [] },
        layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [],
          hintSeen: true, searchHintSeen: true, backAction: 'last', backAsk, switcherInputs: false }
      } });
      if (pathname === '/api/home/switcher') return route.fulfill({ json: {
        ok: true, cards: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }], target, backTo, title: 'App switcher'
      } });
      if (pathname === '/api/home/open') opened.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, kind: null, build: 'one' } });
    });
    const back = () => page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461 }));
    });
    try {
      await page.goto(base + '/assets/home.html');
      await page.waitForSelector('#rows .tile');
      const ask = async () => {
        await back();
        await page.waitForSelector('#stage.recents #switcher.visible');
        const cards = page.locator('#switchRow .sc');
        if (await cards.count() !== 1 || await cards.first().locator('.sc-name').textContent() !== target.name) fail('wrong confirmation card');
        if (await page.locator('#switchLabel').textContent() !== backTo) fail('wrong confirmation title');
        if (opened.length) fail('opened before confirmation');
      };
      if (backAsk) {
        for (const cancel of [() => page.keyboard.press('Escape'), back]) {
          await ask();
          await cancel();
          await page.waitForSelector('#stage.recents', { state: 'hidden' });
          if (opened.length) fail('opened on cancellation');
        }
        await ask();
      }
      const launched = page.waitForResponse(isOpen);
      if (backAsk) await page.keyboard.press('Enter');
      else await back();
      await launched;
      if (!backAsk && await page.locator('#switcher').count()) fail('showed the switcher');
      if (JSON.stringify(opened) !== '[{"kind":"dev","id":"hdmi1"}]') fail('opened ' + JSON.stringify(opened));
    } catch (e) {
      fail(e.message);
    } finally { await page.close(); }
  }
}

async function visitHomeRecents(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home recents: ' + e.message));
  let apps = [{ id: 'first', name: 'First', canClose: true }, { id: 'second', name: 'Second', canClose: true },
    { id: 'hdmi', name: 'HDMI', input: true, deviceId: 'hdmi1' }];
  let bulk;
  let posts = 0, fail = false, hold = false, release = null;
  const reply = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/home/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/catalogue') return reply(route, {
      ok: true, apps: [], devices: [], channels: [], sources: {}, order: { app: ['lg-home'], dev: [], ch: [] },
      layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true }
    });
    if (pathname === '/api/home/switcher' || pathname === '/api/home/switcher/close' || pathname === '/api/home/open') {
      if (route.request().method() === 'POST') {
        posts++;
        if (fail) return reply(route, { ok: false }, 400);
        const body = route.request().postDataJSON();
        bulk = body.ids;
        apps = apps.filter(a => a.id !== body.id);
      } else if (hold) await new Promise(resolve => { release = resolve; });
      return reply(route, { ok: true, cards: apps, closeAll: 'Close all', close: 'Close' });
    }
    return reply(route, { ok: true, kind: null, build: 'one' });
  });
  async function back() {
    await page.evaluate(() => {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461 }));
    });
  }
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('#rows .tile');
    await back();
    await page.waitForSelector('#stage.recents');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.waitForTimeout(150);
    if (posts) problems.push('Home recents: held OK acted before release');
    await page.keyboard.up('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#switchRow .sc').length === 2);
    if (posts !== 1) problems.push('Home recents: held OK closed more than one card');
    fail = true;
    await page.keyboard.press('Enter');
    await page.waitForSelector('#toast.show');
    const visibleError = await page.evaluate(() => {
      const toast = document.getElementById('toast'), r = toast.getBoundingClientRect();
      return toast.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    if (!visibleError) problems.push('Home recents: the panel covered its close error');
    fail = false;
    await page.keyboard.press('ArrowUp');
    await page.waitForSelector('#switchAll.picked');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#switcher', { state: 'hidden' });
    if (JSON.stringify(bulk) !== '["second"]') problems.push('Home switcher: Close all included an input or missed an app');
    for (const cancel of ['back', 'relaunch']) {
      hold = true; release = null;
      await back();
      const deadline = Date.now() + 3000;
      while (!release && Date.now() < deadline) await page.waitForTimeout(20);
      if (!release) throw new Error('Home recents: no panel request to delay');
      if (cancel === 'back') await back();
      else await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
      const answered = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/switcher');
      hold = false; release();
      await answered;
      await page.waitForTimeout(100);
      if (await page.locator('#stage').evaluate(el => el.classList.contains('recents'))) {
        problems.push('Home recents: a late reply reopened the panel after ' + cancel);
      }
    }
  } finally { await page.close(); }
}

// webOS 2 to 4: Back closes Home for the input behind it, or opens the switcher
// where the TV would open Home again.
async function visitHomeBackLeaves(browser, base, problems) {
  for (const c of [
    { name: 'an input behind', answer: { ok: true, leave: true }, closes: true },
    { name: 'Home as the last input', answer: { ok: true, cards: [{ id: 'one', name: 'One' }] }, closes: false },
    { name: 'no answer', answer: null, closes: true }
  ]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.on('pageerror', e => problems.push('Home Back: ' + e.message));
    let asked = '';
    await page.addInitScript(() => { window.close = () => { window.__closed = true; }; });
    await page.route('**/api/home/**', route => {
      const url = new URL(route.request().url());
      const reply = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/api/home/catalogue') return reply({
        ok: true, supported: { ok: true, webos: '4.4.3', standalone: true },
        apps: [], devices: [], channels: [], sources: {}, order: { app: ['lg-home'], dev: [], ch: [] },
        layout: { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true }
      });
      if (url.pathname === '/api/home/switcher') {
        asked = url.searchParams.get('back');
        return c.answer ? reply(c.answer) : undefined;
      }
      return reply({ ok: true, kind: null, build: 'one' });
    });
    try {
      await page.goto(base + '/assets/home.html');
      await page.waitForSelector('#rows .tile');
      await page.evaluate(() => {
        for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461 }));
      });
      if (c.closes) await page.waitForFunction(() => window.__closed, null, { timeout: 5000 });
      else await page.waitForSelector('#stage.recents', { timeout: 5000 });
      // Past the wait for an answer, which must not close the open switcher.
      if (!c.closes) await page.waitForTimeout(1200);
      if (asked !== '1') problems.push('Home Back: did not ask whether to leave, with ' + c.name);
      if (!!(await page.evaluate(() => window.__closed)) !== c.closes) problems.push('Home Back: wrong with ' + c.name);
    } catch (e) { problems.push('Home Back: ' + c.name + ': ' + e.message); }
    finally { await page.close(); }
  }
}

// Search requests and launches through the real view, including delayed replies.
async function visitHomeSearch(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('Home search: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [],
    hintSeen: true, searchHintSeen: true, search: true };
  let pending, releaseOpen, searches = 0, launches = 0, sleeps = 0;
  await page.route('**/api/home/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/search') { searches++; pending = route; return; }
    if (pathname === '/api/home/search/open') { launches++; releaseOpen = () => route.fulfill({ json: { ok: true } }); return; }
    const body = pathname === '/api/home/catalogue'
      ? { ok: true, layout, apps: [], devices: [], channels: [], sources: { channels: 0 },
          order: { app: ['lg-home'], dev: [], ch: [] } }
      : { ok: true, build: 'one', sleeps };
    await route.fulfill({ json: body });
  });
  const result = title => ({ ok: true, elsewhere: 0,
    results: [{ id: title, title, kind: 'film', apps: [{ id: 'amazon', title: 'Prime Video' }] }] });
  const enterSearch = async () => {
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#stage.typing');
  };
  const query = async text => {
    pending = null;
    const sent = page.waitForRequest(r => new URL(r.url()).pathname === '/api/home/search');
    await page.locator('#query').fill(text);
    await sent;
    const deadline = Date.now() + 3000;
    while (!pending && Date.now() < deadline) await page.waitForTimeout(10);
    if (!pending) throw new Error('Home search: the request did not reach its handler');
  };
  const answer = async body => {
    const received = page.waitForResponse(r => new URL(r.url()).pathname === '/api/home/search');
    await pending.fulfill({ json: body });
    await received;
  };
  const back = () => page.evaluate(() => {
    for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461, bubbles: true }));
  });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    await enterSearch();
    await query('dune');
    await answer(result('Dune'));
    await page.waitForSelector('.hit');
    pending = null;
    await page.locator('#query').fill('alien');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    if (launches) throw new Error('Home search: a previous title opened during the typing delay');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('Looking for'));
    if (!pending) throw new Error('Home search: the changed query was not sent');
    if (await page.locator('.hit').count()) problems.push('Home search: previous titles remain selectable during a newer query');
    await answer(result('Alien'));
    await page.waitForSelector('.hit.on');
    if (await page.locator('.hit.on .ttl').textContent() !== 'Alien') problems.push('Home search: Enter did not focus the awaited results');
    await page.keyboard.press('ArrowUp');
    await query('retry');
    await answer({ ok: false });
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('did not answer'));
    pending = null;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    if (searches !== 4 || !pending) throw new Error('Home search: Enter did not retry the failed query');
    await answer(result('Retry'));
    await page.waitForSelector('.hit.on');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    if (launches !== 1) problems.push('Home search: repeated OK sent duplicate launches during detail lookup');
    await releaseOpen();
    await page.waitForTimeout(100);
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await page.waitForSelector('#stage.finding');
    if (await page.locator('#query').inputValue() !== 'retry') problems.push('Home search: return from a launched app lost the query');
    sleeps++;
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await page.waitForSelector('#stage:not(.finding)');
    await enterSearch();
    await query('late');
    await back();
    await answer(result('Late'));
    if (await page.locator('.hit').count()) problems.push('Home search: a late response repopulated a closed panel');
    layout.search = false;
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await page.waitForSelector('#stage.no-search');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    if (await page.locator('#stage.finding').count()) problems.push('Home search: the disabled rail opened the panel');
  } finally { await page.close(); }
}

// Search at the top (layout searchTop): in the middle and clear of the clock,
// reached with Up from the top row or Left, left with Down. The wheel stops at
// the rows, and without the setting Up does not reach Search.
async function visitHomeSearchTop(browser, base, problems) {
  const fail = what => problems.push('Home search at the top: ' + what);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  const layout = { rows: ['app', 'dev', 'ch'], hidden: { app: [], dev: [], ch: [] }, channels: [],
    hintSeen: true, search: true, searchTop: true, showClock: true };
  let saves = 0;
  await page.route('**/api/home/**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/home/layout') saves++;
    return route.fulfill({ json: pathname === '/api/home/catalogue'
      ? { ok: true, layout, apps: [], devices: [], channels: [], sources: { channels: 0 }, order: { app: ['lg-home'], dev: [], ch: [] } }
      : { ok: true, build: 'one' } });
  });
  const lit = () => page.locator('#rail.focus').count();
  const gap = () => page.evaluate(() => {
    const bar = document.getElementById('rail').getBoundingClientRect(), c = document.getElementById('when').getBoundingClientRect();
    return { middle: Math.abs((bar.left + bar.right) / 2 - 960) < 2, bottom: bar.bottom, clock: Math.round(c.top), clear: bar.right < c.left || bar.left > c.right || bar.bottom + 10 <= c.top };
  });
  try {
    for (const [view, clockPosition] of [['standard', 'auto'], ['standard', 'center'], ['alternative', 'center']]) {
      Object.assign(layout, { view, clockPosition });
      await page.goto(base + '/assets/home.html');
      await page.waitForSelector('#stage.search-top .tile');
      await page.evaluate(() => document.fonts.ready.then(() => 0));   // a fallback font's clock is taller
      const g = await gap();
      if (!g.middle || g.bottom > 62 || !g.clear) fail(view + ' view, clock ' + clockPosition + ': the bar is at ' + JSON.stringify(g));
    }
    if (saves) fail('the hint for Search on the left was shown');
    await page.keyboard.press('ArrowUp');
    if (!await lit()) fail('Up from the top row did not reach it');
    await page.keyboard.press('ArrowDown');
    if (await lit()) fail('Down did not go back to the row');
    await page.keyboard.press('ArrowLeft');
    if (!await lit()) fail('Left from the first tile did not reach it');
    await page.keyboard.press('ArrowRight');
    await page.mouse.move(960, 700);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(150);
    if (await lit()) fail('the wheel went past the top row');
    await page.locator('#rail').click();
    await page.waitForSelector('#stage.typing', { timeout: 3000 }).catch(() => fail('a click did not open the panel'));
    layout.searchTop = false;
    layout.searchHintSeen = true;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.tile');
    await page.keyboard.press('ArrowUp');
    if (await lit()) fail('Up reached Search on the left');
  } finally { await page.close(); }
}

/*
 * The TV app's tabs: Metrics last, and Updates, Settings and Screenshots as
 * pages of System. A page is entered with OK, keeps System marked, and is left
 * with Back, Left or its first row, to the row that opened it. The app opens on
 * the tab used last, which is what the installed app's own address asks for.
 */
async function visitTvPages(browser, base, problems) {
  const fail = what => problems.push('TV app pages: ' + what);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/update', route => route.fulfill({ json: { ok: true, installed: '1.0.0', latest: '1.1.0', available: true, state: 'idle', writable: false, whatsNew: [] } }));
  await page.route('**/api/screenshots', route => route.fulfill({ json: { ok: true, enabled: false, supported: true, here: true, writable: true, screenshots: [] } }));
  const now = () => page.evaluate(() => ({ key: T().key, on: Array.from(document.querySelectorAll('.tab.on')).map(x => x.textContent).join(),
    tabs: Array.from(document.querySelectorAll('.tab')).map(x => x.textContent), row: rows[sel] ? rows[sel].label : '', first: rows[0] ? rows[0].label : '' }));
  try {
    await page.goto(base + '/assets/dashboard.html?tab=options');
    await page.locator('#rows .val').getByText('v1.1.0 available', { exact: true }).waitFor({ timeout: 5000 }).catch(() => fail('a new version is not shown on System'));
    let s = await now();
    if (s.tabs[0] !== 'Apps' || s.tabs.slice(-2).join() !== 'System,Metrics') fail('the tabs are ' + s.tabs.join());
    if (s.tabs.some(x => ['Updates', 'Settings', 'Screenshots'].includes(x))) fail('a page of System is still a tab: ' + s.tabs.join());
    if (s.row !== 'Updates') fail('System opens on ' + s.row);
    const leave = { back: 'Updates', ArrowLeft: 'Settings', first: 'Screenshots' }, keys = { Updates: 'update', Settings: 'settings', Screenshots: 'screenshots' };
    for (const how of Object.keys(leave)) {
      const name = leave[how];
      await page.keyboard.press('Enter');
      await page.waitForFunction(key => T().key === key && rows.length > 1, keys[name]).catch(() => fail('OK on ' + name + ' did not open it'));
      s = await now();
      if (s.on !== 'System' || s.first !== '‹ System' || s.row === s.first) fail(name + ' shows ' + JSON.stringify(s));
      await page.keyboard.press('ArrowRight');
      if ((await now()).key !== keys[name]) fail('Right left ' + name);
      if (how === 'back') await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'GoBack', bubbles: true })));
      else if (how === 'first') { await page.evaluate(() => { sel = 0; render(); }); await page.keyboard.press('Enter'); } else await page.keyboard.press(how);
      s = await now();
      if (s.key !== 'options' || s.row !== name) fail('leaving ' + name + ' went to ' + JSON.stringify([s.key, s.row]));
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('ArrowRight');
    if ((await now()).key !== 'system') fail('Right from System went to ' + (await now()).key);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    const last = (await now()).key;
    await page.goto(base + '/assets/dashboard.html?tab=system&t=1');
    await page.waitForSelector('#rows .row');
    if (last === 'options' || (await now()).key !== last) fail('left on ' + last + ', opened again on ' + (await now()).key);
  } finally { await page.close(); }
}

async function visitTvDashboard(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.addInitScript(() => localStorage.setItem('tvTab', 'system'));   // Metrics, a list longer than the screen
  page.on('pageerror', e => problems.push('TV dashboard: ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) {
      problems.push('TV dashboard: console: ' + m.text());
    }
  });

  try {
    await page.goto(base + '/assets/dashboard.html', { waitUntil: 'load' });
    await page.waitForSelector('#rows .row');
    await page.waitForTimeout(100);

    // Two-column layout geometry check
    const layout = await page.evaluate(() => {
      const main = document.getElementById('main').getBoundingClientRect();
      const list = document.getElementById('list').getBoundingClientRect();
      const hint = document.getElementById('hint').getBoundingClientRect();
      const sel = document.querySelector('.row.sel');
      return {
        main: { w: main.width, h: main.height },
        list: { left: list.left, right: list.right, w: list.width, h: list.height },
        hint: { left: hint.left, right: hint.right, w: hint.width, h: hint.height },
        hasSel: !!sel,
        selLabel: sel ? (sel.querySelector('.lbl') ? sel.querySelector('.lbl').textContent.trim() : '') : ''
      };
    });

    if (layout.main.w <= 0 || layout.main.h <= 0) {
      problems.push('TV dashboard: #main has 0 dimensions (' + layout.main.w + 'x' + layout.main.h + ')');
    }
    if (layout.list.w <= 0 || layout.list.h <= 0) {
      problems.push('TV dashboard: #list column has 0 dimensions (' + layout.list.w + 'x' + layout.list.h + ')');
    }
    if (layout.hint.w <= 0 || layout.hint.h <= 0) {
      problems.push('TV dashboard: #hint column has 0 dimensions (' + layout.hint.w + 'x' + layout.hint.h + ')');
    }
    if (layout.hint.left < layout.list.right - 1) {
      problems.push('TV dashboard: #hint is not to the right of #list (hint left: ' + layout.hint.left + ', list right: ' + layout.list.right + ')');
    }
    if (!layout.hasSel) {
      problems.push('TV dashboard: no row is selected initially');
    }

    // Remote D-pad navigation: ArrowDown / ArrowUp moves selection and updates hint
    const initialTitle = await page.evaluate(() => document.getElementById('hintTitle').textContent.trim());
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(50);
    const secondTitle = await page.evaluate(() => document.getElementById('hintTitle').textContent.trim());
    if (!secondTitle || secondTitle === initialTitle) {
      problems.push('TV dashboard: ArrowDown did not update selected row hint title');
    }

    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(50);
    const restoredTitle = await page.evaluate(() => document.getElementById('hintTitle').textContent.trim());
    if (restoredTitle !== initialTitle) {
      problems.push('TV dashboard: ArrowUp did not restore initial row selection');
    }

    // PageDown / ChannelDown jumps multiple rows
    await page.keyboard.press('PageDown');
    await page.waitForTimeout(50);
    const pagedTitle = await page.evaluate(() => document.getElementById('hintTitle').textContent.trim());
    if (pagedTitle === initialTitle || pagedTitle === secondTitle) {
      problems.push('TV dashboard: PageDown did not jump selection forward');
    }

    // Repeated ArrowDown triggers translateY scroll and illuminates moreUp
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(20);
    }
    const scrollState = await page.evaluate(() => {
      const rows = document.getElementById('rows');
      const tr = rows.style.transform || rows.style.webkitTransform || '';
      const moreUp = document.getElementById('moreUp').classList.contains('on');
      return { transform: tr, moreUp };
    });
    if (!/translateY\(-/.test(scrollState.transform)) {
      problems.push('TV dashboard: scrolling down list did not apply negative translateY: ' + scrollState.transform);
    }
    if (!scrollState.moreUp) {
      problems.push('TV dashboard: scrolling down list did not illuminate moreUp arrow');
    }

    // Remote navigation: ArrowLeft / ArrowRight switches tabs, from Metrics at the end
    const initialTab = await page.evaluate(() => {
      const on = document.querySelector('.tab.on');
      return on ? on.textContent.trim() : '';
    });
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(100);
    const nextTab = await page.evaluate(() => {
      const on = document.querySelector('.tab.on');
      return on ? on.textContent.trim() : '';
    });
    if (!nextTab || nextTab === initialTab) {
      problems.push('TV dashboard: ArrowLeft did not switch tabs (stayed on ' + initialTab + ')');
    }

    // Verify two columns still intact after tab switch
    const newTabListHeight = await page.evaluate(() => document.getElementById('list').getBoundingClientRect().height);
    if (newTabListHeight <= 0) {
      problems.push('TV dashboard: #list collapsed to 0 height after switching tabs to ' + nextTab);
    }

    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(100);
    const backTab = await page.evaluate(() => {
      const on = document.querySelector('.tab.on');
      return on ? on.textContent.trim() : '';
    });
    if (backTab !== initialTab) {
      problems.push('TV dashboard: ArrowRight did not return to ' + initialTab + ' (on ' + backTab + ')');
    }
  } finally {
    await page.close();
  }
}

// With settings the server could not load, the TV app says so on every tab, names the file and still fits its rows.
async function visitTvConfigNote(browser, base, problems) {
  const fail = m => problems.push('TV dashboard: settings notice: ' + m);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  let unreadable = null;
  await page.route('**/api/caps', async route => {
    const caps = await (await route.fetch()).json();
    if (unreadable) caps.configUnreadable = unreadable;
    await route.fulfill({ json: caps });
  });
  try {
    await page.goto(base + '/assets/dashboard.html');
    await page.waitForSelector('#rows .row');
    if (await page.locator('#config-note').isVisible()) fail('shown with settings that loaded');
    unreadable = '/var/lib/tvweb/config.json';
    for (const lang of ['en', 'de']) {
      await page.goto(base + '/assets/dashboard.html?lang=' + lang);
      await page.waitForSelector('#rows .row');
      await page.waitForSelector('#config-note:not([hidden])');
      const at = await page.evaluate(() => {
        const box = id => document.getElementById(id).getBoundingClientRect();
        const note = document.getElementById('config-note');
        return { text: note.textContent, size: parseFloat(getComputedStyle(note).fontSize), wide: note.scrollWidth > note.clientWidth,
          top: box('config-note').top, bottom: box('config-note').bottom, clock: box('top').bottom, tabs: box('tabs').top, list: box('list').height };
      });
      if (at.text.indexOf(unreadable) === -1) fail('the file is not named: ' + at.text);
      if (at.wide || at.size < 20 || at.top < at.clock || at.bottom > at.tabs || at.list < 400) fail('it does not fit: ' + JSON.stringify(at));
    }
  } finally {
    await page.close();
  }
}

// The TV app's Language list on its Settings page, by remote keys alone (#1717).
async function visitTvLanguage(browser, base, problems) {
  const fail = what => problems.push('TV app language: ' + what);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/setup', async route => {
    const setup = await (await route.fetch()).json();
    await route.fulfill({ json: Object.assign(setup, { ok: true, writable: true }) });
  });
  let chosen = '', posted = null;
  await page.route('**/assets/i18n.js', async route => {
    const script = await (await route.fetch()).text();
    await route.fulfill({ contentType: 'application/javascript', body: 'var GLASSHOUSE_LANG = ' + JSON.stringify(chosen) + ';\n' + script.replace(/^var GLASSHOUSE_LANG.*\n/, '') });
  });
  await page.route('**/api/control', route => {
    const body = route.request().postDataJSON();
    if (body.action !== 'tvLanguage') return route.fallback();
    posted = chosen = body.value;
    return route.fulfill({ json: { ok: true } });
  });
  const open = async () => {
    await page.waitForFunction(() => window.T && T().key === 'settings' && rows.some(r => r.key === 'language'));
    await page.evaluate(() => { sel = rows.findIndex(r => r.key === 'language'); render(); });
    const shown = await page.locator('#rows .row.sel .val').textContent();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => sub === 'language');
    return shown;
  };
  const pick = async (key, lang) => {
    const at = await page.evaluate(k => rows.findIndex(r => r.key === k) - sel, key);
    for (let i = 0; i < Math.abs(at); i++) await page.keyboard.press(at > 0 ? 'ArrowDown' : 'ArrowUp');
    await page.waitForTimeout(400);    // the list glides to the row
    const seen = await page.evaluate(() => {
      const row = document.querySelector('#rows .row.sel').getBoundingClientRect(), list = document.getElementById('list').getBoundingClientRect();
      return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
    });
    if (!seen) fail(key + ' is out of sight when chosen');
    await page.keyboard.press('Enter');
    await page.waitForFunction(l => window.I18N && I18N.lang() === l, lang).catch(() => fail('the page did not load again in ' + lang));
  };
  try {
    await page.goto(base + '/assets/dashboard.html?tab=settings');
    if (await open() !== 'Same as the TV') fail('the row does not say it follows the TV');
    const list = await page.evaluate(() => rows.filter(r => !r.head).map(r => r.label));
    if (list.length !== 21 || !list.includes('Français') || !list.includes('English') || !list.includes('Deutsch')) fail('the list is ' + list.join());
    await pick('fr', 'fr');
    if (posted !== 'fr') fail('French was saved as ' + posted);
    if (await open() !== 'Français') fail('the row does not name French');
    if (await page.evaluate(() => rows[sel].key) !== 'fr') fail('the list does not open on the language in use');
    await pick('auto', 'en');
    if (posted !== '') fail('the TV’s own was saved as ' + posted);
  } finally {
    await page.close();
  }
}

async function visitTvAudio(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('TV audio: ' + e.message));
  const state = await page.request.get(base + '/api/audio?with=settings').then(r => r.json());
  const output = state.lgSettings.find(row => row.id === 'soundOutput');
  output.value = 'tv_speaker_wow_cast';
  output.badge = 'WOW Orchestra';
  output.choices = [{ value: output.value, label: 'TV Speaker + WOWCAST' }, { value: 'tv_speaker', label: 'TV Speaker' }];
  const mode = { id: 'soundMode', section: 'sound', title: 'Sound mode', type: 'choice', value: 'standard',
    choices: [{ value: 'standard', label: 'Standard' }, { value: 'movie', label: 'Cinema' },
      { value: 'music', label: 'Music' }, { value: 'aiSound_soundbar', label: 'AI Sound Pro', active: false }] };
  state.lgSettings = state.lgSettings.filter(row => row.id !== mode.id).concat(mode);
  const posts = [], outputWrites = [], modeWrites = [];
  let refuseMode = false;
  await page.route('**/api/control', route => {
    const body = route.request().postDataJSON();
    if (body.action !== 'lgSetting') return route.fallback();
    if (body.value.id === output.id) {
      outputWrites.push(body.value.value);
      output.value = body.value.value;
      output.badge = output.value === 'tv_speaker_external_arc' ? 'WOW Orchestra' : undefined;
    } else if (body.value.id === mode.id) {
      modeWrites.push(body.value.value);
      if (refuseMode) return route.fulfill({ json: { ok: false, error: 'Mode unavailable' } });
      mode.value = body.value.value;
    } else return route.fallback();
    return route.fulfill({ json: { ok: true } });
  });
  state.live.hdmi = { channels: 6, channelAllocation: 11, sampleRate: null };
  let failed = false;
  await page.route('**/api/audio*', async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      state.override.enabled = state.override.running = body.enabled;
      state.override.canDisable = body.enabled;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, status: state }) });
    }
    return route.fulfill({ status: failed ? 503 : 200, contentType: 'application/json',
      body: JSON.stringify(failed ? { ok: false, error: 'Audio service unavailable' } : state) });
  });
  const selected = () => page.locator('#rows .row.sel .lbl').textContent();
  const forwarding = () => page.locator('#rows .row').filter({ has: page.locator('.bdg') });
  const forwardingSays = word => page.waitForFunction(w => document.querySelector('.bdg').parentNode.parentNode.textContent.indexOf(w) !== -1, word);
  async function open() {
    await page.goto(base + '/assets/dashboard.html?tab=audio');
    await page.waitForSelector(failed ? '#rows .row:has-text("Audio readings unavailable")' : state.override.offered ? '#rows .bdg' : '#rows .row');
  }
  try {
    await page.clock.install();
    await open();
    if (await selected() !== 'Sound output') problems.push('TV audio: did not open on the Sound settings');
    const value = page.locator('#rows .row.sel .val');
    if (await value.locator('.value-badge').count() !== 1 || await value.textContent() !== 'WOW Orchestra TV Speaker + WOWCAST')
      problems.push('TV audio: WOW Orchestra badge did not appear beside the output without a TV speaker switch');
    if (await page.locator('#rows .row').filter({ hasText: /HDMI channel information|Return channel|TV playback/ }).count())
      problems.push('TV audio: lists readings, which only the web dashboard does');
    if (await forwarding().count() || await page.locator('#rows .row').filter({ hasText: 'DTS forwarding' }).count())
      problems.push('TV audio: a TV with no forwarding helper shows the override');
    delete output.badge;
    output.value = 'tv_speaker';
    output.choices = [
      { value: 'tv_speaker', label: 'TV Speaker' },
      { value: 'external_arc', label: 'HDMI ARC' },
      { value: 'tv_speaker_external_arc', label: 'TV Speaker + HDMI ARC' },
      { value: 'bt_soundbar', label: 'Bluetooth' },
      { value: 'tv_speaker_bluetooth', label: 'TV Speaker + Bluetooth' },
      { value: 'external_optical', label: 'Optical' },
      { value: 'tv_external_speaker', label: 'TV Speaker + Optical' }
    ];
    const outputRow = label => page.locator('#rows .row').filter({ has: page.locator('.lbl').getByText(label, { exact: true }) });
    const alsoSpeakers = outputRow('Also use TV speakers');
    async function activateRow(row) {
      if (!await row.evaluate(el => el.classList.contains('sel'))) await row.click();
      await page.keyboard.press('Enter');
    }
    const sound = outputRow('Sound output');
    const soundMode = outputRow('Sound mode');
    const waitForChange = () => page.waitForResponse(r => new URL(r.url()).pathname === '/api/control');
    const ready = () => page.waitForFunction(() => !busy, null, { timeout: 3000 });
    async function applyPreview() {
      const changed = waitForChange();
      await page.clock.runFor(650);
      await changed;
      await ready();
    }
    const soundSays = name => page.waitForFunction(expected => {
      const value = document.querySelector('#rows .row.sel .val');
      return value && value.firstChild && value.firstChild.nodeValue === expected;
    }, name, { timeout: 3000 });

    await open();
    if (await alsoSpeakers.count()) problems.push('TV audio: the extra speaker switch should be absent on TV Speaker');
    await activateRow(sound);
    await soundSays('HDMI ARC');
    if (await sound.locator('.sub').count()) problems.push('TV audio: an unpaired TV shows a WOWCAST warning');
    await alsoSpeakers.getByText('Off', { exact: true }).waitFor({ timeout: 3000 });
    await applyPreview();
    await activateRow(alsoSpeakers);
    const speakerValue = alsoSpeakers.locator('.val');
    await speakerValue.locator('.value-badge').waitFor({ timeout: 3000 });
    if (await speakerValue.textContent() !== 'WOW Orchestra On')
      problems.push('TV audio: WOW Orchestra badge did not appear before On');
    if (await sound.locator('.val').textContent() !== 'HDMI ARC')
      problems.push('TV audio: Sound output still includes the WOW Orchestra badge');
    await activateRow(sound);
    await soundSays('Bluetooth');
    await alsoSpeakers.getByText('On', { exact: true }).waitFor({ timeout: 3000 });
    await applyPreview();
    await activateRow(alsoSpeakers);
    await alsoSpeakers.getByText('Off', { exact: true }).waitFor({ timeout: 3000 });
    await activateRow(sound);
    await soundSays('Optical');
    await alsoSpeakers.getByText('Off', { exact: true }).waitFor({ timeout: 3000 });
    await applyPreview();
    await activateRow(alsoSpeakers);
    await alsoSpeakers.getByText('On', { exact: true }).waitFor({ timeout: 3000 });
    if (outputWrites.join() !== 'external_arc,tv_speaker_external_arc,tv_speaker_bluetooth,bt_soundbar,external_optical,tv_external_speaker')
      problems.push('TV audio: wrong route writes when cycling outputs and using the extra speaker switch');

    const previousOutputWrites = outputWrites.length;
    await activateRow(sound);
    await soundSays('TV Speaker');
    await page.clock.runFor(340);
    await activateRow(sound);
    await soundSays('HDMI ARC');
    await page.clock.runFor(340);
    if (outputWrites.length !== previousOutputWrites)
      problems.push('TV audio: an output preview applied before the delay after the last press');
    await applyPreview();
    if (outputWrites.slice(previousOutputWrites).join() !== 'tv_speaker_external_arc')
      problems.push('TV audio: cycling should apply only the final output and preserve the extra TV speakers');

    await activateRow(soundMode);
    await soundSays('Cinema');
    await page.keyboard.press('Enter');
    await soundSays('Music');
    if (modeWrites.length) problems.push('TV audio: an intermediate sound mode was written');
    await applyPreview();
    if (modeWrites.join() !== 'music') problems.push('TV audio: only the final sound mode should apply');
    await page.keyboard.press('Enter');
    await soundSays('Standard');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await soundSays('Music');
    await page.clock.runFor(650);
    if (modeWrites.length !== 1) problems.push('TV audio: cycling back to the current mode wrote a setting');

    refuseMode = true;
    await page.keyboard.press('Enter');
    await soundSays('Standard');
    await applyPreview();
    await soundSays('Music');
    refuseMode = false;
    if (await page.locator('#flash').textContent() !== 'Mode unavailable')
      problems.push('TV audio: a refused mode write lost its error');

    const wowcastReason = 'Wi-Fi is connected to 5Ghz DFS';
    output.value = 'tv_speaker_external_arc';
    delete output.badge;
    output.choices = [
      { value: 'tv_speaker', label: 'TV Speaker' },
      { value: output.value, label: 'TV Speaker + HDMI ARC' },
      { value: 'wow_cast', label: 'LG WOWCAST', active: false, reason: wowcastReason },
      { value: 'tv_speaker_wow_cast', label: 'TV Speaker + WOWCAST', active: false, reason: wowcastReason }
    ];
    // Installed but not verified: shown, and refused.
    state.override = { ...state.override, offered: true };
    output.wowcastConnection = { detail: 'Connecting to LG WOWCAST…' };
    const reason = sound.locator('.sub');
    await open();
    await soundSays('TV Speaker + HDMI ARC');
    if ((await reason.allTextContents()).join('\n') !== output.wowcastConnection.detail)
      problems.push('TV audio: WOWCAST should show connection progress beside the reported output');
    delete output.wowcastConnection;
    await open();
    if (await page.locator('#rows .value-badge').count()) problems.push('TV audio: WOW Orchestra badge shown for regular combined output');
    if ((await reason.allTextContents()).join('\n') !== 'LG WOWCAST unavailable:\n' + wowcastReason)
      problems.push('TV audio: Sound output should display LG’s reason while WOWCAST is blocked');
    const writesBefore = outputWrites.length;
    await activateRow(sound);
    await soundSays('TV Speaker');
    const changedOnMove = waitForChange();
    await forwarding().click();
    await changedOnMove;
    await ready();
    if (outputWrites.slice(writesBefore).join() !== 'tv_speaker' || !(await reason.allTextContents()).includes(wowcastReason))
      problems.push('TV audio: moving away should apply the preview and keep LG’s WOWCAST reason visible');
    await page.keyboard.press('Enter');
    if (posts.length) problems.push('TV audio: unsupported helper offered an override');
    if (!/Experimental/.test(await forwarding().textContent())) problems.push('TV audio: missing experimental label');
    state.override = { ...state.override, available: true, verified: true, enabled: false, running: false, canDisable: false };
    await open();
    await forwarding().click();
    await page.keyboard.press('Enter');
    if (posts.length) problems.push('TV audio: enabled without a second OK');
    await page.keyboard.press('Enter');
    await forwardingSays('On');
    await page.keyboard.press('Enter');
    await forwardingSays('Off');
    if (JSON.stringify(posts) !== '[{"enabled":true},{"enabled":false}]') problems.push('TV audio: wrong enable/disable actions');
    state.override.running = state.override.canDisable = true;
    await open();
    await forwarding().click(); await page.keyboard.press('Enter');
    await forwardingSays('Off');
    if (posts.length !== 3 || posts[2].enabled !== false) problems.push('TV audio: running helper without marker could not be stopped');
    state.writable = false;
    await open();
    if (await forwarding().evaluate(el => el.classList.contains('doable'))) problems.push('TV audio: read-only override was actionable');
    failed = true;
    await open();
    if (await forwarding().count()) problems.push('TV audio: a failed read left the override on screen');
    failed = false;
    await page.keyboard.press('Enter');
    await page.waitForSelector('#rows .bdg');
    await page.goto(base + '/assets/dashboard.html?tab=options');
    await page.waitForSelector('#rows .row');
    if (await page.locator('#rows .row').filter({ hasText: /Audio capabilities|Sound output/ }).count()) problems.push('TV audio: sound still listed under System');
  } finally { await page.close(); }
}
// A TV that offers no picture settings has no Picture tab in either dashboard.
async function visitPictureUnavailable(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('Picture unavailable: ' + e.message));
  await page.route('**/api/picture', route => route.fulfill({ json: { ok: true, available: false, writable: true, rows: [] } }));
  try {
    await page.goto(base + '/?tab=picture');
    await page.waitForFunction(() => typeof activeTab === 'string' && activeTab !== 'picture', null, { timeout: 5000 })
      .catch(() => problems.push('Picture unavailable: the web dashboard stayed on the tab'));
    if (await page.locator('#tab-btn-picture').isVisible()) problems.push('Picture unavailable: the web dashboard shows the tab');
    await page.goto(base + '/assets/dashboard.html');
    await page.waitForTimeout(800);
    const tabs = await page.evaluate(() => TABS.map(x => x.key));
    if (tabs.indexOf('picture') !== -1) problems.push('Picture unavailable: the TV app shows the tab');
  } finally { await page.close(); }
}

async function visitTvPictureWrites(browser, base, problems) {
  for (const outcome of ['accepted', 'refused', 'disconnected']) {
    const page = await browser.newPage();
    const writes = [];
    let releaseFirst, firstSeen, secondSeen;
    const held = new Promise(resolve => { releaseFirst = resolve; });
    const started = new Promise(resolve => { firstSeen = resolve; });
    const secondStarted = new Promise(resolve => { secondSeen = resolve; });
    page.on('pageerror', e => problems.push('TV picture: ' + e.message));
    await page.route('**/api/picture', route => route.fulfill({ json: { ok: true, writable: true, rows: [
      { id: 'backlight', title: 'Panel brightness', section: 'picture', group: 'brightness', type: 'number', value: 95, min: 0, max: 100 },
      { id: 'contrast', title: 'Contrast', section: 'picture', group: 'brightness', type: 'number', value: 85, min: 0, max: 100 }
    ] } }));
    await page.route('**/api/control', async route => {
      writes.push(route.request().postDataJSON().value);
      if (writes.length === 2) secondSeen();
      if (writes.length === 1) {
        firstSeen();
        await held;
        if (outcome === 'disconnected') return route.abort();
        if (outcome === 'refused') return route.fulfill({ json: { ok: false, error: 'Setting locked' } });
      }
      await route.fulfill({ json: { ok: true } });
    });
    try {
      await page.goto(base + '/assets/dashboard.html?tab=picture');
      await page.waitForSelector('#rows .row.sel:has-text("Panel brightness")');
      for (const key of ['Enter', 'ArrowLeft', 'Enter', 'ArrowDown', 'Enter', 'ArrowLeft', 'Enter']) {
        await page.keyboard.press(key);
      }
      await started;
      const second = page.waitForRequest(request => request.url().endsWith('/api/control') &&
        request.postDataJSON().value.id === 'contrast', { timeout: 2000 });
      releaseFirst();
      await second;
      await secondStarted;
      if (JSON.stringify(writes) !== JSON.stringify([{ id: 'backlight', value: 94 }, { id: 'contrast', value: 84 }])) {
        problems.push('TV picture: incorrect slider writes after ' + outcome + ' response: ' + JSON.stringify(writes));
      }
    } catch (e) {
      problems.push('TV picture: pending slider lost after ' + outcome + ' response: ' + e.message);
    } finally {
      releaseFirst();
      await page.close();
    }
  }
}

async function visitTvScreenshots(browser, base, problems) {
  const page = await browser.newPage();
  page.on('pageerror', e => problems.push('TV screenshots: ' + e.message));
  const id = 'capture_test.png', otherId = 'capture_other.png';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  let enabled = false;
  let screenshots = [];
  try {
    await page.route('**/api/screenshots', route => {
      const write = route.request().method() === 'POST';
      if (write) enabled = route.request().postDataJSON().on;
      return route.fulfill({ json: { ok: true, enabled, supported: true, here: true, writable: true,
        screenshots: enabled ? screenshots : [] } });
    });
    const imageRequests = [];
    await page.route('**/api/screenshots/image?*', route => {
      imageRequests.push(new URL(route.request().url()).searchParams.get('id'));
      return route.fulfill({ contentType: 'image/png', body: png });
    });
    await page.goto(base + '/assets/dashboard.html?tab=screenshots');
    const prompt = page.locator('#hintAct'), preview = page.locator('#hintScreenshot');
    await page.locator('#rows .sel .val').getByText('Off', { exact: true }).waitFor();
    await prompt.getByText('Press OK to switch on', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await page.locator('#rows .lbl').getByText('Screenshots', { exact: true }).waitFor();
    await prompt.getByText('Press OK to switch off', { exact: true }).waitFor();
    const undefinedValue = page.locator('#rows .val').filter({ hasText: /^undefined$/ });
    if (await undefinedValue.count()) problems.push('TV screenshots: undefined value in the empty gallery');
    const refresh = page.locator('#rows .row').filter({ has: page.getByText('Refresh', { exact: true }) });
    await refresh.locator('.val').getByText('0 saved', { exact: true }).waitFor();

    screenshots = [
      { id, modified: '2026-01-01T00:00:00Z', size: 1572864 },
      { id: otherId, modified: '2025-12-31T00:00:00Z', size: 524288 }
    ];
    await page.keyboard.press('ArrowDown');
    await prompt.getByText('Press OK to refresh', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await refresh.locator('.val').getByText('2 saved', { exact: true }).waitFor();
    if (imageRequests.length) problems.push('TV screenshots: images loaded before a screenshot was focused');
    const capture = page.locator('#rows .row').filter({ has: page.getByText('Screenshot from', { exact: false }) });
    await capture.locator('.val').getByText('1.5 MB', { exact: true }).waitFor();
    await page.keyboard.press('ArrowDown');
    await prompt.getByText('Press OK to open', { exact: true }).waitFor();
    await preview.waitFor({ state: 'visible' });
    const aboveTitle = await preview.evaluate(image =>
      image.getBoundingClientRect().bottom <= document.getElementById('hintTitle').getBoundingClientRect().top);
    if (!aboveTitle) problems.push('TV screenshots: the preview is not above the title');
    if (imageRequests.join() !== id) problems.push('TV screenshots: preview did not load just the focused screenshot');

    await page.keyboard.press('ArrowDown');
    await preview.and(page.locator('img[src$="' + otherId + '"]')).waitFor({ state: 'visible' });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('shot-image').naturalWidth === 1);
    await page.keyboard.press('Escape');
    await page.locator('#shot-viewer').waitFor({ state: 'hidden' });
    if (await page.locator('#shot-image').getAttribute('src')) problems.push('TV screenshots: closing holds the image source');
    await refresh.click();
    await preview.waitFor({ state: 'hidden' });
    if (await preview.getAttribute('src')) problems.push('TV screenshots: leaving a screenshot holds the preview source');
  } finally {
    await page.close();
  }
}

// The TV app's VPN for apps, with the remote's keys: a profile given to an app, and the address for new files.
async function visitTvAppVpn(browser, base, problems) {
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('TV app VPN for apps: ' + m);
  page.on('pageerror', e => fail(e.message));
  const tv = { ok: true, writable: true, rest: '', apps: { netflix: 'home' }, profiles: [
    { id: 'films', name: 'Fil<b>ms', networks: [], state: 'connected', used: true, wide: true, error: '' },
    { id: 'home', name: 'Home', networks: ['192.168.50.0/24'], state: 'ready', used: false, wide: false, error: '' }] };
  let has = false;
  const posts = [];
  await page.route('**/api/appvpn*', route => {
    const asked = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    if (asked) posts.push(asked);
    if (asked && asked.action === 'add') return route.fulfill({ json: Object.assign({ url: 'http://192.0.2.1:43210/a1b2c3d4e5/' }, tv) });
    if (asked) tv.apps[asked.id] = asked.profile;
    return route.fulfill({ json: tv });
  });
  await page.route('**/api/apps', async route => {
    const d = await (await route.fetch()).json();
    d.appVpn = has;
    d.installed = [{ id: 'netflix', title: 'Netflix' }, { id: 'plex', title: 'Plex' }];
    return route.fulfill({ json: d });
  });
  const press = async (key, times) => { for (let i = 0; i < (times || 1); i++) await page.keyboard.press(key); };
  const on = (list, label, value) => page.waitForFunction(([l, n, v]) => sub === l && rows[sel].label === n && (v === undefined || rows[sel].value === v), [list, label, value]);
  try {
    await page.goto(base + '/assets/dashboard.html?tab=apps');
    await page.waitForFunction(() => rows.length > 0);
    if (await page.evaluate(() => rows.some(r => r.key === 'vpn'))) fail('shown without GlassTunnel');
    has = true;
    await page.reload();
    await page.waitForFunction(() => rows.some(r => r.key === 'vpn'));
    await page.evaluate(() => { sel = rows.findIndex(r => r.key === 'vpn'); render(); });
    await press('Enter');
    await on('vpn', 'Netflix', 'Home');
    if (await page.locator('#rows b').count()) fail('a profile name is drawn as markup');
    await press('Enter');
    await on('vpnPick', 'Home', 'In use');
    await press('ArrowLeft');
    await on('vpn', 'Netflix', 'Home');
    await press('ArrowDown');
    await press('Enter');
    await on('vpnApps', 'Plex', 'No VPN');
    await press('Enter');
    await on('vpnPick', 'No VPN', 'In use');
    await press('ArrowDown');
    await press('Enter');
    await on('vpn', 'Plex', 'Fil<b>ms');
    await press('ArrowDown', 5);
    await on('vpn', 'Add .conf files');
    await press('Enter');
    await page.locator('#hintQr.on').waitFor();
    if (await page.locator('#hintUrl').textContent() !== '192.0.2.1:43210/a1b2c3d4e5/') fail('the address is not shown');
    tv.profiles.push({ id: 'new', name: 'New', networks: [], state: 'off', used: false, wide: true, error: '' });
    await page.waitForFunction(() => rows.some(r => r.key === 'new'));
    if (await page.locator('#hintQr.on').count()) fail('the address is still shown once it has been used');
    await on('vpn', 'Add .conf files');
    await press('Escape');
    if (JSON.stringify(posts) !== JSON.stringify([{ action: 'app', id: 'plex', profile: 'films' }, { action: 'add' }])) fail('sent ' + JSON.stringify(posts));
  } catch (e) { fail(e.message.split('\n')[0] + ' at ' + await page.evaluate(() => sub + ', ' + (rows[sel] || {}).label).catch(() => '')); } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await page.close();
  }
}

async function visitTvNonOled(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => problems.push('TV non-OLED: ' + e.message));
  await page.route('**/api/oledcare', route => {
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, isOled: false, available: false }) });
  });
  try {
    await page.goto(base + '/assets/dashboard.html', { waitUntil: 'load' });
    await page.waitForSelector('#rows .row');
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.tab')].map(t => t.textContent.trim().toLowerCase()));
    if (tabs.indexOf('oled care') !== -1) {
      problems.push('TV non-OLED: OLED Care tab was not omitted on an LCD TV');
    }
  } finally {
    await page.close();
  }
}

// Radio stations have a row of their own, and are previewed only where they are heard: with no picture, under their name.
async function visitHomeRadioRow(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Home radio row: ' + m);
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
    Object.defineProperty(HTMLMediaElement.prototype, 'onerror', { set: function () {}, get: function () { return null; } });
  });
  const channels = [{ id: 'p1:x1', pl: 'p1', key: 'x1', name: 'Harbour TV', group: 'TV', number: '1' },
    { id: 'p1:x2', pl: 'p1', key: 'x2', name: 'Hill Radio', group: 'Radio', number: '2', radio: true }];
  let previewSound = false, tv = ['p1:x1'];
  const streams = [];
  await page.route('**/api/home/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/catalogue')) return route.fulfill({ json: { ok: true, layoutVersion: 1,
      layout: { rows: ['radio', 'iptv'], order: {}, sort: {}, hidden: {}, channels: [], hintSeen: true, searchHintSeen: true, livePreview: true, previewSound, previewSize: 'large' },
      apps: [], devices: [], channels: [], iptv: channels, iptvStatus: { count: 2, lineup: 2, lineupRevision: 1 }, sources: { iptv: true }, order: { iptv: tv, radio: ['p1:x2'] } } });
    return route.fulfill({ json: { ok: true, layoutVersion: 1 } });
  });
  await page.route('**/api/iptv/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/lineup')) return route.fulfill({ json: { ok: true, revision: 1, channels, sections: [], favourites: ['p1:x1', 'p1:x2'] } });
    if (url.pathname.endsWith('/stream')) { streams.push(url.searchParams.get('key')); return route.fulfill({ json: { ok: true, url: 'http://s.test/a.mp3', format: 'mp3', radio: true } }); }
    return route.fulfill({ json: { ok: true, guide: {} } });
  });
  const names = kind => page.locator('.row[data-key="' + kind + '"] .tile .nm').allTextContents();
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="radio"] .tile.focus');
    if ((await names('radio')).join() !== 'Hill Radio') fail('it holds ' + await names('radio'));
    if ((await names('iptv')).join() !== 'Harbour TV,IPTV Guide') fail('the IPTV row holds ' + await names('iptv'));
    // The channel under it starts after its dwell, and the station, whose dwell came first, has not.
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, bubbles: true })));
    await page.waitForSelector('#preview.on');
    if (streams.includes('x2')) fail('a silent preview opened the station');
    if (await page.locator('#preview.heard').count()) fail('a TV channel lost its picture');
    previewSound = true;
    tv = [];
    await page.reload();
    await page.waitForSelector('#preview.on.heard', { state: 'attached' });
    if (await page.locator('#preview').isVisible()) fail('a station heard shows an empty picture');
    if (!await page.locator('#srcTitle').isVisible() || await page.locator('#srcTitle').textContent() !== 'Hill Radio') fail('a station heard is not named');
    if ((await names('radio')).join() !== 'Hill Radio,IPTV Guide' || (await names('iptv')).length) fail('with stations alone the guide is not on their row');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

// IPTV channels can use the Apps row's square-icon shape, including filled square logos.
async function visitHomeSquareChannels(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Home square channel tiles: ' + m);
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  });
  const channels = [
    { id: 'p1:x1', pl: 'p1', key: 'x1', name: 'Harbour TV', group: 'TV', number: '1', logo: 'http://s.test/logo.svg?look=plate' },
    { id: 'p1:x2', pl: 'p1', key: 'x2', name: 'North TV', group: 'TV', number: '2' }
  ];
  const layout = {
    rows: ['iptv'], order: { iptv: ['p1:x1', 'p1:x2'] }, sort: {}, hidden: {}, channels: [], hintSeen: true, searchHintSeen: true,
    livePreview: false, squareChannels: false, appIconFill: false, view: 'standard', showAppLabels: true
  };
  await page.route('**/logo.svg*', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#111"/><rect x="160" y="160" width="480" height="480" fill="#ece7df"/></svg>'
  }));
  await page.route('**/api/home/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/catalogue')) return route.fulfill({ json: { ok: true, layoutVersion: 1, layout,
      apps: [], devices: [], channels: [], iptv: channels, iptvStatus: { count: 2, lineup: 2, lineupRevision: 1 },
      sources: { iptv: true }, order: { iptv: ['p1:x1', 'p1:x2'] } } });
    return route.fulfill({ json: { ok: true, layoutVersion: 1 } });
  });
  await page.route('**/api/iptv/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/lineup')) return route.fulfill({ json: { ok: true, revision: 1, channels, sections: [], favourites: ['p1:x1', 'p1:x2'] } });
    return route.fulfill({ json: { ok: true, guide: {} } });
  });
  const row = '.row[data-key="iptv"]';
  const tileNames = () => page.locator(row + ' .tile .nm').allTextContents();
  const fillDelta = async selector => page.locator(selector).first().evaluate(img => {
    const a = img.getBoundingClientRect(), b = img.parentNode.getBoundingClientRect();
    return { width: Math.abs(a.width - b.width), height: Math.abs(a.height - b.height) };
  });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector(row + ' .tile');
    if (await page.locator(row + ' .ch.square').count()) fail('ordinary channel cards started as square tiles');

    layout.squareChannels = true;
    layout.appIconFill = true;
    await page.reload();
    await page.waitForSelector(row + ' .ch.square');
    if ((await tileNames()).join() !== 'Harbour TV,North TV,IPTV Guide') fail('the row holds ' + JSON.stringify(await tileNames()));
    if (await page.locator(row + ' .ch.square .prog,' + row + ' .ch.square .bar,' + row + ' .ch.square .next').count()) fail('programme-card content stayed in a square tile');
    if (!await page.locator(row + ' .ch.square .glyph[data-initial="N"]').count()) fail('a channel without a logo lost its initial');

    const filled = await fillDelta(row + ' .ch.square .glyph img.plate');
    if (filled.width > 1 || filled.height > 1) fail('a filled square logo did not fill its 140 px glyph (' + JSON.stringify(filled) + ')');

    layout.view = 'alternative';
    await page.reload();
    await page.waitForSelector(row + ' .ch.square');
    const alternative = await fillDelta(row + ' .ch.square .glyph img.plate');
    if (alternative.width > 1 || alternative.height > 1) fail('the Alternative View logo did not fill its glyph (' + JSON.stringify(alternative) + ')');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

/*
 * IPTV on Glasshouse Home, its API answered here: the row with names
 * tidied, a stream previewed after its dwell with the lease taken, the
 * preview grown into the player without opening the stream again, the
 * channel list and a channel change releasing the last stream before the
 * next, Back to Home, the guide, and the add panel while arranging. Desktop
 * Chrome cannot play the webOS streams, so the media element is stubbed.
 */
async function visitHomeInternetTv(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = m => problems.push('Home IPTV: ' + m);
  page.on('pageerror', e => fail(e.message));
  // What happened, in order: the page's releases and plays, and the stream requests answered here.
  const trace = [];
  await page.exposeFunction('traceTv', e => trace.push(e));
  await page.addInitScript(() => {
    window.played = [];
    window.released = 0;
    HTMLMediaElement.prototype.load = function () { if (!this.getAttribute('src')) { window.released++; window.traceTv('release'); } };
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { window.played.push(this.getAttribute('src')); window.traceTv('play ' + this.getAttribute('src')); return Promise.resolve(); };
    // Chrome fails the made-up stream URLs, and Home would rightly retry once;
    // the stalls and retries are not what this checks.
    Object.defineProperty(HTMLMediaElement.prototype, 'onerror', { set: function () {}, get: function () { return null; } });
  });
  const tv = [
    { id: 'p1:x1', pl: 'p1', key: 'x1',
      logo: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="white"/></svg>'),
      name: 'VIP: BBC NEWS \u1d34\u1d30', group: 'UK| NEWS \u1d34\u1d30', number: '1' },
    { id: 'p1:x2', pl: 'p1', key: 'x2', name: 'VIP: BBC WORLD NEWS \u1d34\u1d30', group: 'UK| NEWS \u1d34\u1d30', number: '2' }
  ];
  const now = Date.now(), half = 30 * 60000, at = Math.floor(now / half) * half;
  let combinedEpisode = false;
  const leases = [], streams = [], outputs = {}, looks = [];
  let refuseOutput = false, holdOutput = false, finishOutput = null;
  let guidePreview = 'home', guideView = 'compact', guideTextSize = 'standard';
  let favourites = true, previewInTile = false, livePreview = true, guideOverlay = false, menuOverlay = 'appearance', transparent = false, iptvOpenLast = false, iptvBackPrevious = false, clockPosition = 'left', animateOverlays = null;
  await page.route('**/api/home/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    if (url.pathname.endsWith('/catalogue')) return reply({ ok: true, layoutVersion: 1,
      layout: { search: !favourites, rows: ['iptv', 'app'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
        channels: [], hintSeen: true, searchHintSeen: true, livePreview, previewInTile, clockPosition, showClock: !tv[0].radio, animateOverlays, radioScreen: !tv[0].radio ? 'nowPlaying' : guideView === 'detailed' ? 'waveform' : 'wireframe', guideOverlay, menuOverlay, inputBarTransparent: transparent, surfaceTone: 'blue-grey', iptvOpenLast, iptvBackPrevious, guideView, guideTextSize, guidePreview, previewSize: 'large', picture: true },
      apps: [], devices: [], channels: [], iptv: favourites ? tv : [], iptvStatus: { count: favourites ? 2 : 0, lineup: 2, lineupRevision: 1, label: 'Home IPTV' },
      sources: { channels: 0, iptv: true }, order: { app: ['lg-home'], dev: [], ch: [], iptv: favourites ? ['p1:x1', 'p1:x2'] : [] } });
    if (url.pathname.endsWith('/search')) return reply({ ok: true, results: [] });
    if (url.pathname.endsWith('/now')) return reply({ kind: null });
    if (url.pathname.endsWith('/layout')) looks.push(route.request().postDataJSON().radioScreen);
    return reply({ ok: true, build: 'tv', layoutVersion: 1 });
  });
  await page.route('**/api/iptv/**', route => {
    const url = new URL(route.request().url());
    const reply = body => route.fulfill({ json: body });
    const req = route.request();
    if (url.pathname.endsWith('/find')) return reply({ ok: true, channels: ['p1:x1'] });
    if (url.pathname.endsWith('/lineup')) return reply({ ok: true, revision: 1, channels: tv,
      sections: [{ id: 'news', kind: 'pick', name: 'News' }], favourites: favourites ? tv.map(c => c.id) : [] });
    if (url.pathname.endsWith('/guide')) return reply({ ok: true, guide: { 'p1:x1': [{ start: at, end: at + half * 2, title: 'The World This Weekend' }] } });
    if (url.pathname.endsWith('/stream')) {
      const key = url.searchParams.get('key'), ts = outputs[key] === 'ts';
      streams.push(key); trace.push('request ' + key);
      return reply({ ok: true, url: 'http://s.test/' + key + (ts ? '.ts' : '.m3u8'), format: ts ? 'ts' : 'hls', switchable: true });
    }
    if (url.pathname.endsWith('/output')) {
      const body = req.postDataJSON();
      if (refuseOutput) return reply({ ok: false, error: 'save' });
      outputs[body.key] = body.output;
      if (holdOutput) { finishOutput = () => reply({ ok: true }); return; }
      return reply({ ok: true });
    }
    if (url.pathname.endsWith('/lease')) { leases.push(JSON.parse(req.postData() || '{}')); return reply({ ok: true }); }
    if (url.pathname.endsWith('/schedule')) {
      // Filed by the UTC day each programme starts, as the worker writes them.
      const d = new Date(at), day = d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
      if (url.searchParams.get('key') !== 'x1' || url.searchParams.get('day') !== day) return route.fulfill({ status: 404, json: { ok: false } });
      const entry = combinedEpisode ? ['Roundup: News from the coast', ''] : ['Roundup', 'News from the coast'];
      return reply([[at, at + half * 2, 'The World This Weekend: ' + entry[0], entry[1], 'The World This Weekend'.length]]);
    }
    if (url.pathname.endsWith('/playlists')) return reply({ ok: true, playlists: [{ id: 'p1', label: 'Home IPTV', ready: true, channels: 2 }] });
    if (url.pathname.endsWith('/groups')) return reply({ ok: true, groups: [{ name: 'UK| NEWS', count: 2 }], total: 1, channels: 2 });
    return reply({ ok: true });
  });
  const keys = codes => page.evaluate(list => {
    for (const code of list) for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: code, bubbles: true }));
  }, codes);
  const key = code => keys([code]);
  // Yellow lists the stream formats with the one playing in focus: the other one, then OK.
  const otherFormat = async () => {
    await key(405);
    await page.waitForSelector('#player.list #clItems .cl.on');
    const on = await page.locator('#clItems .cl.on').getAttribute('data-lp');
    await keys([on === '0' ? 40 : 38, 13]);
  };
  // Back closes the band if it is up, then the player: the band shows itself on each channel change.
  const leavePlayer = async () => {
    if (/band/.test(await page.locator('#player').getAttribute('class'))) await key(461);
    await key(461);
  };
  const playing = () => page.locator('#pvVideo').dispatchEvent('playing');
  // The player can have the full class and still inherit a preview's width (#2104).
  const checkFullScreen = async (guiding = false) => {
    const stage = guiding ? '#stage.guiding' : '#stage.clock-' + clockPosition;
    const video = page.locator(stage + '.playing #preview.full #pvVideo');
    const screen = await page.locator('#stage').boundingBox();
    let frame;
    const filled = await waitUntil(page, async () => {
      frame = await video.count() ? await video.boundingBox() : null;
      return screen && frame && ['x', 'y', 'width', 'height'].every(k => Math.abs(frame[k] - screen[k]) <= 1);
    });
    if (!filled) fail('video with clock at ' + clockPosition + ' measured ' + JSON.stringify(frame) + ' on ' + JSON.stringify(screen));
  };
  const fillsTile = () => page.evaluate(() => {
    const tile = document.querySelector('.row.active .tile.focus'), pv = document.getElementById('preview');
    if (!tile || !pv) return false;
    const a = tile.getBoundingClientRect(), b = pv.getBoundingClientRect();
    return ['left', 'top', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) < 2);
  });
  try {
    // Page through more than two screens of listings, with the preview off.
    livePreview = false;
    for (let n = 3; n <= 24; n++) tv.push({ id: 'p1:x' + n, pl: 'p1', key: 'x' + n, name: 'News ' + n, number: String(n) });
    for (const [size, font, ticks, compact, detailed] of [
      ['standard', 21, 5, 9, 8], ['large', 25, 4, 8, 7], ['extraLarge', 29, 3, 7, 6]
    ]) {
      guideTextSize = size;
      for (guideView of ['compact', 'detailed']) {
        const shown = guideView === 'compact' ? compact : detailed;
        await page.goto(base + '/assets/home.html');
        await page.waitForSelector('.row[data-key="iptv"] .tile.focus');
        await key(457);
        await page.waitForSelector('#guide .gc.live b');
        const fits = await page.evaluate(({ font, ticks, shown }) => {
          const rect = sel => document.querySelector(sel).getBoundingClientRect();
          return document.querySelectorAll('#gTimes span').length === ticks &&
            document.querySelectorAll('#gBody .gr').length === shown &&
            getComputedStyle(document.querySelector('.gc.live b')).fontSize === font + 'px' &&
            rect('.gr:last-child').bottom <= rect('#gBody').bottom &&
            rect('.gc.live i').bottom <= rect('.gc.live').bottom &&
            Math.abs(rect('#gTimes').left - rect('.gr .lane').left) < 1;
        }, { font, ticks, shown });
        if (!fits) fail('guide grid does not fit at ' + size + ' in ' + guideView);
        await key(34);
        await page.waitForSelector('#gBody .gr.focus[data-g="' + shown + '"]');
        await key(33);
        await page.waitForSelector('#gBody .gr.focus[data-g="0"]');
      }
    }
    tv.length = 2;
    guideTextSize = 'standard';
    guideView = 'compact';
    livePreview = true;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile');
    const names = await page.locator('.row[data-key="iptv"] .tile .nm').allTextContents();
    if (names[0] !== 'BBC News' || names[2] !== 'IPTV Guide') fail('row names ' + JSON.stringify(names));
    await page.waitForFunction(() => window.played.includes('http://s.test/x1.m3u8'));
    if (streams[0] !== 'x1' || !(await page.evaluate(() => window.played)).includes('http://s.test/x1.m3u8')) fail('the focused channel was not previewed');
    if (!await waitUntil(page, () => leases.some(l => l.on === true && l.full === false))) fail('no lease while previewing');
    await playing();
    await key(13);
    await page.waitForSelector('#preview.full');
    await checkFullScreen();
    if (streams.length !== 1) fail('the preview grown to the player opened the stream again');
    if (!await waitUntil(page, () => leases.some(l => l.full === true))) fail('the player did not say it is full screen');
    await page.waitForFunction(() => document.getElementById('bdFmt').textContent.includes('Yellow: Play as MPEG-TS'));
    await otherFormat();
    await page.waitForFunction(() => /x1\.ts/.test(document.getElementById('pvVideo').getAttribute('src')));
    await playing();
    if (!(await page.locator('#bdFmt').textContent()).includes('Yellow: Play as HLS')) fail('Yellow did not switch the adopted preview to MPEG-TS');

    refuseOutput = true;
    const beforeRefused = streams.length;
    await otherFormat();
    await page.waitForFunction(() => document.getElementById('pmsg').textContent.includes('That didn’t save'));
    if (streams.length !== beforeRefused) fail('a refused format save silently reopened the old stream');
    await key(13);
    await page.waitForFunction(() => /x1\.ts/.test(document.getElementById('pvVideo').getAttribute('src')));
    await playing();
    refuseOutput = false;

    holdOutput = true;
    const pendingOutput = page.waitForRequest(r => new URL(r.url()).pathname === '/api/iptv/output');
    await otherFormat();
    await pendingOutput;
    await leavePlayer();
    await page.waitForFunction(() => !!document.getElementById('pvVideo').getAttribute('src'));
    await playing();
    await key(13);
    const beforeLate = streams.length;
    const lateOutput = page.waitForResponse(r => new URL(r.url()).pathname === '/api/iptv/output');
    await finishOutput();
    await lateOutput;
    // A reply from the previous player must not reopen the newly adopted stream.
    await page.waitForTimeout(100);
    if (streams.length !== beforeLate) fail('a late format save reopened a player that had been left');
    holdOutput = false;

    // OK shows and hides the band, whichever it was.
    const bandUp = async () => /band/.test(await page.locator('#player').getAttribute('class'));
    const logo = await page.waitForSelector('#bdGlyph img', { state: 'attached' });
    const wasUp = await bandUp();
    await key(13);
    await page.waitForSelector(wasUp ? '#player:not(.band)' : '#player.band');
    if (/list/.test(await page.locator('#player').getAttribute('class'))) fail('OK in the player opened the channel list, not the band');
    await key(13);
    await page.waitForSelector(wasUp ? '#player.band' : '#player:not(.band)');
    if (!await logo.evaluate(img => img === document.querySelector('#bdGlyph img') && img.naturalWidth > 0)) fail('toggling the banner lost its loaded logo');
    if (await bandUp()) await key(13);
    await page.waitForSelector('#player:not(.band)');
    await key(37);
    await page.waitForSelector('#player.list');
    if (/band/.test(await page.locator('#player').getAttribute('class'))) fail('the band came up with the channel list');
    await key(39);
    await page.waitForSelector('#player:not(.list)');
    // OK with the pointer showing is the mouse: held, it opens the menu, and the click at its release picks nothing there.
    await page.mouse.move(640, 300);
    await page.mouse.down();
    await page.waitForSelector('#player.list', { timeout: 3000 }).catch(() => fail('OK held with the pointer showing did not open the menu'));
    await page.mouse.up();
    await page.waitForTimeout(100);
    if (!/list/.test(await page.locator('#player').getAttribute('class'))) fail('letting go of a held OK closed the menu');
    await key(461);
    await page.waitForSelector('#player:not(.list)');
    await page.waitForTimeout(450);
    const bandBefore = await bandUp();
    await page.mouse.click(640, 300);
    await page.waitForSelector(bandBefore ? '#player:not(.band)' : '#player.band', { timeout: 3000 }).catch(() => fail('a click no longer shows or hides the banner'));
    // Moving the pointer never shows the banner: not once a key has put it away, nor once it has gone by itself, nor under
    // or after one of Glasshouse's bars, which leaves the page hearing of the pointer.
    const away = async when => {
      for (const [x, y] of [[900, 500], [640, 300], [1020, 320]]) await page.mouse.move(x, y);
      await page.waitForTimeout(100);
      if (await bandUp()) fail('moving the pointer showed the banner ' + when);
    };
    for (const [code, name] of [[461, 'Back'], [13, 'OK']]) {
      if (!await bandUp()) await key(13);
      await page.waitForSelector('#player.band');
      await key(code);
      await page.waitForSelector('#player:not(.band)');
      await away('closed with ' + name);
    }
    await key(13);
    await page.waitForSelector('#player.band');
    await page.waitForSelector('#player:not(.band)', { timeout: 8000 });
    await away('gone by itself');
    const under = on => page.evaluate(on => {
      if (on) document.hasFocus = () => false; else delete document.hasFocus;
      window.dispatchEvent(new Event(on ? 'blur' : 'focus'));
    }, on);
    await under(true);
    await away('under Glasshouse Bar');
    await under(false);
    await away('after Glasshouse Bar had closed');
    // A click shows it, also where its own bar would be, and the pointer moving over it then keeps it up.
    const seek = await page.evaluate(() => { const r = document.getElementById('bdBar').parentNode.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.mouse.click(seek[0] || 640, seek[1] || 900);
    await page.waitForSelector('#player.band', { timeout: 3000 }).catch(() => fail('a click where the banner would be did not show it'));
    for (let n = 0; n < 13; n++) { await page.mouse.move(640 + n % 2 * 40, 300); await page.waitForTimeout(500); }
    if (!await bandUp()) fail('the banner went while the pointer was moving');
    await key(13);
    await page.waitForSelector('#player:not(.band)');
    // The Guide button is the page's to act on under webOS 2 alone.
    await key(458);
    if (/guiding/.test(await page.locator('#stage').getAttribute('class'))) fail('Guide reached the page and opened the guide where the key filter does');
    await key(37);
    await page.waitForSelector('#player.list');
    const releasedBefore = await page.evaluate(() => window.released);
    await key(40);
    await key(13);
    await page.waitForFunction(() => window.played.includes('http://s.test/x2.m3u8'));
    if (streams[streams.length - 1] !== 'x2') fail('choosing a channel in the list did not play it');
    if (await page.evaluate(() => window.released) <= releasedBefore) fail('the last stream was not released before the next');
    const asked = trace.lastIndexOf('request x2'), playedNext = trace.lastIndexOf('play http://s.test/x2.m3u8');
    const releasedAt = trace.slice(0, asked).lastIndexOf('release'), lastOld = trace.slice(0, asked).lastIndexOf('play http://s.test/x1.m3u8');
    if (!(releasedAt > lastOld && asked > releasedAt && playedNext > asked)) fail('the channel change did not release, then ask, then play: ' + trace.slice(-6).join(', '));
    await page.waitForSelector('#player.band');
    if (!await page.locator('#band.station').count() || await page.locator('#bdGlyph').isVisible() ||
        await page.locator('#bdBar').isVisible() || (await page.locator('#bdName').textContent()) !== 'BBC World News') {
      fail('a channel without listings or a logo kept the previous banner');
    }
    await key(461);
    await page.waitForSelector('#player:not(.band)');
    if (!/playing/.test(await page.locator('#stage').getAttribute('class'))) fail('Back with the band up left the player');
    await key(461);
    await page.waitForTimeout(300);
    if (/playing/.test(await page.locator('#stage').getAttribute('class'))) fail('Back did not close the player');
    // OK before the preview's dwell is over: one stream, full screen, and the preview's timer gone with it.
    await key(37);
    await page.waitForFunction(() => document.getElementById('pvVideo').getAttribute('src') === 'http://s.test/x1.m3u8');
    const before = streams.length;
    // One event turn keeps OK before the dwell even when the runner is busy.
    await keys([39, 13]);
    await page.waitForFunction(() => document.getElementById('pvVideo').getAttribute('src') === 'http://s.test/x2.m3u8');
    // No second request may arrive from the preview timer after the player opens.
    await page.waitForTimeout(1500);
    if (streams.length !== before + 1) fail('OK during the preview\'s dwell opened ' + (streams.length - before) + ' streams');
    if (!/full/.test(await page.locator('#preview').getAttribute('class'))) fail('a late preview timer took the player\'s picture back');
    await leavePlayer();
    await page.waitForTimeout(300);
    await key(457);
    await page.waitForSelector('#guide .gc[data-s] b');
    if (await page.locator('#guide .gc b').first().textContent() !== 'The World This Weekend') fail('the guide did not show the schedule');
    await page.waitForSelector('#stage.guiding #preview.on');
    if (!await page.evaluate(() => {
      const preview = document.getElementById('preview').getBoundingClientRect();
      return preview.bottom <= document.getElementById('guide').getBoundingClientRect().top &&
        getComputedStyle(document.getElementById('source')).visibility === 'visible';
    })) fail('large Home preview covered the guide or hid the programme details');
    const guideRow = () => page.locator('#gBody .gr.focus').getAttribute('data-g');
    await key(34);
    await waitUntil(page, async () => await guideRow() === '1');
    if (await guideRow() !== '1') fail('Channel down did not turn the guide a page, to its last channel');
    await key(33);
    await waitUntil(page, async () => await guideRow() === '0');
    if (await guideRow() !== '0') fail('Channel up did not turn the guide back a page');
    const checkEpisode = async () => {
      if (!await page.evaluate(() => {
        const heading = document.querySelector('#srcDesc strong');
        return document.getElementById('srcTitle').textContent === 'The World This Weekend' &&
          heading && heading.textContent === 'Roundup' && getComputedStyle(heading).display === 'block' &&
          getComputedStyle(heading).fontWeight === '700' && heading.nextSibling && heading.nextSibling.textContent === 'News from the coast';
      })) fail('the guide lost the episode heading or its synopsis');
    };
    await checkEpisode();
    const guideFocus = await page.locator('#gBody .gc.focus[data-s]').evaluate(el => ({
      fill: getComputedStyle(el).backgroundColor, title: getComputedStyle(el.querySelector('b')).color,
      time: getComputedStyle(el.querySelector('i')).color, lane: el.parentElement.offsetWidth
    }));
    if (guideFocus.fill !== 'rgb(245, 246, 247)' || guideFocus.title !== 'rgb(17, 18, 20)' ||
        guideFocus.time !== 'rgb(64, 67, 73)' || guideFocus.lane !== 1324) fail('guide selection or timeline changed: ' + JSON.stringify(guideFocus));
    // A channel picked in the guide: Back goes back to the guide, on it.
    await key(40);
    await waitUntil(page, async () => await guideRow() === '1');
    const picked = streams.length;
    await key(13);
    await waitUntil(page, () => streams.length > picked);
    if (streams[streams.length - 1] !== 'x2') fail('OK in the guide did not play the channel');
    await leavePlayer();
    try { await page.waitForSelector('#stage.guiding #gBody .gr.focus', { timeout: 3000 }); }
    catch (e) { fail('Back from a channel picked in the guide did not go back to the guide'); }
    if (await guideRow() !== '1') fail('Back to the guide was not on the channel picked there');
    await key(461);
    await page.waitForTimeout(200);
    if (/guiding/.test(await page.locator('#stage').getAttribute('class'))) fail('Back did not close the guide');
    if (!await page.locator('#stage.pv-large').count()) fail('Back did not restore the large Home preview');
    await key(37); await key(37); await key(37);
    const down = () => page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, bubbles: true })));
    await down();
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 13, bubbles: true })));
    for (let i = 0; i < 4; i++) await key(39);
    await key(13);
    await waitUntil(page, async () => /adding/.test(await page.locator('#stage').getAttribute('class')));
    if (!/adding/.test(await page.locator('#stage').getAttribute('class'))) fail('the Add channels tile did not open the panel');
    // The panel opens before its list of the playlist's groups is read.
    else if (!await waitUntil(page, async () => /UK News/.test(await page.locator('#adder #ivRows').textContent()))) fail('the add panel did not list the playlist\'s groups');
    await key(461);
    if (!await waitUntil(page, async () => !/adding/.test(await page.locator('#stage').getAttribute('class')))) fail('Back did not close the Add channels panel');
    previewInTile = true;
    await page.goto(base + '/assets/home.html');
    await page.waitForFunction(() => !!document.getElementById('pvVideo').getAttribute('src'));
    await playing();
    if (!await fillsTile()) fail('Preview in the tile left the IPTV preview beside the clock');
    const beforeTile = streams.length;
    await key(13);
    await page.waitForTimeout(400);
    const full = await page.locator('#preview').boundingBox();
    if (!full || full.width < 1900 || full.height < 1060) fail('the tile preview did not fill the screen');
    if (streams.length !== beforeTile) fail('opening the tile preview reopened its stream');
    await leavePlayer();
    await waitUntil(page, fillsTile);
    if (!await fillsTile()) fail('Back did not return the stream to its tile');
    if (streams.length !== beforeTile) fail('returning to the tile reopened its stream');
    await key(457);
    await page.waitForSelector('#stage.guiding .gr');
    await page.waitForTimeout(900);
    await playing();
    if (await page.locator('#srcTitle').evaluate(el => el.clientWidth) < 500) fail('the guide reserved space for hidden picture details');
    if (await page.locator('.tile #preview').count() || !await page.locator('#now #preview').isVisible()) fail('the guide left its preview in a hidden tile');
    guideView = 'detailed';
    guidePreview = 'off';
    favourites = false;
    // A guide-only row can take keys before the player scripts arrive.
    async function withPlayerHeld(check) {
      let releasePlayer;
      const held = new Promise(resolve => { releasePlayer = resolve; });
      await page.route('**/assets/home-iptv-ui.js', async route => {
        await held;
        await route.continue();
      }, { times: 1 });
      const requested = page.waitForRequest('**/assets/home-iptv-ui.js');
      try {
        await page.goto(base + '/assets/home.html', { waitUntil: 'domcontentloaded' });
        await requested;
        await page.waitForSelector('.row[data-key="iptv"] .tile.focus', { timeout: 2000 });
        await check();
      } finally { releasePlayer(); }
    }
    await withPlayerHeld(async () => {
      await keys([13, 40]);
      if (!await page.locator('.row[data-key="app"] .tile.focus').count()) fail('Home waited for the player before taking keys');
      await keys([37, 13]);
      const sent = page.waitForRequest('**/api/home/search');
      await page.locator('#query').fill('BBC');
      await sent;
    });
    await page.waitForSelector('#hits .tvhit', { timeout: 3000 });
    if (await page.locator('#guide').isVisible()) fail('the guide opened after moving away');
    await withPlayerHeld(async () => {
      if (await page.locator('.row[data-key="iptv"] .tile .nm').first().textContent() !== 'IPTV Guide') fail('a lineup without favourites has no IPTV Guide tile');
      await key(13);
    });
    await page.waitForSelector('#stage.guide-detailed .gr');
    if (await page.locator('#preview.on').count()) fail('an independent guide preview set to Off followed Home');
    await key(13);
    await page.waitForSelector('#stage.playing');
    if (!(await page.locator('#bdNow').textContent()).includes('The World This Weekend')) fail('an unstarred channel has no now-and-next band');
    await page.evaluate(() => document.dispatchEvent(new Event('webOSRelaunch')));
    await page.waitForTimeout(300);
    if (/playing/.test(await page.locator('#stage').getAttribute('class'))) fail('pressing Home did not close the player');

    // Preview the guide without enabling previews on the Home row.
    guideView = 'compact';
    guidePreview = 'on';
    combinedEpisode = true;
    livePreview = false;
    favourites = true;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile.focus');
    await key(457);
    await page.waitForSelector('#stage.guide-compact #preview.on');
    await page.waitForSelector('#guide .gc.live[data-s] b');
    if (!await page.evaluate(() => {
      const fill = document.querySelector('#guide .gc.live .elapsed');
      return fill && fill.offsetWidth <= fill.parentNode.offsetWidth &&
        // The dot over the hours is at the shading's edge.
        Math.abs(document.getElementById('gNow').getBoundingClientRect().left + 5 - fill.getBoundingClientRect().right) <= 2 &&
        !document.querySelector('#guide .gc:not(.live) .elapsed');
    })) fail('the guide did not shade live programmes up to the current time');
    const hiddenWidgets = await page.evaluate(() => ['weather', 'info', 'board', 'news'].every(id => {
      const el = document.getElementById(id);
      el.classList.remove('none');
      return getComputedStyle(el).display === 'none';
    }));
    if (!hiddenWidgets) fail('Home widgets took space from the programme details');
    await page.waitForSelector('#guide .gc.focus[data-s] b');
    await checkEpisode();
    await key(461);
    await page.waitForSelector('#stage:not(.guiding)');
    if (await page.locator('#preview.on').count()) fail('the guide preview stayed on after returning to Home');

    // The B5 report opens a channel with the clock centred and live previews off.
    clockPosition = 'center';
    // Following Appearance, with its Transparency on.
    guideOverlay = 'appearance';
    transparent = true;
    favourites = true;
    previewInTile = false;
    livePreview = false;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile.focus');
    await key(13);
    await checkFullScreen();

    // Guide over a full-screen channel must never start a preview or release the decoder.
    await playing();
    const bandColour = await page.evaluate(() => getComputedStyle(document.getElementById('band')).backgroundColor);
    if (bandColour !== 'rgba(12, 18, 27, 0.72)') fail('the playback banner did not follow Appearance: ' + bandColour);
    // The menus with Black chosen on the Appearance tab.
    const onBlack = await page.evaluate(() => {
      const root = document.documentElement, had = root.classList.contains('on-black');
      root.classList.add('on-black');
      const colours = ['band', 'chlist', 'lmenu'].map(id => { const c = getComputedStyle(document.getElementById(id)); return c.backgroundColor + ' ' + c.backgroundImage; });
      root.classList.remove('on-black');
      return { had, colours };
    });
    if (onBlack.had || onBlack.colours.some(c => c !== 'rgb(0, 0, 0) none')) fail('the menus on black: ' + JSON.stringify(onBlack));
    const guideKey = () => page.evaluate(() => {
      window.PalmSystem = { launchParams: JSON.stringify({ glasshouse: 'guide' }) };
      document.dispatchEvent(new Event('webOSRelaunch'));
    });
    const starts = streams.length, releases = await page.evaluate(() => window.released);
    // One press reaches the page as two relaunches 100 ms apart on an OLED65B8SLC (webOS 4.4.3).
    await page.evaluate(() => {
      window.PalmSystem = { launchParams: JSON.stringify({ glasshouse: 'guide' }) };
      document.dispatchEvent(new Event('webOSRelaunch'));
      setTimeout(() => document.dispatchEvent(new Event('webOSRelaunch')), 100);
    });
    await page.waitForTimeout(250);
    await page.waitForSelector('#stage.playing.guiding .gr.focus', { timeout: 3000 });
    await checkFullScreen(true);
    await key(40);
    if (await guideRow() !== '1') fail('Down did not browse over the playing channel');
    await key(461);
    await guideKey();
    await key(13);
    if (await page.locator('#guide').isVisible()) fail('OK on the playing channel left the guide up');
    if (streams.length !== starts || await page.evaluate(() => window.released) !== releases) fail('browsing interrupted playback');
    await guideKey();
    await keys([40, 13]);
    if (!await waitUntil(page, () => streams.length > starts) || streams.length !== starts + 1 || streams[starts] !== 'x2') fail('the overlay did not tune once');
    await leavePlayer();
    if (await guideRow() !== '1') fail('Back lost the selected channel');
    await guideKey();
    await checkFullScreen();
    if (await page.locator('#guide').isVisible()) fail('Guide did not return to the player');
    // Back brings the guide up over the channel: browsed since, Back returns to the channel, and straight after it Back leaves both.
    const shows = async () => (await page.locator('#stage').getAttribute('class')).split(' ').filter(c => /^(playing|guiding)$/.test(c)).sort().join(' and ');
    await leavePlayer();
    if (await shows() !== 'guiding and playing') fail('Back did not bring the guide up over the channel');
    await keys([38, 461]);
    if (await shows() !== 'playing') fail('Back in a browsed guide did not return to the channel');
    await keys([461, 461]);
    if (await shows()) fail('Back twice in a row did not leave the channel');

    // Animations: not offered on this TV, off and on. The banner's and the guide menu's place while away, and which of the windows move or fade.
    const windows = () => page.evaluate(() => ['band', 'chlist', 'lmenu'].map(id => {
      const c = getComputedStyle(document.getElementById(id));
      return id + ' ' + (c.display === 'none' ? 'none' : parseFloat(c.transitionDuration) > 0 ? /transform/.test(c.transitionProperty) ? 'slides' : 'fades' : 'still');
    }).join());
    if (await windows() !== 'band fades,chlist slides,lmenu none') fail('without the Animations switch: ' + await windows());

    // The standalone app also draws the guide over radio with the TV overlay off.
    // A hidden Home clock must not hide an independent guide clock.
    guideOverlay = false;
    transparent = false;
    menuOverlay = true;   // on its own, with Appearance's Transparency off
    guidePreview = 'off';
    // The last channel from the previous playback can be either station.
    tv.forEach(station => { station.radio = true; });
    for (const view of ['compact', 'detailed']) {
      guideView = view;
      animateOverlays = view === 'compact';
      await page.goto(base + '/assets/home.html?mode=iptv');
      await page.waitForSelector('#stage.guiding .gr.focus', { timeout: 4000 });
      await key(13);
      await page.waitForSelector('#stage.playing:not(.guiding)', { timeout: 4000 });
      await playing();
      // Switched on for one of the two.
      if (await windows() !== (animateOverlays ? 'band slides,chlist slides,lmenu slides' : 'band still,chlist still,lmenu none')) fail('with Animations ' + (animateOverlays ? 'on: ' : 'off: ') + await windows());
      // The wireframe and waveform radio screens: their drawing's script comes only now, and goes with the screen.
      await page.waitForFunction(() => window.RadioScene, null, { timeout: 4000 });
      if (await page.locator('#radioArt .rscene[data-look="' + (view === 'detailed' ? 'waveform' : 'wireframe') + '"] + .rnp.low .rnp-clock').count() !== 1) fail('no drawing behind the radio screen\'s words');
      await page.evaluate(() => {
        const gl = WebGLRenderingContext.prototype;
        window.wires = 0;
        window.lastWire = 0;
        for (const how of ['drawArrays', 'drawElements']) {
          const draw = gl[how];
          gl[how] = function (...of) { window.wires++; window.lastWire = performance.now(); return draw.apply(this, of); };
        }
      });
      const wiresSince = seen => page.waitForFunction(seen => window.wires > seen, seen, { timeout: 4000 }).catch(() => fail('the drawing did not move'));
      await wiresSince(0);
      await guideKey();
      await page.waitForSelector('#stage.playing.guiding .gr.focus', { timeout: 4000 });
      if (await page.locator('.rscene').count() !== 1 || !await page.locator('.rscene').isVisible() || await page.locator('#preview').isVisible()) fail('the drawing did not stay behind the guide');
      if (await page.locator('#radioArt .rnp').isVisible()) fail('the radio screen\'s words stayed behind the guide');
      // Behind the guide, a list, Glasshouse Bar or another window it fades out and pauses at full size, then resumes after.
      const fullSize = async when => {
        if (await page.evaluate(() => document.querySelector('#radioArt .rscene').width) !== 1920) fail('the drawing left full size ' + when);
      };
      const paused = async when => {
        await page.waitForFunction(() => {
          const c = document.querySelector('#radioArt .rscene');
          return c && c.style.opacity === '0' && performance.now() - window.lastWire > 220;
        }, null, { timeout: 4000 }).catch(() => fail('the drawing did not pause ' + when));
        await fullSize(when);
      };
      const goesOn = async when => {
        await wiresSince(await page.evaluate(() => window.wires));
        if (await page.evaluate(() => document.querySelector('#radioArt .rscene').style.opacity) !== '') fail('the drawing stayed dimmed ' + when);
        await fullSize(when);
      };
      await paused('behind the guide');
      if (!await page.evaluate(() => document.documentElement.classList.contains('see-through'))) fail('the banner and menus\' own transparency was not on');
      const header = await page.evaluate(() => {
        const clock = document.getElementById('gClock'), body = document.getElementById('gBody');
        const c = clock.getBoundingClientRect();
        return { visible: !!c.width && !!clock.textContent && c.bottom <= body.getBoundingClientRect().top,
          rows: Math.floor(body.clientHeight / 79) };
      });
      if (!header.visible || header.rows !== (view === 'compact' ? 9 : 8)) fail('wrong guide header over radio in ' + view);
      await key(461);
      if (await page.locator('#gClock').isVisible()) fail('the guide clock remained over playback');
      await goesOn('after the guide');
      await key(37);
      await page.waitForSelector('#player.list', { timeout: 4000 });
      await paused('behind the channel list');
      await key(461);
      await goesOn('after the channel list');
      await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
      await paused('behind another window');
      await page.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); });
      await goesOn('with nothing over it');
      // Right goes through the radio screens and saves each; Left still opens the channel list.
      const all = ['nowPlaying', 'wireframe', 'waveform', 'logo', 'text', 'black'], from = all.indexOf(view === 'detailed' ? 'waveform' : 'wireframe');
      const logo = await page.locator('#radioArt .rnp-logo').count() === 1;
      const due = all.slice(from + 1).concat(all.slice(0, from + 1)).filter(mode => logo || mode !== 'logo');
      looks.length = 0;
      for (const mode of due) {
        await key(39);
        const seen = await page.evaluate(() => {
          const art = document.getElementById('radioArt'), scene = art.querySelector('.rscene');
          return { for: (art.getAttribute('data-for') || 'black').split(':')[0], look: scene && scene.getAttribute('data-look'), said: document.getElementById('toast').textContent };
        });
        if (seen.for !== mode || seen.look !== (/^wa|^wi/.test(mode) ? mode : null) || !/Radio screen$/.test(seen.said)) fail('Right for ' + mode + ' showed ' + JSON.stringify(seen));
      }
      if (!await waitUntil(page, () => looks.length >= due.length) || looks.join() !== due.join()) fail('Right saved ' + looks.join() + ' for ' + due.join());
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 39, repeat: true, bubbles: true })));
      if (looks.length !== due.length) fail('Right held went on through the radio screens');
      await key(37);
      if (!await page.locator('#player.list').count()) fail('Left over a station did not open the channel list');
      await key(39);
      if (looks.length !== due.length) fail('Right in the channel list changed the radio screen');
    }

    // The app opened on the channel last watched in it. Back shows the guide.
    iptvOpenLast = true;
    const relaunch = () => page.evaluate(() => {
      window.PalmSystem = { launchParams: '{}' };
      document.dispatchEvent(new Event('webOSRelaunch'));
    });
    const recent = ids => page.evaluate(ids => {
      localStorage.setItem('gh-iptv-recent', JSON.stringify(ids));
      localStorage.setItem('gh-iptv-last', ids[0] || '');
    }, ids);
    const lastId = await page.evaluate(() => JSON.parse(localStorage.getItem('gh-iptv-recent'))[0]);
    let started = streams.length;
    await page.goto(base + '/assets/home.html?mode=iptv');
    await page.waitForSelector('#stage.playing:not(.guiding)', { timeout: 4000 });
    if (!await waitUntil(page, () => streams.length > started)) fail('the last channel did not start');
    await playing();
    started = streams.length;
    await relaunch();
    await page.waitForTimeout(250);
    if (streams.length !== started || await page.locator('#guide').isVisible()) fail('opening the app again disturbed the channel playing');
    await leavePlayer();
    await page.waitForSelector('#stage.guiding .gr.focus', { timeout: 4000 });
    await relaunch();
    await page.waitForSelector('#stage.playing:not(.guiding)', { timeout: 4000 });
    // The Guide button still opens the guide, as does an app with nothing to go back to.
    await page.goto(base + '/assets/home.html?mode=iptv&guide=1');
    await page.waitForSelector('#stage.guiding:not(.playing) .gr.focus', { timeout: 4000 });
    for (const ids of [[], ['gone']]) {
      await recent(ids);
      await page.goto(base + '/assets/home.html?mode=iptv');
      await page.waitForSelector('#stage.guiding:not(.playing) .gr.focus', { timeout: 4000 });
    }
    // Switched off, the guide opens whatever was watched.
    iptvOpenLast = false;
    await recent([lastId]);
    await page.goto(base + '/assets/home.html?mode=iptv');
    await page.waitForSelector('#stage.guiding:not(.playing) .gr.focus', { timeout: 4000 });

    // Back between the last two channels, and from the guide to the channel.
    iptvBackPrevious = true;
    guideOverlay = false;
    const other = lastId === 'p1:x1' ? 'p1:x2' : 'p1:x1';
    const tuned = async (id, what) => {
      if (!await waitUntil(page, () => streams[streams.length - 1] === id.slice(3))) fail(what + ' played ' + streams[streams.length - 1]);
      await page.waitForSelector('#stage.playing:not(.guiding)', { timeout: 4000 });
      await playing();
    };
    await page.goto(base + '/assets/home.html?mode=iptv');
    await page.waitForSelector('#stage.guiding:not(.playing) .gr.focus', { timeout: 4000 });
    await key(461);
    await tuned(lastId, 'Back in the guide');
    // None watched before it yet: the guide, as without the setting.
    if ((await page.evaluate(() => JSON.parse(localStorage.getItem('gh-iptv-recent')))).length === 1) {
      await leavePlayer();
      await page.waitForSelector('#stage.guiding .gr.focus', { timeout: 4000 });
    } else fail('more than one channel was noted as watched');
    await recent([lastId, other]);
    await page.goto(base + '/assets/home.html?mode=iptv');
    await page.waitForSelector('#stage.guiding:not(.playing) .gr.focus', { timeout: 4000 });
    await page.evaluate(() => { window.closes = 0; window.close = () => { window.closes++; }; });
    await key(461);
    await tuned(lastId, 'Back in the guide');
    // The channel list closes first, on the same channel.
    started = streams.length;
    if (/band/.test(await page.locator('#player').getAttribute('class'))) await key(461);
    await key(37);
    await page.waitForSelector('#player.list', { timeout: 4000 });
    await key(461);
    await page.waitForSelector('#player:not(.list)');
    if (streams.length !== started) fail('Back changed channel with the list open');
    await leavePlayer();
    await tuned(other, 'Back');
    await leavePlayer();
    await tuned(lastId, 'Back again');
    // The guide is in the menu.
    if (/band/.test(await page.locator('#player').getAttribute('class'))) await key(461);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, bubbles: true })));
    await page.waitForTimeout(900);
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 13, bubbles: true })));
    const row = page.locator('#clItems .cl', { hasText: 'TV guide' });
    if (!await row.count()) fail('the menu has no guide');
    else await row.click();
    await page.waitForSelector('#stage.guiding .gr.focus', { timeout: 4000 });
    if (await page.evaluate(() => window.closes)) fail('the app closed');
    // Glasshouse Home keeps its own Back.
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile.focus');
    await key(13);
    await playing();
    // A click off the channel list closes it, and after the wheel is OK on the channel in focus.
    if (/band/.test(await page.locator('#player').getAttribute('class'))) await key(461);
    await key(37);
    await page.waitForSelector('#player.list', { timeout: 4000 });
    const beforeClicks = streams.length;
    // A step keeps the rows it does not change, in order, so the picture behind the list is not held up.
    await page.evaluate(() => [...document.querySelectorAll('#clItems .cl')].forEach(e => { e.kept = true; }));
    await key(40);
    const step = await page.evaluate(() => [...document.querySelectorAll('#clItems .cl')].map(e => ({ kept: !!e.kept, at: +e.getAttribute('data-l'), focus: /focus/.test(e.className) })));
    if (step.filter(r => !r.kept).length > 3) fail('a step in the channel list drew every row again');
    if (step.filter(r => r.focus).length !== 1 || step.some((r, n) => r.at !== step[0].at + n)) fail('the channel list is out of order after a step: ' + JSON.stringify(step));
    await page.mouse.click(1400, 500);
    await page.waitForSelector('#player:not(.list)', { timeout: 4000 }).catch(() => fail('a click off the channel list left it open'));
    if (streams.length !== beforeClicks) fail('a click off the channel list changed channel');
    await key(37);
    await page.waitForSelector('#player.list', { timeout: 4000 });
    const wasOn = await page.locator('#clItems .cl.focus').getAttribute('data-l');
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(was => document.querySelector('#clItems .cl.focus').getAttribute('data-l') !== was, wasOn, { timeout: 4000 });
    await page.mouse.click(1410, 505);
    await page.waitForSelector('#player:not(.list)', { timeout: 4000 });
    if (streams.length !== beforeClicks + 1) fail('a click after the wheel did not play the channel in focus');
    await playing();
    await leavePlayer();
    await page.waitForSelector('#stage:not(.playing):not(.guiding)', { timeout: 4000 });
    iptvBackPrevious = false;
  } finally {
    await page.close();
  }
}

/*
 * The channel manager, on the browser dashboard and in the TV app, against a
 * made-up provider and lineup: a group added whole, a star, a selection added
 * and taken out in one edit each, the page closed with Escape, one pane at a
 * time on a phone, and the TV app's lists from the
 * remote. Each edit is the POST the server would get.
 */
// A first visit with no source: Free-TV is added in one click, and with a playlist read but no lineup yet the
// tab offers Pick channels alone, leaving out the settings that act on channels.
// The TV's own channels in the guide: the dashboard's switch, and the guide page with a playlist beside them.
// With only the TV's own channels, Home has a TV Guide tile in the Inputs row and loads IPTV's files when it is pressed.
async function visitTvGuideTile(browser, base, problems) {
  const fail = m => problems.push('TV Guide tile: ' + m);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  // Chrome has no tuner: a channel it refused would be handed to LG's Live TV. /api/iptv/tune answers as if tuned.
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
    Object.defineProperty(HTMLMediaElement.prototype, 'onerror', { set: function () {}, get: function () { return null; } });
  });
  const layout = { rows: ['app', 'dev', 'ch', 'sport', 'iptv'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
    channels: [], hintSeen: true, searchHintSeen: true, picture: true };
  const own = [1, 2].map(n => ({ id: 'p0000000000:t' + n, pl: 'p0000000000', key: 't' + n, sid: 's0000000a', number: '10' + n, name: 'Harbour ' + n, group: 'satellite', tuner: 'satellite' }));
  let onTv = null, here = false, ch = [], app = false, last = null;
  const lg = n => ({ id: 'lg' + n, number: '10' + n, name: 'Harbour ' + n, plays: 'p0000000000:t' + n });
  const files = [], opens = [], tunes = [];
  page.on('request', r => { if (/\/api\/iptv\/tune/.test(r.url()) && r.method() === 'POST') tunes.push(r.postDataJSON()); });
  page.on('request', r => { if (/\/api\/home\/open/.test(r.url())) opens.push(r.postDataJSON()); });
  page.on('request', r => { if (/home-iptv-ui\.js/.test(r.url())) files.push(r.url()); });
  await page.route('**/api/iptv/**', r => r.fulfill({ json: /\/lineup/.test(r.request().url())
    ? { ok: true, revision: 1, channels: own, favourites: [], lists: [], max: 4000, maxFavourites: 60,
      sections: [{ id: 's0000000a', kind: 'group', pl: 'p0000000000', group: 'tuner', name: '', tuner: 'satellite', start: 101, end: 102, count: 2, state: 'ready' },
        { id: 's0000000b', kind: 'group', pl: 'p0000000000', group: 'tuner-aerial', name: '', tuner: 'aerial', start: 11, end: 13, count: 3, state: 'ready' }] }
    : /\/schedule/.test(r.request().url()) ? [] : { ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] } }));
  await page.route('**/api/iptv/tune', r => r.fulfill({ json: { ok: true, tuned: true } }));
  // The server's part: the channel being watched is the one the TV's tile has from then on.
  await page.route('**/api/iptv/watched', r => {
    const n = own.findIndex(c => c.id === r.request().postDataJSON().id) + 1;
    last = lg(n);
    return r.fulfill({ json: { ok: true, channel: last } });
  });
  await page.route('**/api/home/**', r => r.fulfill({ json: /\/now/.test(r.request().url()) && here ? { ok: true, kind: 'channel', channel: { id: 'lg1', number: '101', name: 'Harbour 1' } }
    : !/\/catalogue/.test(r.request().url()) ? { ok: true, build: 'tv', layoutVersion: 1, kind: null }
    : { ok: true, rev: 'a' + JSON.stringify(last), layoutVersion: 1, onTv, lastTv: last && last.plays, layout, apps: [{ id: 'app0', title: 'App 0' }], channels: ch, iptv: [],
      devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0, channel: last }, { id: 'hdmi1', name: 'Console', input: 'hdmi1', port: 1 }],
      guideTile: { id: 'tv-guide', name: 'TV Guide', kind: 'guide' }, iptvStatus: { count: 0, lineup: 2, lineupRevision: 1, tuner: true, tunerHere: here },
      sources: { apps: true, devices: true, channels: 1, iptv: app }, order: { app: ['app0'], dev: ['tv', 'tv-guide', 'hdmi1'], ch: ch.map(c => c.id), iptv: [] } } }));
  const focused = () => page.evaluate(() => { const e = document.querySelector('.tile.focus .nm'); return e ? e.textContent : ''; });
  // Back takes the banner or a message off first, and then leaves the player.
  const leave = async () => {
    await page.waitForSelector('#stage.playing');
    for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('#stage.playing')); i++) {
      await page.evaluate(() => { for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: 461, bubbles: true })); });
      await page.waitForTimeout(100);
    }
  };
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="dev"] .tile');
    const names = await page.locator('.row[data-key="dev"] .tile .nm').allTextContents();
    if (names.join() !== 'TV,TV Guide,Console') fail('the Inputs row has ' + names.join());
    if (await page.locator('.row[data-key="iptv"]:not(.empty) .tile').count()) fail('there is an IPTV row as well');
    if (files.length) fail('IPTV\'s files were loaded before the guide was asked for');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    if (await focused() !== 'TV Guide') fail('Down and Right chose "' + await focused() + '"');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 2);
    await page.keyboard.press('Escape');
    if (!await waitUntil(page, async () => await focused() === 'TV Guide')) fail('leaving the guide went to "' + await focused() + '"');
    // Moved on before the guide came: it stays away.
    await page.reload();
    await page.waitForSelector('.row[data-key="dev"] .tile');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(800);
    if (await page.locator('#gBody .gr').count()) fail('the guide opened after the focus had moved on');
    // An aerial and a dish, on a satellite channel in LG's Live TV: its own list, on that channel.
    const opened = async () => {
      await page.reload();
      await page.waitForSelector('.row[data-key="dev"] .tile');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length > 1);
      return page.evaluate(() => [[...document.querySelectorAll('[data-gt]')].map(e => e.textContent).join(),
        (document.querySelector('[data-gt].on') || {}).textContent, document.querySelector('#gBody .gr.focus .gnm').textContent].join(' | '));
    };
    own.push(...[11, 12, 13].map(n => ({ ...own[0], id: 'p0000000000:t' + n, key: 't' + n, sid: 's0000000b', number: String(n), name: 'Hill ' + n, tuner: 'aerial' })));
    own[1].radio = true;
    onTv = 'p0000000000:t12';
    let saw = await opened();
    if (saw !== 'All,Radio,Satellite,Aerial | Aerial | Hill 12') fail('with an aerial and a dish the guide opened on ' + saw);
    // One source is All again, with a radio tab beside it too.
    own.splice(2);
    onTv = 'p0000000000:t1';
    saw = await opened();
    if (saw !== 'All,Radio | All | Harbour 1') fail('with a dish alone the guide opened on ' + saw);
    // The TV's tile: LG's Live TV, or the guide where the channels play in Glasshouse.
    const pressTv = async () => {
      opens.length = 0;
      await page.reload();
      await page.waitForSelector('.row[data-key="dev"] .tile');
      await page.keyboard.press('ArrowDown');
      if (await focused() !== 'TV') fail('Down chose "' + await focused() + '", not the TV tile');
      await page.keyboard.press('Enter');
    };
    await pressTv();
    if (!await waitUntil(page, () => opens.length) || opens[0].id !== 'tv' || opens[0].here) fail('the TV tile asked for ' + JSON.stringify(opens));
    if (await page.locator('#gBody .gr').count()) fail('the TV tile opened the guide with LG\'s Live TV chosen');
    here = true;
    const tvPath = () => page.evaluate(() => { const e = document.querySelector('.row[data-key="dev"] .tile.tuner'); return e ? e.textContent : ''; });
    onTv = null;
    await pressTv();
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 2);
    if (opens.some(o => !o.here)) fail('the TV tile opened LG\'s Live TV too: ' + JSON.stringify(opens));
    await page.keyboard.press('Escape');
    if (!await waitUntil(page, async () => await focused() === 'TV')) fail('leaving the guide from the TV tile went to "' + await focused() + '"');
    // LG's Live TV was last on 101 and Glasshouse on 102: the tile names, previews and opens 102, with no guide, and is back in focus after.
    last = lg(2);
    layout.livePreview = true;
    tunes.length = 0;
    await page.reload();
    await page.waitForSelector('.row[data-key="dev"] .tile');
    if (!/102 Harbour 2/.test(await tvPath())) fail('the TV tile names "' + await tvPath() + '", not the channel it opens');
    await page.keyboard.press('ArrowDown');
    const previewed = () => page.evaluate(() => { const s = document.querySelector('#pvVideo source'); return s ? s.getAttribute('src') : ''; });
    if (!await waitUntil(page, async () => await previewed() === 'tv://lg2')) fail('the TV tile previewed "' + await previewed() + '", not the channel it opens');
    await page.keyboard.press('Enter');
    if (!await waitUntil(page, () => tunes.length) || tunes[0].key !== own[1].key) fail('the TV tile tuned ' + JSON.stringify(tunes) + ', not the channel last watched');
    if (await page.locator('#gBody .gr').count()) fail('the TV tile opened the guide over the channel');
    await leave();
    if (!await waitUntil(page, async () => await page.evaluate(() => !document.querySelector('#stage.playing')) && await focused() === 'TV')) fail('leaving the TV tile\'s channel went to "' + await focused() + '"');
    // Another channel in the player: the tile has that one at once, and opens it.
    await page.keyboard.press('Enter');
    await page.waitForSelector('#stage.playing', { timeout: 4000 });
    await page.keyboard.press('PageUp');
    if (!await waitUntil(page, () => last.id === 'lg1')) fail('channel up in the player was not noted as watched');
    await leave();
    if (!await waitUntil(page, async () => /101 Harbour 1/.test(await tvPath()))) fail('after another channel the TV tile names "' + await tvPath() + '"');
    tunes.length = 0;
    await page.keyboard.press('Enter');
    if (!await waitUntil(page, () => tunes.length) || tunes[0].key !== own[0].key) fail('after another channel the TV tile tuned ' + JSON.stringify(tunes));
    layout.livePreview = false;
    last = lg(2);
    // The Glasshouse IPTV app opened by a bar's TV tile, with Open on the last channel off.
    tunes.length = 0;
    app = true;
    await page.goto(base + '/assets/home.html?mode=iptv&tv=1');
    if (!await waitUntil(page, () => tunes.length) || tunes[0].key !== own[1].key) fail('the bars\' TV tile tuned ' + JSON.stringify(tunes));
    // Over an IPTV channel playing: still the last TV channel.
    own.push({ id: 'p1:x1', pl: 'p1', key: 'x1', sid: 's0000000c', number: '900', name: 'Island News', group: 'News' });
    await page.goto(base + '/assets/home.html?mode=iptv&pl=p1&key=x1');
    await page.waitForSelector('#stage.playing', { timeout: 4000 });
    tunes.length = 0;
    await page.evaluate(() => {
      window.PalmSystem = { launchParams: '{"glasshouse":"tv"}' };
      document.dispatchEvent(new Event('webOSRelaunch'));
    });
    if (!await waitUntil(page, () => tunes.length) || tunes[0].key !== own[1].key) fail('the TV tile over an IPTV channel tuned ' + JSON.stringify(tunes));
    own.splice(2);
    last = null;
    await page.goto(base + '/assets/home.html?mode=iptv&tv=1');
    await page.waitForSelector('#stage.guiding:not(.playing) .gr.focus', { timeout: 4000 });
    app = false;
    await page.goto(base + '/assets/home.html');
    // A tile of the Channels row: the player on that channel, and back on the tile after. LG's Live TV for one it alone can show.
    ch = [{ id: 'lg1', number: '101', name: 'Harbour 1', plays: own[0].id }, { id: 'lg2', number: '102', name: 'Harbour 2' }];
    const pressCh = async right => {
      opens.length = tunes.length = 0;
      await page.reload();
      await page.waitForSelector('.row[data-key="ch"] .tile');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      if (right) await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
    };
    const chTile = () => page.evaluate(() => { const e = document.querySelector('.row[data-key="ch"] .tile.focus'); return e ? e.getAttribute('data-c') : ''; });
    await pressCh(false);
    if (!await waitUntil(page, () => tunes.length) || tunes[0].key !== own[0].key) fail('the channel tile tuned ' + JSON.stringify(tunes));
    if (opens.some(o => o.kind === 'ch' && !o.here)) fail('the channel tile opened LG\'s Live TV: ' + JSON.stringify(opens));
    await leave();
    if (!await waitUntil(page, async () => await page.evaluate(() => !document.querySelector('#stage.playing')) && await chTile() === '0')) fail('leaving the player went to "' + await chTile() + '", not the channel\'s tile');
    await pressCh(true);
    if (!await waitUntil(page, () => opens.some(o => o.kind === 'ch' && o.id === 'lg2' && !o.here))) fail('a channel only LG\'s can show asked for ' + JSON.stringify(opens));
    if (tunes.length) fail('a channel only LG\'s can show was tuned in the page');
  } catch (e) { fail(e.message.split('\n')[0]); }
  await page.close();
}

/*
 * The guide opened from the TV before the lineup has come, when it has only
 * Home's channels: once it comes it is on the first tab in the owner's order,
 * unless a key was pressed meanwhile. On Home is in the row's own order.
 */
async function visitGuideOpeningTab(browser, base, problems) {
  const fail = m => problems.push('the guide\'s opening tab: ' + m);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  const own = [1, 2, 3, 4].map(n => ({ id: 'p1:x' + n, pl: 'p1', key: 'x' + n, sid: 's0000000a', number: String(n), name: 'Harbour ' + n, group: 'News', fav: n < 4 }));
  const row = [own[2], own[0], own[1]];
  const layout = { rows: ['iptv', 'app'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
    channels: [], hintSeen: true, searchHintSeen: true, livePreview: false, guideTabOrder: ['Lfav', '~all', '*'], guideTabHidden: [] };
  let held = null, hold = true;
  const lineup = { ok: true, revision: 1, channels: own, favourites: row.map(c => c.id), lists: [{ id: 'fav', name: 'Mine', ids: ['p1:x2', 'p1:x4', 'p1:x1'] }],
    max: 4000, maxFavourites: 60, sections: [{ id: 's0000000a', kind: 'picks', pl: 'p1', name: '', start: 1, end: 4, count: 4, state: 'ready' }] };
  await page.route('**/api/iptv/**', r => {
    if (/\/lineup/.test(r.request().url())) {
      if (hold) { held = () => r.fulfill({ json: lineup }); return; }
      return r.fulfill({ json: lineup });
    }
    return r.fulfill({ json: /\/schedule/.test(r.request().url()) ? [] : { ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] } });
  });
  await page.route('**/api/home/**', r => r.fulfill({ json: !/\/catalogue/.test(r.request().url()) ? { ok: true, build: 'tv', layoutVersion: 1, kind: null }
    : { ok: true, rev: 'a', layoutVersion: 1, onTv: 'p1:x2', layout, apps: [{ id: 'app0', title: 'App 0' }], channels: [], devices: [], iptv: row,
      iptvStatus: { count: 3, lineup: 4, lineupRevision: 1 }, sources: { apps: true, devices: true, channels: 1, iptv: true },
      order: { app: ['app0'], dev: [], ch: [], iptv: row.map(c => c.id) } } }));
  const saw = () => page.evaluate(() => [[...document.querySelectorAll('#gTabs [data-gt]')].map(e => e.textContent).join(),
    (document.querySelector('#gTabs [data-gt].on') || {}).textContent, (document.querySelector('#gBody .gr.focus .gnm') || {}).textContent,
    [...document.querySelectorAll('#gBody .gr .gnm')].map(e => e.textContent.replace('Harbour ', '')).join('')].join(' | '));
  const expect = async (want, what) => {
    let got = '';
    if (!await waitUntil(page, async () => (got = await saw()) === want)) fail(what + ': ' + got + ', not ' + want);
  };
  const early = async key => {
    held = null;
    hold = true;
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile');
    if (!await waitUntil(page, () => !!held)) throw new Error('the lineup was not asked for');
    await page.evaluate(() => {
      window.PalmSystem = Object.assign(window.PalmSystem || {}, { launchParams: '{"glasshouse":"guide"}' });
      document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { glasshouse: 'guide' } }));
    });
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 3, null, { timeout: 8000 });
    if (key) await page.keyboard.press(key);
    held();
  };
  try {
    await early('');
    await expect('Mine,All,On Home | Mine | Harbour 2 | 241', 'nothing pressed');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect('Mine,All,On Home | On Home |  | 312', 'the On Home tab');
    await early('ArrowUp');
    await expect('Mine,All,On Home | All | Harbour 1 | 1234', 'after Up');
  } catch (e) { fail(e.message.split('\n')[0]); }
  await page.close();
}

/*
 * The guide left again: Back and the Guide button go to the input it was
 * opened over, and from a guide opened over Home to the tile chosen before.
 */
async function visitGuideLeft(browser, base, problems) {
  const fail = m => problems.push('leaving the guide: ' + m);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  await page.addInitScript(() => { HTMLMediaElement.prototype.load = HTMLMediaElement.prototype.pause = function () {}; });
  let answer = () => {};
  const own = [1, 2, 3].map(n => ({ id: 'p1:x' + n, pl: 'p1', key: 'x' + n, sid: 's0000000a', number: String(n), name: 'Harbour ' + n, group: 'News', fav: true }));
  const layout = { rows: ['app', 'dev', 'iptv'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
    channels: [], hintSeen: true, searchHintSeen: true, livePreview: false };
  const opens = [];
  page.on('request', r => { if (/\/api\/home\/open$/.test(r.url())) opens.push(r.postDataJSON()); });
  await page.route('**/api/iptv/**', r => r.fulfill({ json: /\/lineup/.test(r.request().url())
    ? { ok: true, revision: 1, channels: own, favourites: own.map(c => c.id), lists: [], max: 4000, maxFavourites: 60,
      sections: [{ id: 's0000000a', kind: 'picks', pl: 'p1', name: '', start: 1, end: 3, count: 3, state: 'ready' }] }
    : /\/schedule/.test(r.request().url()) ? [] : { ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] } }));
  await page.route('**/api/home/**', r => r.fulfill({ json: !/\/catalogue/.test(r.request().url()) ? { ok: true, build: 'tv', layoutVersion: 1, kind: null }
    : { ok: true, rev: 'a' + layout.livePreview, layoutVersion: 1, layout, apps: [{ id: 'app0', title: 'App 0' }], channels: [], iptv: own,
      devices: [1, 2].map(n => ({ id: 'hdmi' + n, name: 'Console ' + n, input: 'hdmi' + n, port: n })),
      iptvStatus: { count: 3, lineup: 3, lineupRevision: 1 }, sources: { apps: true, devices: true, channels: 1, iptv: true },
      order: { app: ['app0'], dev: ['hdmi1', 'hdmi2'], ch: [], iptv: own.map(c => c.id) } } }));
  const focused = () => page.evaluate(() => (document.querySelector('.tile.focus .nm') || {}).textContent || '');
  const press = keyCode => page.evaluate(keyCode => {
    for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode, bubbles: true }));
  }, keyCode);
  let presses = 0;
  const guideButton = from => page.evaluate(params => {
    window.PalmSystem = Object.assign(window.PalmSystem || {}, { launchParams: JSON.stringify(params) });
    document.dispatchEvent(new Event('webOSRelaunch'));
  }, { glasshouse: 'guide', press: String(++presses), from });
  // Opened, and on another channel than the one it opened on.
  const browsed = async from => {
    await guideButton(from);
    await page.waitForSelector('#stage.guiding #gBody .gr.focus[data-g="0"]', { timeout: 4000 });
    await press(40);
    await page.waitForSelector('#gBody .gr.focus[data-g="1"]', { timeout: 4000 });
  };
  const left = () => page.waitForSelector('#stage:not(.guiding)', { timeout: 4000 });
  try {
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile');
    await press(40);
    await press(39);
    if (await focused() !== 'Console 2') fail('Down and Right chose "' + await focused() + '"');
    for (const [name, leave] of [['Back', () => press(461)], ['the Guide button', () => guideButton()]]) {
      await browsed();
      await leave();
      await left();
      if (!await waitUntil(page, async () => await focused() === 'Console 2')) fail(name + ' went to "' + await focused() + '", not the tile chosen before');
      if (opens.length) fail(name + ' opened ' + JSON.stringify(opens) + ' from a guide opened over Home');
      await browsed('com.webos.app.hdmi1');
      await leave();
      await left();
      if (!await waitUntil(page, () => opens.length) || JSON.stringify(opens) !== '[{"kind":"back","id":"com.webos.app.hdmi1"}]') fail(name + ' over an input asked for ' + JSON.stringify(opens));
      if (await focused() !== 'Console 2') fail(name + ' over an input moved Home to "' + await focused() + '"');
      opens.length = 0;
    }
    // Live preview leaves the input alone while its app is still opening, and has it again should that fail.
    // With fading on, Home is dark by then: its rows would be what the TV shows first the next time.
    layout.livePreview = layout.fade = true;
    await page.route('**/api/home/open', r => { answer = () => r.fulfill({ json: { ok: false } }); });
    await page.reload();
    await page.waitForSelector('.row[data-key="iptv"] .tile');
    const previewed = () => page.evaluate(() => { const s = document.querySelector('#pvVideo source'); return s ? s.getAttribute('src') : ''; });
    await press(40);
    if (!await waitUntil(page, async () => await previewed() === 'ext://hdmi:1')) fail('Live preview showed "' + await previewed() + '", not the input');
    const dark = () => page.evaluate(() => document.documentElement.classList.contains('faded'));
    await waitUntil(page, async () => !await dark());
    await browsed('com.webos.app.hdmi1');
    await press(461);
    await left();
    await page.waitForTimeout(700);
    if (!await dark()) fail('the rows were drawn while the input was opening');
    if (await previewed()) fail('Live preview opened "' + await previewed() + '" while the input itself was opening');
    await answer();
    if (!await waitUntil(page, async () => await previewed() === 'ext://hdmi:1')) fail('Live preview did not come back after the input could not be opened');
    if (!await waitUntil(page, async () => !await dark())) fail('Home stayed dark after the input could not be opened');
    opens.length = 0;
    await browsed('com.webos.app.hdmi1');
    await press(461);
    await page.evaluate(() => {
      window.PalmSystem.launchParams = '{}';
      document.dispatchEvent(new Event('webOSRelaunch'));
    });
    await page.waitForTimeout(500);
    if (opens.length || await dark()) fail('Home pressed during the fade still went to the input');
  } catch (e) { fail(e.message.split('\n')[0]); }
  await page.close();
}

// Home's Channels row: IPTV's files come for its logos only while Find missing logos is on.
async function visitHomeChannelLogos(browser, base, problems) {
  const fail = m => problems.push('the Channels row\'s logos: ' + m);
  const logo = '/api/iptv/logo?pl=p0000000000&id=ft1&look=found';
  for (const on of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const files = [];
    page.on('pageerror', e => fail(e.message));
    page.on('request', r => { if (/\/assets\/.*iptv/.test(r.url())) files.push(r.url()); });
    try {
      await page.route('**/api/**', r => r.fulfill({ json: { ok: true } }));
      await page.route('**/api/iptv/logo**', r => r.fulfill({ contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><text y="60" font-size="60" fill="#c00">ONE</text></svg>' }));
      await page.route('**/api/home/catalogue**', r => r.fulfill({ json: { ok: true, layoutVersion: 1,
        layout: { rows: ['ch'], order: { app: [], dev: [], ch: ['c1'], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] }, channels: ['c1'], hintSeen: true, searchHintSeen: true, picture: true },
        apps: [], devices: [], channels: [{ id: 'c1', number: '1', name: 'Harbour One', logo }], iptv: [],
        iptvStatus: { count: 0, lineup: 1, lineupRevision: 1, tuner: true, tunerLogos: on }, sources: { iptv: false }, order: { ch: ['c1'] } } }));
      await page.goto(base + '/assets/home.html');
      await page.waitForSelector('.tile.ch');
      if (on) {
        if (!await waitUntil(page, async () => await page.locator('.tile.ch .glyph img').count() > 0)) fail('not shown with the switch on');
      } else {
        await page.waitForTimeout(1500);
        if (files.length) fail('IPTV\'s files were loaded with the switch off: ' + files.join(', '));
      }
    } catch (e) { fail(e.message); }
    await page.close();
  }
}

// Logos in their own colours: which keep them, and which are lettering for a white page and turn warm white.
async function visitChannelLogoColours(browser, base, problems) {
  const fail = m => problems.push('channel logo colours: ' + m);
  const words = (y, how) => `<text x="100" y="${y}" font-size="60" font-weight="700" text-anchor="middle" ${how}>ONE</text>`;
  const samples = [
    { id: 'l1', name: 'Coloured lettering on a black backing', look: 'plate', art: words(75, 'fill="#000" stroke="#000" stroke-width="26"') + words(75, 'fill="#22aa00"') },
    { id: 'l2', name: 'One colour', look: 'own', art: words(75, 'fill="#dd1111"') },
    { id: 'l3', name: 'Black lettering', look: 'dark', art: words(75, 'fill="#000"') },
    { id: 'l4', name: 'Black boxes over coloured lettering', look: 'dark', art: '<path d="M30 0h40v40h-40zM80 0h40v40h-40zM130 0h40v40h-40z"/>' + words(98, 'fill="#bb0000"') }
  ];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  try {
    const ids = samples.map(s => s.id);
    await page.route('**/api/**', r => r.fulfill({ json: { ok: true } }));
    await page.route('**/api/iptv/logo**', r => r.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="104">' + samples.find(s => s.id === new URL(r.request().url()).searchParams.get('id')).art + '</svg>' }));
    await page.route('**/api/home/catalogue**', r => r.fulfill({ json: { ok: true, layoutVersion: 1,
      layout: { rows: ['ch'], order: { app: [], dev: [], ch: ids, iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] }, channels: ids, hintSeen: true, searchHintSeen: true, picture: true, tvLogoColours: true },
      apps: [], devices: [], channels: samples.map((s, i) => ({ id: s.id, number: String(i + 1), name: s.name, logo: '/api/iptv/logo?pl=p1&id=' + s.id })), iptv: [],
      iptvStatus: { count: 0, lineup: 4, lineupRevision: 1, tuner: true, tunerLogos: true }, sources: { iptv: false }, order: { ch: ids } } }));
    await page.goto(base + '/assets/home.html');
    for (const s of samples) {
      const img = page.locator(`.tile.ch .glyph img[src*="id=${s.id}"]`);
      let seen = '';
      if (!await waitUntil(page, async () => { seen = await img.count() ? await img.first().getAttribute('class') || '' : 'none'; return seen.split(' ')[0] === s.look; })) fail(s.name + ' is drawn as ' + seen + ', not ' + s.look);
    }
  } catch (e) { fail(e.message); }
  await page.close();
}

async function visitTvChannels(browser, base, problems) {
  const fail = m => problems.push('the TV\'s own channels: ' + m);
  const posts = [];
  let tuner = { supported: true, on: true, channels: 2, here: 2, playsHere: false, reading: false, sources: ['satellite'],
    logos: { on: false, busy: false, error: '', wanted: 2, found: 0 } };
  const now = Date.now(), half = 30 * 60000, at = Math.floor(now / half) * half;
  const own = [
    { id: 'p0000000000:t1', pl: 'p0000000000', key: 't1', sid: 's0000000a', number: '101', name: 'Harbour One', group: 'satellite', tuner: 'satellite' },
    { id: 'p0000000000:t2', pl: 'p0000000000', key: 't2', sid: 's0000000a', number: '102', name: 'Harbour Two', group: 'satellite', tuner: 'satellite' }
  ];
  const web = { id: 'p1:x1', pl: 'p1', key: 'x1', sid: 's00000001', number: '1', name: 'World Today', group: 'News' };
  const tunerSection = { id: 's0000000a', kind: 'group', pl: 'p0000000000', group: 'tuner', name: '', tuner: 'satellite', start: 101, end: 102, count: 2, state: 'ready' };
  const webSection = { id: 's00000001', kind: 'group', pl: 'p1', group: 'News', name: '', start: 1, end: 1, count: 1, state: 'ready' };
  const asked = [];
  let starred = false, playsHere = false, mixed = false;
  const cards = [];
  const route = page => page.route('**/api/iptv/**', r => {
    const url = new URL(r.request().url()), reply = body => r.fulfill({ json: body });
    const post = r.request().method() === 'POST' ? JSON.parse(r.request().postData() || '{}') : null;
    if (url.pathname.endsWith('/tuner')) {
      posts.push(post);
      tuner = 'playsHere' in post ? Object.assign({}, tuner, post)
        : 'logos' in post ? Object.assign({}, tuner, { logos: { on: post.logos, busy: false, error: '', wanted: 2, found: post.logos ? 1 : 0 } })
        : Object.assign({}, tuner, { on: post.on, channels: post.on ? 2 : 0, sources: post.on ? ['satellite'] : [] });
      return reply({ ok: true, tuner });
    }
    if (url.pathname.endsWith('/tune')) { posts.push(post); return reply({ ok: true, url: 'tv://7_1' }); }
    if (url.pathname.endsWith('/play')) { posts.push(post); return reply({ ok: true }); }
    if (url.pathname.endsWith('/playlists')) return reply({ ok: true, writable: true, canOpen: true, lineup: tuner.on ? 2 : 0, playlists: [], tuner,
      nowPlaying: tuner.on ? { id: own[0].id, name: own[0].name } : null });
    if (url.pathname.endsWith('/lineup')) {
      const guide = mixed || page.url().includes('/assets/home.html');
      return reply({ ok: true, revision: 1, channels: guide ? [web].concat(own) : tuner.on ? own : [], favourites: [], lists: [], max: 4000, maxFavourites: 60,
        sections: guide ? [webSection, tunerSection] : tuner.on ? [tunerSection] : [] });
    }
    if (url.pathname.endsWith('/guide') && url.searchParams.get('tv')) {
      cards.push(url.searchParams.get('tv'));
      return reply({ ok: true, guide: { 'p0000000000:t1': [{ start: at, end: at + half * 2, title: 'The Lighthouse' }] } });
    }
    if (url.pathname.endsWith('/schedule')) {
      asked.push(url.searchParams.get('pl') + ' ' + url.searchParams.get('day'));
      return r.fulfill({ json: url.searchParams.get('key') === 't2' ? [] : [[at, at + half * 2, 'The Lighthouse', 'A keeper and a storm']] });
    }
    return reply({ ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] });
  });
  let page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  try {
    await route(page);
    await page.goto(base + '/?tab=iptv');
    const settings = page.locator('#iptvpane button:text-is("Settings")');
    await settings.first().waitFor();
    await settings.first().click();
    const row = page.locator('#iptv-tuner-row');
    await row.waitFor();
    if (!/Satellite\s+2 channels/.test(await row.textContent())) fail('the switch does not say what was found: ' + await row.textContent());
    const topics = page.locator('.iptv-settings-filters');
    await topics.locator('[data-filter="radio"]').click();
    if (await row.isVisible() || !await page.locator('#home-radio-screen').isVisible()) fail('the Radio filter did not isolate radio settings');
    await topics.locator('[data-filter="all"]').click();
    if (!await row.isVisible() || !await page.locator('#home-radio-screen').isVisible()) fail('All did not restore both sources and radio settings');
    await page.click('#iptv-tuner');
    if (!await waitUntil(page, async () => await page.locator('#iptv-tuner').count() === 1 && await page.locator('#iptv-tuner').textContent() === 'Off')) fail('the switch did not turn off, or went with its channels');
    if (!await page.locator('#iptvpane .iptv-hero-empty').count()) fail('with nothing left, the ways to add a source are not shown');
    await page.click('#iptv-tuner');
    if (!await waitUntil(page, async () => await page.locator('#iptv-tuner').textContent() === 'On')) fail('the switch did not turn on again');
    if (JSON.stringify(posts) !== '[{"on":false},{"on":true}]') fail('the switch sent ' + JSON.stringify(posts));
    const where = page.locator('#iptv-tuner-where');
    if (await where.inputValue() !== 'lg') fail('LG\'s Live TV is not where they open to begin with');
    await where.selectOption('here');
    if (!await waitUntil(page, async () => await where.isEnabled() && await where.inputValue() === 'here')) fail('Open TV channels in did not take Glasshouse');
    if (JSON.stringify(posts[2]) !== '{"playsHere":true}') fail('Open TV channels in sent ' + JSON.stringify(posts[2]));
    await page.click('#iptv-tuner-logos');
    if (!await waitUntil(page, async () => /Found 1 of 2/.test(await page.locator('#iptv-tuner-logos-row').textContent()))) fail('Find missing logos does not say what it found');
    if (JSON.stringify(posts[3]) !== '{"logos":true}') fail('Find missing logos sent ' + JSON.stringify(posts[3]));
    tuner = Object.assign({}, tuner, { here: 0 });
    await page.reload();
    await page.waitForSelector('#iptv-tuner', { state: 'attached' });
    if (await where.count()) fail('a choice of player where only LG\'s can show the channels');
    // On cards: what is on, read for them alone, and Satellite by the name while other channels are listed too.
    const card = id => page.locator(`.iptv-ch-card[data-id="${id}"]`);
    if (!await waitUntil(page, async () => /The Lighthouse/.test(await card('p0000000000:t1').textContent()))) fail('a satellite card does not say what is on');
    const playing = page.locator('#iptv-playing');
    await page.fill('#iptv-watch-q', 'Harbour Two');
    if (await card(own[0].id).count() || !await playing.isVisible() || !(await playing.textContent()).includes('The Lighthouse')) fail('search lost the programme playing on the TV');
    await page.click('#iptv-watch-clear');
    if (cards[0] !== 't1,t2') fail('the cards asked for the listings of ' + cards[0]);
    if (/Satellite/.test(await card('p0000000000:t1').textContent())) fail('Satellite is said on each card where nothing else is listed');
    mixed = true;
    await page.reload();
    await card('p1:x1').waitFor();
    if (!/Satellite/.test(await card('p0000000000:t2').textContent()) || /Satellite/.test(await card('p1:x1').textContent())) fail('Satellite is not on the satellite cards alone');
    await page.locator('#iptv-watch-chips .chip', { hasText: 'Satellite' }).click();
    if (/Satellite/.test(await card('p0000000000:t2').textContent())) fail('Satellite is said on each card under its own filter');
    mixed = false;
    tuner = { supported: true, on: true, channels: 0, reading: false, source: null };
    await page.reload();
    await page.waitForSelector('#iptvpane .iptv-hero');
    if (await page.locator('#iptv-tuner').count()) fail('offered on a TV with no channels tuned');
  } catch (e) { fail(e.message); }
  await page.close();
  posts.length = 0;
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail('guide: ' + e.message));
  try {
    await route(page);
    await page.route('**/api/home/**', r => {
      if (!new URL(r.request().url()).pathname.endsWith('/catalogue')) return r.fulfill({ json: { ok: true, build: 'tv', layoutVersion: 1, kind: null } });
      return r.fulfill({ json: { ok: true, layoutVersion: 1,
        layout: { rows: ['iptv'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] }, channels: [], hintSeen: true, searchHintSeen: true, picture: true },
        apps: [], devices: [], channels: [], iptv: starred ? [web] : [], iptvStatus: { count: 0, lineup: 3, lineupRevision: 1, tuner: true, tunerHere: playsHere }, sources: { iptv: true }, order: { iptv: starred ? [web.id] : [] } } });
    });
    await page.goto(base + '/assets/home.html?mode=iptv&guide=1');
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 3);
    await page.waitForFunction(() => /The Lighthouse/.test(document.querySelectorAll('#gBody .gr')[1].textContent));
    const rows = await page.locator('#gBody .gr').allTextContents();
    if (!/101\s*Satellite/.test(rows[1])) fail('a row does not say where its channel comes from: ' + rows[1]);
    if (!/arrive once|No listings/.test(rows[2])) fail('a channel with no listings yet says nothing: ' + rows[2]);
    if (!asked.some(a => /^p0000000000 \d{8}-[0-3]$/.test(a)) || !asked.some(a => /^p1 \d{8}$/.test(a))) fail('listings asked for as ' + asked.join(', '));
    await page.keyboard.press('ArrowDown');
    await page.evaluate(() => document.dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { keyCode: 405 })));
    const menu = await page.evaluate(() => document.body.textContent);
    if (!/On Home/.test(menu)) fail('the channel\'s menu did not open');
    if (/Record: The Lighthouse|Record every episode/.test(menu)) fail('recording is offered on a channel that has no stream');
    await page.goto(base + '/assets/home.html?mode=iptv&guide=1');
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 3 && /The Lighthouse/.test(document.querySelectorAll('#gBody .gr')[1].textContent));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    if (!await waitUntil(page, () => posts.length > 0)) fail('OK did not open the channel');
    else if (posts[0].id !== 'p0000000000:t1') fail('OK sent ' + JSON.stringify(posts[0]));
    if (await page.evaluate(() => /band|list/.test(document.getElementById('player').className))) fail('Home\'s player opened for a channel of the TV\'s');
    await page.goto(base + '/assets/home.html?mode=iptv&guide=1');
    await page.waitForSelector('#gBody .gr.focus');
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 2);
    if (!/Harbour One/.test(await page.locator('#gBody .gr.focus').textContent())) fail('the guide did not open on the channel last chosen');
    // The same with a channel on Home's row, which the guide shows before the lineup has come.
    starred = true;
    await page.goto(base + '/assets/home.html?mode=iptv&guide=1');
    await page.waitForSelector('#gBody .gr.focus');
    if (!await waitUntil(page, async () => /Harbour One/.test(await page.locator('#gBody .gr.focus').textContent()))) fail('with a channel on Home, the guide did not go to the channel last chosen');
    // Played here: this browser has no tuner, so no picture comes and LG's Live TV is asked for it.
    playsHere = true;
    posts.length = 0;
    await page.goto(base + '/assets/home.html?mode=iptv&guide=1');
    await page.waitForSelector('#gBody .gr.focus');
    await waitUntil(page, async () => /Harbour One/.test(await page.locator('#gBody .gr.focus').textContent()));
    await page.keyboard.press('Enter');
    if (!await waitUntil(page, () => posts.some(p => p.key === 't1' && p.full === true))) fail('OK did not tune the channel in Glasshouse: ' + JSON.stringify(posts));
    if (!await page.evaluate(() => /full/.test(document.getElementById('preview').className))) fail('Glasshouse\'s player did not open');
    if (!await waitUntil(page, () => posts.some(p => p.id === 'p0000000000:t1' && p.lg === true))) fail('a channel with no picture was not handed to LG\'s Live TV: ' + JSON.stringify(posts));
  } catch (e) { fail('guide: ' + e.message); }
  await page.close();
}

// One channel on two sources: offered on the dashboard's channel manager, shown once, its source chosen there and from the
// guide's and the player's menus on the TV, and another channel combined by hand.
async function visitSameChannel(browser, base, problems) {
  const fail = m => problems.push('One channel on two sources: ' + m);
  const TV = 'p0000000000', posts = [];
  const net = { id: 'p1:x1', name: 'Harbour One', label: 'Harbour TV' }, sat = { id: TV + ':t1', name: 'Harbour One HD', tuner: 'satellite' };
  const film = { id: TV + ':t2', pl: TV, key: 't2', sid: 's0000000b', number: '102', name: 'Harbour Films', group: 'satellite', tuner: 'satellite' };
  let joined = false, use = sat.id;
  const lineup = () => {
    const one = use === sat.id ? { id: sat.id, pl: TV, key: 't1', group: 'satellite', tuner: 'satellite' }
      : { id: net.id, pl: 'p1', key: 'x1', group: 'UK', epg: { pl: TV, key: 't1', tuner: true } };
    const channels = joined ? [Object.assign(one, { sid: 's0000000a', number: '1', name: 'Harbour One', sources: [sat, net] }), film]
      : [{ id: net.id, pl: 'p1', key: 'x1', sid: 's0000000a', number: '1', name: 'Harbour One', group: 'UK' },
        { id: sat.id, pl: TV, key: 't1', sid: 's0000000b', number: '101', name: 'Harbour One HD', group: 'satellite', tuner: 'satellite' }, film];
    return { ok: true, revision: posts.length + 1, max: 4000, maxFavourites: 60, channels, favourites: [], lists: [],
      sections: [{ id: 's0000000a', kind: 'pick', name: '', from: 0, start: 1, end: 1, count: 1, state: 'ready' },
        { id: 's0000000b', kind: 'group', pl: TV, group: 'tuner', name: '', tuner: 'satellite', from: 0, start: 101, end: 102, count: joined ? 1 : 2, state: 'ready' }] };
  };
  const now = Date.now(), asked = [];
  const route = page => page.route('**/api/iptv/**', r => {
    const url = new URL(r.request().url()), reply = json => r.fulfill({ json });
    if (r.request().method() === 'POST') {
      const body = JSON.parse(r.request().postData() || '{}');
      if (url.pathname.endsWith('/lineup')) {
        posts.push(body);
        if (body.action === 'combine') joined = true;
        if (body.action === 'separate') joined = false;
        if (body.action === 'source') use = body.use;
      }
      return reply({ ok: true, lineup: 2, revision: posts.length + 1 });
    }
    if (url.pathname.endsWith('/playlists')) return reply({ ok: true, writable: true, playlists: [{ id: 'p1', label: 'Harbour TV', ready: true, channels: 200, groups: 1 }] });
    if (url.pathname.endsWith('/groups')) return reply({ ok: true, total: 1, channels: 200, groups: [{ name: 'UK', count: 200 }] });
    if (url.pathname.endsWith('/lineup')) return reply(lineup());
    if (url.pathname.endsWith('/same')) return reply({ ok: true, same: joined ? [] : [{ name: 'Harbour One', channels: lineup().channels.slice(0, 2) }] });
    if (url.pathname.endsWith('/schedule')) {
      asked.push(url.searchParams.get('pl') + ':' + url.searchParams.get('key'));
      return reply(url.searchParams.get('pl') === TV ? [[now - 3600000, now + 3600000, 'Harbour News', '']] : []);
    }
    return reply({ ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] });
  });
  let page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  try {
    await route(page);
    await page.goto(base + '/?tab=home&tv=channels');
    await page.click('.tvm-same-lead button');
    await page.waitForSelector('#tvm-same:not([hidden])');
    await page.click('#tvm-same-list .tvm-cb');
    if (!await page.locator('#tvm-same-save').isDisabled()) fail('with nothing ticked it could still be saved');
    await page.click('#tvm-same-list .tvm-cb');
    await page.click('#tvm-same-save');
    await page.waitForSelector('.tvm-source select');
    if (JSON.stringify(posts) !== JSON.stringify([{ action: 'combine', sets: [[net.id, sat.id]] }])) fail('combining sent ' + JSON.stringify(posts));
    if (await page.locator('.tvm-same-lead').count()) fail('it is offered again');
    await page.selectOption('.tvm-source select', net.id);
    await waitUntil(page, () => use === net.id);
    if (use !== net.id) fail('the choice under the channel did not set its source');
    // Escape closes the panel alone; separating is on the bar.
    await page.click('.tvm-lc .tvm-c-name >> nth=0');
    await page.click('#tvm-dock button:has-text("Separate")');
    await waitUntil(page, () => !joined);
    if (joined) fail('Separate did not separate them');
    await page.waitForSelector('.tvm-same-lead button');
    await page.click('.tvm-same-lead button');
    await page.keyboard.press('Escape');
    if (await page.locator('#tvm-same').isVisible() || !await page.locator('#tvm').isVisible()) fail('Escape did not close the panel alone');
  } catch (e) { fail(e.message.split('\n')[0]); }
  await page.close();
  joined = true;
  use = sat.id;
  posts.length = 0;
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail('on the TV: ' + e.message));
  const layout = { rows: ['app', 'dev', 'ch', 'sport', 'iptv'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
    channels: [], hintSeen: true, searchHintSeen: true, picture: true };
  try {
    await route(page);
    await page.route('**/api/home/**', r => r.fulfill({ json: !/\/catalogue/.test(r.request().url()) ? { ok: true, build: 'tv', layoutVersion: 1, kind: null }
      : { ok: true, rev: 'a' + posts.length, layoutVersion: 1, layout, apps: [{ id: 'app0', title: 'App 0' }], channels: [], iptv: [],
        devices: [{ id: 'tv', name: 'TV', input: 'tv', tuner: true, port: 0 }],
        guideTile: { id: 'tv-guide', name: 'TV Guide', kind: 'guide' }, iptvStatus: { count: 0, lineup: 2, lineupRevision: posts.length + 1, tuner: true, tunerHere: true },
        sources: { apps: true, devices: true, channels: 1, iptv: false }, order: { app: ['app0'], dev: ['tv', 'tv-guide'], ch: [], iptv: [] } } }));
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="dev"] .tile');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#gBody .gr').length === 2);
    const hold = async () => {
      await page.keyboard.down('Enter');
      await page.waitForSelector('#lmenu.on');
      await page.waitForFunction(() => { const c = getComputedStyle(document.getElementById('lmenu')); return c.opacity === '1' && c.transform === 'none'; }, null, { timeout: 3000 })
        .catch(() => fail('the menu did not come up'));
      await page.keyboard.up('Enter');
    };
    const choose = async (name, last) => {
      for (let i = 0; i < 20; i++) {
        const at = await page.locator('#lmItems .focus .nm').textContent();
        if (at.indexOf(name) === 0) { if (!last) await page.keyboard.press('Enter'); return true; }
        await page.keyboard.press('ArrowDown');
      }
      fail('the menu has no "' + name + '"');
      return false;
    };
    await hold();
    // Back goes back to the menu, on the row it came from, and the wheel moves the menu, not the guide under it.
    const at = () => page.evaluate(() => { const r = document.querySelector('#lmItems .focus .nm'), g = document.querySelector('#gBody .focus'); return [r ? r.textContent : '', g ? g.closest('.gr').getAttribute('data-r') || g.textContent : ''].join('|'); });
    if (await choose('Source', true)) {
      const before = await at();
      await page.keyboard.press('Enter');
      const list = await at();
      await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 461, bubbles: true })));
      if (list === before || await at() !== before) fail('Back from a list in the guide\'s menu: ' + JSON.stringify([before, list, await at()]));
      await page.mouse.move(300, 600);
      await page.waitForTimeout(50);
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(100);
      const up = await at();
      await page.mouse.wheel(0, 100);
      await page.waitForTimeout(100);
      if (up.split('|')[0] === before.split('|')[0] || up.split('|')[1] !== before.split('|')[1] || await at() !== before) fail('the wheel over the guide\'s menu: ' + JSON.stringify([before, up, await at()]));
    }
    if (await choose('Source')) {
      if (await page.locator('#lmItems .on .nm').textContent() !== 'Satellite') fail('the source in use is not marked');
      await choose('Harbour TV');
      await waitUntil(page, () => use === net.id);
      if (use !== net.id) fail('the guide\'s menu did not set the source: ' + JSON.stringify(posts));
    }
    // By hand, the likeliest first.
    await hold();
    if (await choose('Same channel as')) {
      if (await page.locator('#lmItems .nm').first().textContent() !== 'Harbour Films') fail('no other channel was offered by name');
      await page.keyboard.press('Enter');
      await waitUntil(page, () => posts.some(p => p.action === 'combine'));
      const sent = posts.filter(p => p.action === 'combine')[0];
      if (!sent || sent.ids[1] !== film.id) fail('combining by hand sent ' + JSON.stringify(posts));
    }
  } catch (e) { fail('on the TV: ' + e.message.split('\n')[0]); }
  await page.close();
  // The source chosen will not play: the other is tried, then all is said to have failed, and OK starts over.
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail('a source failing: ' + e.message));
  const tried = [];
  let works = '';
  try {
    const two = [{ id: 'p1:x1', name: 'Harbour One', label: 'Harbour TV' }, { id: 'p2:y1', name: 'Harbour 1', label: 'Island TV' }];
    const only = Object.assign({ pl: 'p1', key: 'x1', sid: 's0000000a', number: '1', name: 'Harbour One', group: 'UK', sources: two }, { id: two[0].id });
    await page.route('**/api/iptv/**', r => {
      const url = new URL(r.request().url());
      if (url.pathname.endsWith('/stream')) {
        const id = url.searchParams.get('pl') + ':' + url.searchParams.get('key');
        tried.push(id);
        return r.fulfill({ json: id === works ? { ok: true, format: 'hls', url: base + '/never.m3u8' } : { ok: false, error: 'gone' } });
      }
      return r.fulfill({ json: url.pathname.endsWith('/lineup') ? { ok: true, revision: 1, max: 4000, maxFavourites: 60, channels: [only], favourites: [only.id], lists: [],
        sections: [{ id: 's0000000a', kind: 'pick', name: '', from: 0, start: 1, end: 1, count: 1, state: 'ready' }] } : { ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [] } });
    });
    await page.route('**/api/home/**', r => r.fulfill({ json: !/\/catalogue/.test(r.request().url()) ? { ok: true, build: 'tv', layoutVersion: 1, kind: null }
      : { ok: true, rev: 'a', layoutVersion: 1, layout: Object.assign({}, layout, { rows: ['iptv'] }), apps: [], channels: [], iptv: [only], devices: [],
        iptvStatus: { count: 1, lineup: 1, lineupRevision: 1 }, sources: { apps: true, devices: true, channels: 1, iptv: true }, order: { app: [], dev: [], ch: [], iptv: [only.id] } } }));
    await page.goto(base + '/assets/home.html');
    await page.waitForSelector('.row[data-key="iptv"] .tile');
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /OK/.test(document.getElementById('pmsg').textContent));
    if (tried.filter((x, i) => x !== tried[i - 1]).join() !== 'p1:x1,p2:y1') fail('the sources were tried as ' + tried.join());
    tried.length = 0;
    works = 'p2:y1';
    await page.keyboard.press('Enter');
    await waitUntil(page, () => tried.indexOf('p2:y1') !== -1);
    if (tried[0] !== 'p1:x1' || tried.indexOf('p2:y1') === -1) fail('OK tried ' + tried.join());
    if (!/Island TV/.test(await page.locator('#toast').textContent())) fail('nothing said which source took over');
  } catch (e) { fail('a source failing: ' + e.message.split('\n')[0]); }
  await page.close();
}

// The guide entry a channel takes its programmes from, on the dashboard's channel manager: chosen from the closest names, the whole
// list or a search, said once the TV has read its guides, and hidden.
async function visitChannelGuide(browser, base, problems) {
  const fail = m => problems.push('A channel\'s programme guide: ' + m);
  const channel = { id: 'p1:x1', pl: 'p1', key: 'x1', sid: 's0000000a', number: '1', name: 'Harbour One', group: 'UK' };
  const entries = Array.from({ length: 150 }, (_, i) => ({ feed: '0123456789ab', id: 'e' + i, name: 'Quay ' + (100 + i) }));
  const posts = [];
  let entry = null, reading = false, short = true;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  try {
    await page.route('**/api/iptv/**', async r => {
      const url = new URL(r.request().url()), reply = json => r.fulfill({ json: Object.assign({ ok: true }, json) });
      if (r.request().method() === 'POST') {
        if (!url.pathname.endsWith('/lineup')) return reply({});
        posts.push(JSON.parse(r.request().postData()));
        entry = posts[posts.length - 1].to;
        reading = true;
        return reply({ revision: posts.length + 1 });
      }
      if (url.pathname.endsWith('/playlists')) return reply({ writable: true, playlists: [{ id: 'p1', kind: 'm3u', label: 'Harbour TV', hasGuideLink: true, extraGuides: [true, false, false], ready: true, channels: 200, groups: 1 }] });
      if (url.pathname.endsWith('/groups')) return reply({ total: 1, channels: 200, groups: [{ name: 'UK', count: 200 }] });
      if (url.pathname.endsWith('/lineup')) return reply({ revision: posts.length + 1, max: 4000, maxFavourites: 60, channels: [channel], favourites: [], lists: [],
        sections: [{ id: 's0000000a', kind: 'pick', name: '', from: 0, start: 1, end: 1, count: 1, state: 'ready' }] });
      if (url.pathname.endsWith('/guidegaps')) return reply({ ids: entry ? [] : [channel.id], reading });
      if (url.pathname.endsWith('/guidestate')) return reply({ choice: entry, used: entry && !entry.off && !reading ? entry : undefined, listings: !!entry, reading, hasEntries: true });
      if (url.pathname.endsWith('/guidelist')) {
        const text = url.searchParams.get('q'), from = +url.searchParams.get('from'), found = entries.filter(e => e.name.includes(text));
        if (from && short) { short = false; return reply({ ok: false, error: 'memory' }); }
        return reply({ total: found.length, close: !text && !from ? [entries[7]] : [], channels: found.slice(from, from + 100) });
      }
      return reply({});
    });
    const rows = page.locator('#tvm-guide-list .tvm-guide-e'), state = page.locator('#tvm-guide-state');
    await page.clock.install();
    await page.goto(base + '/?tab=home&tv=channels');
    await page.click('.tvm-same-lead button');
    await rows.first().click();
    // The closest name, then every entry, a page at a time.
    if (!await waitUntil(page, async () => await rows.count() === 101)) fail('the list opened with ' + await rows.count() + ' entries');
    if (!await page.locator('#tvm-guide-find').isVisible()) fail('there is no search');
    await page.click('#tvm-guide-list .tvm-link');
    if (!await waitUntil(page, async () => /memory/.test(await state.textContent()))) fail('it does not say that the TV is short of memory');
    await page.clock.fastForward(15000);
    if (!await waitUntil(page, async () => await rows.count() === 151)) fail('the next page left ' + await rows.count() + ' entries');
    if (await page.locator('#tvm-guide-list .tvm-link').count()) fail('there is more after the last page');
    await rows.last().click();
    await page.fill('#tvm-guide-find', '142');
    if (!await waitUntil(page, async () => await rows.count() === 1)) fail('the search left ' + await rows.count() + ' entries');
    await rows.click();
    if (!await waitUntil(page, () => posts.length === 2) || JSON.stringify(posts) !== JSON.stringify([entries[149], entries[42]].map(to => ({ action: 'guide', id: channel.id, to })))) fail('choosing sent ' + JSON.stringify(posts));
    if (!await waitUntil(page, async () => /reading/.test(await state.textContent()))) fail('it does not say the guides are being read');
    reading = false;
    await page.clock.fastForward(2000);
    if (!await waitUntil(page, async () => /Quay 142/.test(await state.textContent()))) fail('it did not say when the guides were read');
    if (await rows.count() !== 1) fail('the search was lost once the guides were read');
    if (await page.locator('.tvm-same-lead').count()) fail('the channel is still offered as one with no programmes');
    await page.click('#tvm-guide-modes button:last-child');
    if (!await waitUntil(page, async () => /hidden/.test(await state.textContent()))) fail('hiding its programmes does not say so');
    if (!await waitUntil(page, () => posts.length === 3) || JSON.stringify(posts[2].to) !== '{"off":true}') fail('hiding sent ' + JSON.stringify(posts[2]));
    await page.keyboard.press('Escape');
    if (await page.locator('#tvm-guide').isVisible() || !await page.locator('#tvm').isVisible()) fail('Escape did not close the panel alone');
    // The way to a guide that has the channel: the source's form, at its first free link.
    await page.hover('.tvm-lc');
    await page.click('.tvm-lc .tvm-row-acts button[onclick^="tvgOpen"]');
    await page.click('#tvm-guide-note button');
    if (!await waitUntil(page, () => page.evaluate(() => !!document.activeElement && document.activeElement.id === 'home-tv-extra-1'))) fail('adding a guide did not open the form at the free link');
  } catch (e) { fail(e.message.split('\n')[0]); }
  await page.close();
}

// The Glasshouse IPTV app fading, where the layout asks for it: dark until what it was opened
// for is drawn, and out before it closes or goes back. Glasshouse Home opened for the guide too.
async function visitAppFade(browser, base, problems) {
  const fail = m => problems.push('TV & Radio fade: ' + m);
  const tv = [{ id: 'p1:x1', pl: 'p1', key: 'x1', name: 'News 1', number: '1' }, { id: 'p1:x2', pl: 'p1', key: 'x2', name: 'News 2', number: '2' }];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  let fade = true, hold = null;
  const backs = [];
  await page.addInitScript(() => {
    window.closes = [];
    window.close = () => window.closes.push(Date.now());
    window.launched = launch => {
      window.PalmSystem = { launchParams: JSON.stringify(launch) };
      document.dispatchEvent(new Event('webOSRelaunch'));
    };
    if (/from=/.test(location.search)) window.PalmSystem = { launchParams: JSON.stringify({ glasshouse: 'guide', press: '1', from: 'netflix' }) };
  });
  await page.route('**/api/home/**', async route => {
    const at = new URL(route.request().url()).pathname, reply = json => route.fulfill({ json });
    if (at.endsWith('/catalogue')) {
      if (hold) await hold;
      return reply({ ok: true, layoutVersion: 1, layout: { rows: ['iptv', 'app'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
        channels: [], hintSeen: true, searchHintSeen: true, livePreview: false, guidePreview: 'off', surfaceTone: 'black', fade },
      apps: [], devices: [], channels: [], iptv: tv, iptvStatus: { count: 2, lineup: 2, lineupRevision: 1, label: 'TV' },
      sources: { channels: 0, iptv: true }, order: { app: ['lg-home'], dev: [], ch: [], iptv: tv.map(c => c.id) } });
    }
    if (at.endsWith('/open')) backs.push(Object.assign({ at: Date.now() }, route.request().postDataJSON()));
    if (at.endsWith('/now')) return reply({ kind: null });
    return reply({ ok: true, build: 'tv', layoutVersion: 1, front: true });
  });
  await page.route('**/api/iptv/**', route => {
    const at = new URL(route.request().url()).pathname, reply = json => route.fulfill({ json });
    if (at.endsWith('/lineup')) return reply({ ok: true, revision: 1, channels: tv, sections: [], favourites: tv.map(c => c.id) });
    if (at.endsWith('/schedule')) return route.fulfill({ status: 404, json: { ok: false } });
    if (at.endsWith('/guide')) return reply({ ok: true, guide: {} });
    return reply({ ok: true });
  });
  const cls = () => page.evaluate(() => document.documentElement.className);
  const has = async c => (await cls()).split(' ').includes(c);
  const closes = () => page.evaluate(() => window.closes.length);
  const press = code => page.evaluate(k => { for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { keyCode: k, bubbles: true })); return Date.now(); }, code);
  const guideUp = () => page.waitForSelector('#stage.guiding .gr.focus', { timeout: 5000 });
  const visible = h => page.evaluate(hidden => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  const APP = base + '/assets/home.html?mode=iptv';
  try {
    await page.goto(base + '/assets/home.html?mode=iptv&warm=1');
    await guideUp();
    if (await page.evaluate(() => localStorage.getItem('glasshouse.home.fade')) !== '1') fail('the choice was not kept for the next start');
    // From here it starts dark.
    for (const at of [APP, base + '/assets/home.html?from=1']) {
      const app = at === APP, name = app ? 'the app' : 'Home opened for the guide';
      let release;
      hold = new Promise(r => { release = r; });
      await page.goto(at, { waitUntil: 'commit' });
      await page.waitForFunction(() => document.documentElement.classList.contains('guidewait'));
      if (!await has('faded')) fail(name + ' did not start dark: ' + await cls());
      // LG waits for something painted before it shows the window, and at 0 nothing is.
      const dark = await page.evaluate(() => +getComputedStyle(document.getElementById('stage')).opacity);
      if (!(dark > 0.0005 && dark < 0.0019)) fail(name + ' starts at an opacity of ' + dark + ': LG has to see it painted, and nobody else');
      await page.waitForTimeout(1800);
      if (!await has('faded')) fail(name + ' came in before its guide');
      release(); hold = null;
      await guideUp();
      await page.waitForFunction(() => !document.documentElement.classList.contains('faded'), null, { timeout: 3000 }).catch(() => fail(name + ' stayed dark with its guide up'));
      for (const c of ['in', 'tone-black'].concat(app ? ['iptvapp'] : [])) if (!await has(c)) fail(name + ' lost or never had ' + c + ': ' + await cls());
      await page.waitForTimeout(400);
    }

    // Drawn before LG's window is on screen, it waits for that: for the window's focus, or not for ever. The page's load is held back here.
    await page.route('**/never-loads.png', () => {});
    await page.addInitScript(() => {
      if (!/held=/.test(location.search)) return;
      document.addEventListener('DOMContentLoaded', () => { document.body.appendChild(new Image()).src = '/never-loads.png'; });
      const seen = window.seen = {};
      new MutationObserver(() => {
        const root = document.documentElement;
        if (root.classList.contains('guidewait')) seen.waited = true;
        else if (seen.waited && !seen.drawn) { seen.drawn = Date.now(); if (/held=focus/.test(location.search)) setTimeout(() => window.dispatchEvent(new Event('focus')), 100); }
        if (seen.drawn && !root.classList.contains('faded') && !seen.shown) seen.shown = Date.now();
      }).observe(document, { attributes: true, attributeFilter: ['class'], subtree: true });
    });
    for (const by of ['focus', 'time']) {
      await page.goto(APP + '&held=' + by, { waitUntil: 'commit' });
      const seen = await page.waitForFunction(() => window.seen && window.seen.shown && window.seen, null, { timeout: 8000 }).then(h => h.jsonValue()).catch(() => null);
      const took = seen && seen.shown - seen.drawn;
      if (!seen) fail('held back from loading, it stayed dark');
      else if (by === 'focus' ? took < 95 || took > 280 : took < 290) fail('drawn before it was on screen, it came in after ' + took + ' ms, by ' + by);
    }

    // Back: out with the guide still up, then closed. Keys on the way are not taken.
    await page.goto(APP);
    await guideUp();
    await page.waitForFunction(() => !document.documentElement.classList.contains('faded'));
    let at = await press(461);
    if (!await has('faded') || !await has('fades')) fail('Back did not fade the app out: ' + await cls());
    if (await closes()) fail('the app closed before its fade');
    if (!await page.locator('#stage.guiding').count()) fail('the guide went before the fade');
    await press(13);
    await press(461);
    await page.waitForFunction(() => window.closes.length, null, { timeout: 3000 }).catch(() => fail('the app did not close after its fade'));
    const shut = await page.evaluate(() => window.closes);
    if (shut[0] - at < 300) fail('closed ' + (shut[0] - at) + ' ms after Back');
    if (await page.locator('#stage.playing').count()) fail('OK on the way out opened a channel');

    // Opened again on the way out, it stays.
    await page.goto(APP);
    await guideUp();
    await press(461);
    await page.evaluate(() => window.launched({ glasshouse: 'guide' }));
    await page.waitForTimeout(700);
    if (await closes() || await has('faded') || !await page.locator('#stage.guiding .gr.focus').count()) fail('opened again on its way out, the app did not stay: ' + await cls());

    // Back to the app it was opened over, after the fade.
    backs.length = 0;
    await page.goto(APP + '&from=1');
    await guideUp();
    at = await press(461);
    if (!await has('faded')) fail('going back to an app did not fade');
    await waitUntil(page, () => backs.length > 0);
    if (backs.length !== 1 || backs[0].id !== 'netflix' || backs[0].at - at < 300) fail('going back sent ' + JSON.stringify(backs));
    await page.waitForFunction(() => window.closes.length, null, { timeout: 3000 }).catch(() => fail('the app did not close after going back'));

    // Off screen it goes dark, and comes back in.
    await page.goto(APP);
    await guideUp();
    await visible(true);
    await page.waitForFunction(() => document.documentElement.classList.contains('faded'), null, { timeout: 3000 }).catch(() => fail('off screen, the app was not left dark'));
    await visible(false);
    await page.evaluate(() => window.launched({ glasshouse: 'guide' }));
    await guideUp();
    await page.waitForFunction(() => !document.documentElement.classList.contains('faded'), null, { timeout: 3000 }).catch(() => fail('back on screen, the app stayed dark'));

    // Without the choice, as it was.
    fade = false;
    await page.goto(APP);
    await guideUp();
    await page.goto(APP);
    await guideUp();
    if (await has('faded') || await has('fades')) fail('it faded without being asked to: ' + await cls());
    at = await press(461);
    await page.waitForFunction(() => window.closes.length, null, { timeout: 2000 }).catch(() => fail('without fading, Back did not close the app'));
    if (await page.evaluate(() => window.closes[0]) - at > 150) fail('without fading, closing was held up');
  } catch (e) { fail(e.message); } finally { await page.close(); }
}

async function visitIptvFirstRun(browser, base, problems) {
  const fail = m => problems.push('IPTV first run: ' + m);
  const posts = [];
  let playlists = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/iptv/**', r => {
    const url = new URL(r.request().url());
    const reply = body => r.fulfill({ json: body });
    if (r.request().method() === 'POST' && url.pathname.endsWith('/playlists')) {
      const body = JSON.parse(r.request().postData() || '{}');
      posts.push(body);
      playlists = [{ id: 'p1', kind: 'm3u', label: body.label, ready: true, channels: 2182, groups: 97 }];
      return reply({ ok: true });
    }
    if (url.pathname.endsWith('/playlists')) return reply({ ok: true, writable: true, canOpen: true, lineup: 0, playlists });
    if (url.pathname.endsWith('/lineup')) return reply({ ok: true, channels: [], sections: [], favourites: [], lists: [] });
    if (url.pathname.endsWith('/reminders')) return reply({ ok: true, reminders: [] });
    if (url.pathname.endsWith('/recordings')) return reply({ ok: true, recordings: [] });
    return reply({ ok: true });
  });
  try {
    await page.goto(base + '/?tab=iptv');
    const free = page.locator('#iptvpane .iptv-free button.iptv-primary');
    await free.waitFor();
    await free.click();
    await page.waitForSelector('#iptvpane .iptv-hero button.iptv-primary:has-text("Pick channels")');
    const added = posts[0] || {};
    if (added.action !== 'add' || added.kind !== 'm3u' || added.label !== 'Free-TV' || !/^https:\/\/raw\.githubusercontent\.com\/Free-TV\//.test(added.url || '')) {
      fail('Add Free-TV sent ' + JSON.stringify(added));
    }
    const heads = await page.locator('#iptvpane .pv-sec').allTextContents();
    if (heads.some(h => /Opening IPTV|Guide and playback/.test(h))) fail('settings for channels were shown with an empty lineup: ' + JSON.stringify(heads));
    if (await page.locator('#iptvpane button:has-text("Open guide on TV")').count()) fail('Open guide on TV was offered with an empty lineup');
    // The add form switches between the three kinds of source without going back.
    await page.locator('#iptvpane button:has-text("Add an M3U link")').click();
    await page.locator('.home-tv-kinds button:has-text("Xtream login")').click();
    if (!await page.locator('#home-tv-user').isVisible()) fail('the form did not switch to an Xtream login');
    await page.locator('.home-tv-kinds button:has-text("Tuner on your network")').click();
    await page.locator('.home-tv-tuners button:has-text("HDHomeRun")').click();
    await page.fill('#home-tv-server', '192.0.2.10');
    await page.fill('#home-tv-guide', 'https://example.org/main.xml');
    await page.locator('details.home-tv-field summary').click();
    const labels = await page.locator('details.home-tv-field label.home-tv-field > span').allTextContents();
    if (labels.join('|') !== 'Extra guide 1|Extra guide 2|Extra guide 3') fail('unexpected guide labels: ' + labels);
    await page.fill('#home-tv-extra-0', 'https://example.org/extra.xml.gz');
    await page.locator('#iptvpane button:has-text("Add and read it")').click();
    if (!await waitUntil(page, () => posts.length > 1) || posts[1].guide !== 'https://example.org/main.xml' ||
        posts[1].extraGuides[0] !== 'https://example.org/extra.xml.gz') fail('the tuner lost its guide order');
  } catch (e) {
    fail(e.message);
  }
  await page.close();
}

// Editing an internet radio source starts from the country it was added for,
// and saving it with nothing changed keeps that country's stations and its name.
// A name made from the country follows a new one.
async function visitRadioCountry(browser, base, problems) {
  const fail = m => problems.push('Internet radio country: ' + m);
  const posts = [];
  const radio = (id, label, country) => ({ id, kind: 'radiobrowser', label, country, ready: true, channels: 200, groups: 12 });
  const playlists = [radio('p1', 'Radio (PL)', 'PL'), radio('p2', 'Kitchen', '')];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/iptv/**', r => {
    const url = new URL(r.request().url());
    const reply = body => r.fulfill({ json: body });
    if (r.request().method() === 'POST' && url.pathname.endsWith('/playlists')) {
      posts.push(JSON.parse(r.request().postData() || '{}'));
      return reply({ ok: true });
    }
    if (url.pathname.endsWith('/playlists')) return reply({ ok: true, writable: true, canOpen: true, lineup: 0, playlists });
    if (url.pathname.endsWith('/lineup')) return reply({ ok: true, channels: [], sections: [], favourites: [], lists: [] });
    if (url.pathname.endsWith('/reminders')) return reply({ ok: true, reminders: [] });
    if (url.pathname.endsWith('/recordings')) return reply({ ok: true, recordings: [] });
    return reply({ ok: true });
  });
  try {
    await page.goto(base + '/?tab=iptv');
    for (const [id, country] of [['p1', 'PL'], ['p2', '']]) {
      await page.locator(`#iptvpane button[onclick*="'radiobrowser', '${id}'"]`).click();
      const shown = await page.locator('#home-tv-radio-country').inputValue();
      if (shown !== country) fail('editing ' + id + ' showed "' + shown + '", not "' + country + '"');
      await page.evaluate(() => homeTvSave());
      const sent = posts.pop() || {};
      // No link: one from before the limit went up keeps its 200 stations.
      if (sent.action !== 'edit' || sent.id !== id || sent.url !== undefined) fail('saving ' + id + ' unchanged sent ' + JSON.stringify(sent));
      // Blank, the server keeps the name there is.
      if (sent.label !== (id === 'p1' ? 'Radio (PL)' : '')) fail('saving ' + id + ' unchanged named it "' + sent.label + '"');
    }
    await page.locator(`#iptvpane button[onclick*="'radiobrowser', 'p1'"]`).click();
    await page.selectOption('#home-tv-radio-country', 'DE');
    await page.evaluate(() => homeTvSave());
    const moved = posts.pop() || {};
    if (moved.label !== 'Radio (DE)' || !(moved.url || '').includes('/bycountrycodeexact/DE?limit=1000&')) fail('a new country sent ' + JSON.stringify(moved));
    await page.evaluate(() => homeTvOpenForm('radiobrowser'));
    await page.selectOption('#home-tv-radio-country', '');
    await page.evaluate(() => homeTvSave());
    const world = posts.pop() || {};
    if (world.action !== 'add' || !(world.url || '').includes('/topclick/1000?')) fail('a new worldwide source sent ' + JSON.stringify(world));
  } catch (e) {
    fail(e.message.split('\n')[0]);
  } finally { await page.close(); }
}

/*
 * Internet radio stations picked one by one: found by name, added, taken out and saved, with the name
 * typed kept throughout, and a source of them opened again with the same ones.
 */
async function visitRadioStations(browser, base, problems) {
  const fail = m => problems.push('choosing radio stations: ' + m);
  const posts = [], asked = [];
  const id = n => String(n).padStart(8, '0') + '-aaaa-4aaa-8aaa-111111111111';
  const found = [{ id: id(1), name: 'Harbour <b>Jazz</b>', country: 'BR', place: 'Bahia', codec: 'mp3', bitrate: 128 },
    { id: id(2), name: 'Hill Jazz', country: 'DE', place: '', codec: 'aac', bitrate: 64 }, { id: id(3), name: 'River Jazz', country: '', place: '', codec: '', bitrate: 0 }];
  const playlists = [{ id: 'p1', kind: 'radiobrowser', label: 'Mine', country: null, stations: 2, ready: true, channels: 2, groups: 1 }];
  let kept = [{ id: id(2), name: 'Hill Jazz' }, { id: id(9), name: 'Lake FM' }], offline = false;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(4000);
  page.on('pageerror', e => fail(e.message));
  await page.route('**/api/iptv/**', r => {
    const url = new URL(r.request().url()), at = url.pathname.split('/').pop();
    const reply = body => r.fulfill({ json: body });
    if (r.request().method() === 'POST' && at === 'playlists') {
      posts.push(JSON.parse(r.request().postData() || '{}'));
      return reply({ ok: true });
    }
    if (at === 'playlists') return reply({ ok: true, writable: true, canOpen: true, lineup: 0, playlists });
    if (at === 'radio' && url.searchParams.get('pl')) return reply({ ok: true, stations: kept });
    if (at === 'radio') {
      asked.push(url.searchParams.get('q') + '/' + url.searchParams.get('cc'));
      return reply(offline ? { ok: false, error: 'no network' } : { ok: true, more: true, stations: found });
    }
    if (at === 'lineup') return reply({ ok: true, channels: [], sections: [], favourites: [], lists: [] });
    if (at === 'reminders') return reply({ ok: true, reminders: [] });
    if (at === 'recordings') return reply({ ok: true, recordings: [] });
    return reply({ ok: true });
  });
  const names = () => page.locator('#home-tv-stations .prot-title:not(.home-tv-stations-n)').allTextContents();
  const count = async (want, when) => {
    const got = await page.locator('.home-tv-stations-n').textContent();
    if (!got.includes(want)) fail(when + ' counted "' + got + '", not ' + want);
  };
  try {
    await page.goto(base + '/?tab=iptv');
    await page.waitForFunction(() => document.querySelector('#iptvpane button[onclick*="\'radiobrowser\'"]'));
    await page.evaluate(() => homeTvOpenForm('radiobrowser'));
    await page.fill('#home-tv-label', 'Evening');
    await page.locator('.home-tv-radio-which .chip').nth(1).click();
    if (await page.inputValue('#home-tv-label') !== 'Evening') fail('the name typed was lost on choosing stations');
    await page.selectOption('#home-tv-station-cc', 'BR');
    await page.fill('#home-tv-station-q', 'jazz');
    await page.press('#home-tv-station-q', 'Enter');
    const rows = page.locator('#home-tv-stations-found .prot-row');
    await rows.nth(2).waitFor();
    if (asked.join() !== 'jazz/BR') fail('searched for ' + asked.join());
    const first = await rows.nth(0).locator('.prot-main').textContent();
    if (!first.startsWith('Harbour <b>Jazz</b>') || !/Bahia.*Brazil.*MP3.*128 kbps/.test(first)) fail('the first station read "' + first + '"');
    await rows.nth(0).locator('button').click();
    await rows.nth(2).locator('button').click();
    if (!await rows.nth(0).locator('button').isDisabled()) fail('a station already chosen could be added again');
    await count('2 of 200', 'two added');
    await page.locator('#home-tv-stations button').nth(0).click();
    if ((await names()).join() !== 'River Jazz') fail('after one was taken out the list read ' + (await names()).join());
    if (await rows.nth(0).locator('button').isDisabled()) fail('a station taken out could not be added again');
    if (await page.inputValue('#home-tv-station-q') !== 'jazz') fail('the search typed was lost');
    offline = true;
    await page.press('#home-tv-station-q', 'Enter');
    await page.locator('#home-tv-stations-found .err-note').waitFor();
    if ((await names()).join() !== 'River Jazz') fail('a failed search lost the stations chosen');
    await page.evaluate(() => homeTvSave());
    const sent = posts.pop() || {};
    if (sent.action !== 'add' || sent.label !== 'Evening' || sent.url || JSON.stringify(sent.stations) !== JSON.stringify([{ id: id(3), name: 'River Jazz' }])) fail('saving sent ' + JSON.stringify(sent));
    // Edited: the same stations, with no way over to a country's list.
    await page.locator(`#iptvpane button[onclick*="'radiobrowser', 'p1'"]`).click();
    await page.waitForFunction(() => document.querySelectorAll('#home-tv-stations .prot-row').length === 2);
    if (await page.locator('.home-tv-radio-which').count()) fail('editing offered a country list');
    await page.evaluate(() => homeTvSave());
    const edited = posts.pop() || {};
    if (edited.action !== 'edit' || edited.id !== 'p1' || JSON.stringify(edited.stations) !== JSON.stringify(kept)) fail('saving unchanged sent ' + JSON.stringify(edited));
    // Full, nothing more can be added.
    kept = Array.from({ length: 200 }, (_, i) => ({ id: id(100 + i), name: 'Station ' + i }));
    offline = false;
    await page.locator(`#iptvpane button[onclick*="'radiobrowser', 'p1'"]`).click();
    await page.waitForFunction(() => document.querySelectorAll('#home-tv-stations .prot-row').length === 200);
    await page.fill('#home-tv-station-q', 'jazz');
    await page.press('#home-tv-station-q', 'Enter');
    await rows.nth(2).waitFor();
    if (await page.locator('#home-tv-stations-found button:not([disabled])').count()) fail('a full list took another station');
    await page.setViewportSize({ width: 390, height: 844 });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) fail('on a phone the page is ' + wide + 'px too wide');
  } catch (e) {
    fail(e.message.split('\n')[0]);
  } finally { await page.close(); }
}

/*
 * The guide's search in the Glasshouse IPTV app: shown, still there after a
 * heartbeat and a new catalogue, and left for the guide as it was, still
 * knowing the input it was opened over, or for the channel found.
 */
async function visitIptvAppSearch(browser, base, problems) {
  const fail = m => problems.push('search in the IPTV app: ' + m);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail(e.message));
  page.setDefaultTimeout(4000);
  await page.addInitScript(() => {
    window.closes = 0;
    window.close = () => { window.closes++; };
    HTMLMediaElement.prototype.load = HTMLMediaElement.prototype.pause = function () {};
  });
  const own = [1, 2, 3].map(n => ({ id: 'p1:x' + n, pl: 'p1', key: 'x' + n, sid: 's0000000a', number: String(n), name: 'Harbour ' + n, group: 'News', fav: true }));
  // One of the TV's own channels, which opens in LG's Live TV once the PIN is given.
  own.push({ id: 'p0000000000:t1', pl: 'p0000000000', key: 't1', sid: 's0000000a', number: '4', name: 'Hill 1', group: 'satellite', tuner: 'satellite', locked: true });
  const layout = { rows: ['app', 'iptv'], order: { app: [], dev: [], ch: [], iptv: [] }, sort: {}, hidden: { app: [], dev: [], ch: [], iptv: [] },
    channels: [], hintSeen: true, searchHintSeen: true, livePreview: false };
  let version = 1, read = 0, found = 'p1:x3';
  const opens = [];
  page.on('request', q => { if (/\/api\/home\/open$/.test(q.url()) && q.postDataJSON().kind === 'back') opens.push(q.postDataJSON().id); });
  await page.route('**/api/iptv/**', r => r.fulfill({ json: /\/lineup/.test(r.request().url())
    ? { ok: true, revision: 1, channels: own, favourites: own.map(c => c.id), lists: [{ id: 'mine', name: 'Mine', ids: own.map(c => c.id) }], max: 4000, maxFavourites: 60,
      sections: [{ id: 's0000000a', kind: 'picks', pl: 'p1', name: '', start: 1, end: 4, count: 4, state: 'ready' }] }
    : /\/schedule/.test(r.request().url()) ? [] : { ok: true, guide: {}, reminders: [], recordings: [], series: [], events: [], programmes: [], channels: [found] } }));
  await page.route('**/api/home/**', r => {
    if (!/\/catalogue/.test(r.request().url())) return r.fulfill({ json: { ok: true, build: 'tv', layoutVersion: version, kind: null, front: true } });
    read = version;
    return r.fulfill({ json: { ok: true, rev: 'a' + version, layoutVersion: version, layout, apps: [{ id: 'app0', title: 'App 0' }], channels: [], devices: [], iptv: own,
      iptvStatus: { count: 3, lineup: 3, lineupRevision: 1 }, sources: { apps: true, devices: true, channels: 1, iptv: true },
      order: { app: ['app0'], dev: [], ch: [], iptv: own.map(c => c.id) } } });
  });
  const press = keyCode => page.evaluate(keyCode => {
    for (const type of ['keydown', 'keyup']) (document.activeElement || document).dispatchEvent(new KeyboardEvent(type, { keyCode, bubbles: true }));
  }, keyCode);
  const shown = () => page.evaluate(() => /\bfinding\b/.test(document.getElementById('stage').className) && getComputedStyle(document.getElementById('query')).visibility === 'visible' && !window.closes);
  const search = async () => {
    await press(406);
    if (!await waitUntil(page, shown)) throw new Error('Blue did not show it, or closed the app');
  };
  try {
    await page.goto(base + '/assets/home.html?mode=iptv');
    await page.waitForSelector('#stage.guiding #gBody .gr.focus[data-g="0"]');
    // Another tab than the first, and its second channel.
    for (const k of [38, 39, 40, 40]) await press(k);
    await page.waitForSelector('#gBody .gr.focus[data-g="1"]');
    const tab = () => page.evaluate(() => (document.querySelector('#gTabs [data-gt].on') || {}).textContent);
    const from = await tab();
    if (from === 'All') fail('the guide has no second tab');
    version = 2;
    await search();
    if (!await waitUntil(page, () => read === 2, 8000)) fail('no heartbeat came');
    await page.waitForTimeout(200);
    if (!await shown()) fail('it was gone after a heartbeat and a new catalogue');
    const guideAgain = async what => {
      await page.waitForSelector('#stage.guiding #gBody .gr.focus[data-g="1"]', { timeout: 3000 }).catch(() => fail(what + ' did not go back to the guide, on its channel'));
      if (await tab() !== from) fail(what + ' went to the tab "' + await tab() + '", not "' + from + '"');
    };
    const keyboardGone = () => page.evaluate(() => document.dispatchEvent(new CustomEvent('keyboardStateChange', { detail: { visibility: false } })));
    await press(461);
    await guideAgain('Back');
    await search();
    await keyboardGone();
    await guideAgain('closing the keyboard with nothing found');
    // What was found stays as the TV's keyboard closes with its own Back.
    const find = async () => {
      await search();
      await page.fill('#query', 'harbour or hill');
      await page.waitForSelector('#hits .hit').catch(() => fail('no hit for what was typed'));
      await keyboardGone();
      if (!await shown() || !await page.locator('#hits .hit').count()) fail('closing the keyboard took what was found away');
    };
    const plays = what => page.waitForSelector('#stage.playing', { timeout: 3000 }).catch(() => fail(what + ' did not play the channel found'));
    await find();
    await press(13);
    await plays('OK');
    await page.evaluate(() => { document.getElementById('player').className = ''; });
    await press(461);
    await page.waitForSelector('#stage.guiding #gBody .gr.focus[data-g="2"]', { timeout: 3000 }).catch(() => fail('Back from the channel found did not show the guide on it'));
    await find();
    await page.click('#hits .hit .ttl');
    await plays('a click');
    if (await page.evaluate(() => window.closes)) fail('the app was closed');
    // Opened again over an input, and searched: the PIN pad over the guide, and Back still goes to the input.
    found = 'p0000000000:t1';
    await page.goto(base + '/assets/home.html?mode=iptv');
    await page.waitForSelector('#stage.guiding #gBody .gr.focus');
    await page.evaluate(() => {
      window.PalmSystem = { launchParams: '{"glasshouse":"guide","press":"1","from":"com.webos.app.hdmi1"}' };
      document.dispatchEvent(new Event('webOSRelaunch'));
    });
    await find();
    await press(13);
    await page.waitForSelector('#stage.guiding #pinpad.on', { timeout: 3000 }).catch(() => fail('a locked channel of the TV\'s did not ask for the PIN over the guide'));
    await press(461);
    if (await page.evaluate(() => window.closes)) fail('the app was closed with a locked channel chosen');
    await press(461);
    if (!await waitUntil(page, () => opens.length) || opens.join() !== 'com.webos.app.hdmi1') fail('after a search Back asked for "' + opens.join() + '", not the input');
  } catch (e) { fail(e.message.split('\n')[0]); }
  await page.close();
}

// The Glasshouse IPTV app's settings are offered only with it on the TV, and are saved.
async function visitIptvOpenLast(browser, base, problems) {
  const fail = m => problems.push('IPTV open on the last channel: ' + m);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  const posts = [];
  let installed = false, startOnIptv = false, startOffered = true;
  const channel = { id: 'p1:x1', pl: 'p1', key: 'x1', sid: 's00000001', number: '101', name: 'Harbour News', group: 'News' };
  await page.route('**/api/iptv/**', r => {
    const pathname = new URL(r.request().url()).pathname;
    const reply = body => r.fulfill({ json: body });
    if (pathname.endsWith('/app')) return reply({ ok: true, supported: true, installed, startOnIptv, startOnIptvAvailable: startOffered });
    if (pathname.endsWith('/playlists')) return reply({ ok: true, writable: true, canOpen: true, lineup: 1, playlists: [{ id: 'p1', label: 'Harbour TV', ready: true, channels: 1 }] });
    if (pathname.endsWith('/lineup')) return reply({ ok: true, channels: [channel], favourites: [], lists: [],
      sections: [{ id: 's00000001', kind: 'group', pl: 'p1', group: 'News', name: '', from: 101, start: 101, end: 101, count: 1, state: 'ready' }] });
    return reply({ ok: true, reminders: [], recordings: [] });
  });
  await page.route('**/api/home/layout', async r => {
    if (r.request().method() !== 'POST') return r.fallback();
    const body = JSON.parse(r.request().postData() || '{}');
    posts.push(body);
    return r.fulfill({ json: { ok: true, layout: body } });
  });
  await page.route('**/api/home/start-on-iptv', async r => {
    startOnIptv = JSON.parse(r.request().postData() || '{}').startOnIptv;
    return r.fulfill({ json: { ok: true } });
  });
  try {
    for (installed of [false, true]) {
      await page.goto(base + '/?tab=iptv');
      const settings = page.locator('#iptvpane button:text-is("Settings")');
      await page.waitForSelector('#iptv-app-btn, #iptvpane button:text-is("Settings")', { state: 'attached' });
      if (await settings.count()) await settings.first().click();
      await page.waitForSelector('#iptv-app-btn');
      if (await page.locator('#iptv-open-last').count() !== (installed ? 1 : 0)) fail('offered wrongly with the app ' + (installed ? 'on' : 'off') + ' the TV');
    }
    await page.click('#iptv-open-last');
    if (!await waitUntil(page, async () => await page.locator('#iptv-open-last').textContent() === 'On')) fail('the switch did not turn on');
    if (JSON.stringify(posts) !== '[{"iptvOpenLast":true}]') fail('sent ' + JSON.stringify(posts));
    await page.click('#iptv-back-previous');
    if (!await waitUntil(page, async () => await page.locator('#iptv-back-previous').textContent() === 'On')) fail('Back goes to the previous channel did not turn on');
    if (JSON.stringify(posts[1]) !== '{"iptvBackPrevious":true}') fail('sent ' + JSON.stringify(posts[1]));
    await page.click('#iptv-start-on');
    if (!await waitUntil(page, async () => await page.locator('#iptv-start-on').textContent() === 'On')) fail('Start on Glasshouse IPTV did not turn on');
    if (startOnIptv !== true) fail('Start on Glasshouse IPTV sent ' + startOnIptv);
    startOffered = false;
    await page.goto(base + '/?tab=iptv');
    await page.waitForSelector('#iptv-app-btn, #iptvpane button:text-is("Settings")', { state: 'attached' });
    if (await page.locator('#iptvpane button:text-is("Settings")').count()) await page.locator('#iptvpane button:text-is("Settings")').first().click();
    await page.waitForSelector('#iptv-open-last');
    if (await page.locator('#iptv-start-on').count()) fail('Start on Glasshouse IPTV was offered where it is not available');
  } catch (e) {
    fail(e.message);
  }
  await page.close();
}

async function visitIptvChannels(browser, base, problems) {
  const fail = m => problems.push('IPTV channels: ' + m);
  const posts = [];
  const channels = [
    { id: 'p1:x1', pl: 'p1', key: 'x1', sid: 's00000001', number: '101', name: 'Harbour News', group: 'UK | News' },
    { id: 'p1:x2', pl: 'p1', key: 'x2', sid: 's00000001', number: '102', name: 'World Today', group: 'UK | News' }
  ];
  const lineup = () => ({ ok: true, revision: posts.length, max: 2000, maxFavourites: 60, cut: false,
    sections: [{ id: 's00000001', kind: 'group', pl: 'p1', group: 'UK | News', name: '', from: 101, start: 101, end: 102, count: 2, state: 'ready', except: 0, playlist: 'Harbour TV' }],
    channels: channels.map(c => Object.assign({}, c, { fav: posts.some(p => p.action === 'star' && p.id === c.id) })),
    favourites: posts.filter(p => p.action === 'star').map(p => p.id), lists: [] });
  const route = async page => page.route('**/api/iptv/**', r => {
    const url = new URL(r.request().url());
    const reply = body => r.fulfill({ json: body });
    if (r.request().method() === 'POST') {
      const body = JSON.parse(r.request().postData() || '{}');
      posts.push(body);
      return reply({ ok: true, section: body.action === 'add-group' ? 's00000002' : null });
    }
    if (url.pathname.endsWith('/playlists')) return reply({ ok: true, writable: true, playlists: [{ id: 'p1', label: 'Harbour TV', ready: true, channels: 20000, groups: 3 }] });
    if (url.pathname.endsWith('/groups')) return reply({ ok: true, total: 3, channels: 20000,
      groups: [{ name: 'UK | News', count: 2, section: 's00000001', inLineup: 2 }, { name: 'UK | Sport', count: 2 }, { name: 'DE | Sport', count: 9, hidden: true }] });
    if (url.pathname.endsWith('/lineup')) return reply(lineup());
    if (url.pathname.endsWith('/browse')) return reply({ ok: true, total: 2, page: 0, channels: [
      { key: 'x7', name: 'Harbour Sport 1', group: 'UK | Sport', pl: 'p1' }, { key: 'x8', name: 'Harbour Sport 2', group: 'UK | Sport', pl: 'p1' }] });
    return reply({ ok: true });
  });
  let page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => fail(e.message));
  try {
    await route(page);
    await page.goto(base + '/?tab=home&tv=channels');
    await page.waitForSelector('#tvm:not([hidden]) .tvm-g');
    if (await page.locator('.tvm-g').count() !== 2) fail('the hidden group was listed');
    // Shown as "Sport" under a "UK" heading: found by the provider's own name.
    await page.click('.tvm-g[data-sel="UK | Sport"] .tvm-g-open');
    if (await page.locator('.tvm-g-pre:has-text("UK")').count() !== 1) fail('the groups were not put under their country');
    await page.waitForSelector('.tvm-c');
    if (await page.locator('.tvm-c').count() !== 2) fail('the group\'s channels were not listed');
    await page.click('button:has-text("Add the whole group")');
    await waitUntil(page, () => posts.some(p => p.action === 'add-group' && p.group === 'UK | Sport' && p.pl === 'p1'));
    if (!posts.some(p => p.action === 'add-group' && p.group === 'UK | Sport' && p.pl === 'p1')) fail('Add the whole group did not add it: ' + JSON.stringify(posts));
    // A section folded away is opened; with none, page.click would wait out its 30 s.
    const folded = page.locator('.tvm-sec button[aria-expanded="false"]');
    if (await folded.count()) await folded.first().click();
    await page.waitForSelector('.tvm-lc .star');
    await page.locator('.tvm-lc .star').first().click();
    await waitUntil(page, () => posts.some(p => p.action === 'star' && p.id === 'p1:x1'));
    if (!posts.some(p => p.action === 'star' && p.id === 'p1:x1')) fail('the star did not star the channel');
    // A run selected with Shift, and the bar adding all of it in one edit.
    await page.click('.tvm-c >> nth=0');
    await page.click('.tvm-c >> nth=1', { modifiers: ['Shift'] });
    await page.waitForSelector('#tvm-dock:not([hidden])');
    await page.click('#tvm-dock button:has-text("Add 2 to the lineup")');
    await waitUntil(page, () => posts.some(p => p.action === 'add' && p.channels && p.channels.length === 2));
    if (!posts.some(p => p.action === 'add' && p.channels && p.channels.length === 2)) fail('the bar did not add the selected channels in one edit: ' + JSON.stringify(posts.slice(-1)));
    // A lineup channel selected, Delete takes it out; Escape clears a selection before it closes the page.
    await page.click('.tvm-lc .tvm-c-name >> nth=1');
    await page.keyboard.press('Delete');
    await waitUntil(page, () => posts.some(p => p.action === 'remove' && p.ids && p.ids[0] === 'p1:x2'));
    if (!posts.some(p => p.action === 'remove' && p.ids && p.ids[0] === 'p1:x2')) fail('Delete did not take the selected channel out');
    await page.click('.tvm-lc .tvm-c-name >> nth=0');
    await page.keyboard.press('Escape');
    if (await page.locator('#tvm').isHidden()) fail('Escape closed the page rather than clearing the selection');
    await page.keyboard.press('Escape');
    await waitUntil(page, () => page.locator('#tvm').isHidden());
    if (!(await page.locator('#tvm').isHidden())) fail('Escape did not close the page');
    if (/tv=channels/.test(page.url())) fail('the address still opens the page');
    await page.route('**/api/iptv/playlists', r => r.fulfill({ json: { ok: true, writable: true,
      playlists: [{ id: 'p1', label: 'Harbour TV', ready: true, channels: 2 }, { id: 'p2', label: 'Second TV', ready: true, channels: 1 }] } }));
    let hold = false, release;
    let received;
    const held = new Promise(resolve => { received = resolve; });
    await page.route('**/api/iptv/groups?pl=*', async r => {
      const first = new URL(r.request().url()).searchParams.get('pl') === 'p1';
      if (first && hold) {
        received();
        await new Promise(resolve => { release = resolve; });
      }
      await r.fulfill({ json: { ok: true, total: 1, channels: 1, groups: [{ name: first ? 'UK | News' : 'FR | News', count: 1 }] } });
    });
    await page.goto(base + '/?tab=home&tv=channels');
    await page.waitForSelector('.tvm-g[data-sel="UK | News"]');
    await page.selectOption('#tvm-pl', 'p2');
    await page.waitForSelector('.tvm-g[data-sel="FR | News"]');
    hold = true;
    await page.selectOption('#tvm-pl', 'p1');
    await held;
    await page.selectOption('#tvm-pl', 'p2');
    await page.waitForSelector('.tvm-g[data-sel="FR | News"]');
    const late = page.waitForResponse(r => new URL(r.url()).pathname === '/api/iptv/groups' && new URL(r.url()).searchParams.get('pl') === 'p1');
    release();
    await late;
    await page.waitForTimeout(100);
    if (await page.locator('.tvm-g[data-sel="UK | News"]').count()) fail('a late reply replaced the chosen provider’s groups');
  } finally { await page.close(); }
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => fail(e.message));
  try {
    await route(page);
    await page.goto(base + '/?tab=home&tv=channels');
    await page.waitForSelector('#tvm-tabs button');
    const shown = await page.locator('.tvm-pane').evaluateAll(els => els.filter(e => getComputedStyle(e).display !== 'none').length);
    if (shown !== 1) fail(shown + ' panes shown at once on a phone');
    await page.click('#tvm-tabs button[data-pane="lineup"]');
    if (!(await page.locator('.tvm-pane[data-pane="lineup"]').isVisible())) fail('the Lineup tab did not show the lineup');
    await page.clock.install();
    const browsed = [];
    await page.route('**/api/iptv/groups?*', r => r.fulfill({ json: { ok: true, total: 3, channels: 3,
      groups: [{ name: 'Sports', count: 1, band: 'tv' }, { name: 'News', count: 1, band: 'tv' }, { name: 'Jazz', count: 1, band: 'radio' }] } }));
    await page.route('**/api/iptv/browse?*', r => {
      const params = new URL(r.request().url()).searchParams;
      const group = params.get('group'), radio = group === 'Jazz';
      browsed.push([group, params.get('quality')]);
      return r.fulfill({ json: { ok: true, total: 1, qualities: radio ? { aac: 1 } : { hd: 1 },
        channels: [{ key: 'x7', name: group, group, pl: 'p1', radio }] } });
    });
    await page.reload();
    const open = async name => {
      await page.click('#tvm-tabs [data-pane="groups"]');
      await page.click('.tvm-g[data-sel="' + name + '"] .tvm-g-open');
      await page.waitForSelector('.tvm-c');
    };
    await open('Sports');
    await page.click('.tvm-quality button:has-text("HD")');
    await page.waitForSelector('.tvm-c');
    await open('News');
    await open('Jazz');
    await page.click('.tvm-quality button:has-text("AAC")');
    await page.waitForSelector('.tvm-c');
    await open('Sports');
    if (JSON.stringify(browsed) !== '[["Sports",null],["Sports","hd"],["News","hd"],["Jazz",null],["Jazz","aac"],["Sports",null]]')
      fail('quality filters did not follow the group type: ' + JSON.stringify(browsed));
    await page.evaluate(() => {
      const search = document.getElementById('tvm-find');
      search.value = 'Sports';
      search.dispatchEvent(new Event('input'));
      document.querySelector('.tvm-g[data-sel="News"] .tvm-g-open').click();
    });
    await page.clock.fastForward(500);
    if (await page.inputValue('#tvm-find') || !await page.locator('.tvm-g.on[data-sel="News"]').count() ||
        !/News/.test(await page.locator('.tvm-ch-head h3').textContent())) fail('a delayed search replaced the group');
  } finally { await page.close(); }
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => fail('TV app: ' + e.message));
  try {
    await route(page);
    await page.route('**/api/home?*', r => r.fulfill({ json: {
      ok: true, supported: { ok: true }, enabled: true, writable: true,
      layout: { rows: ['iptv'], order: { iptv: [] }, sort: { iptv: 'recent' }, hidden: {}, channels: [] },
      catalogue: { apps: [], devices: [], channels: [], sources: { iptv: true },
        order: { iptv: ['p1:x2', 'p1:x1'] }, iptv: channels }
    } }));
    await page.goto(base + '/assets/dashboard.html?tab=home');
    await page.locator('#rows .row').filter({ hasText: /^IPTV/ }).first().click();
    const peek = await page.locator('#hintPeek span').allTextContents();
    if (peek.join(',') !== 'World Today,Harbour News') fail('TV app: the row preview did not follow Last opened order: ' + peek.join(','));
    // The IPTV tab: a channel found and added with the arrows and OK alone, and Back out a step at a time.
    await page.goto(base + '/assets/dashboard.html?tab=iptv');
    await page.waitForFunction(() => rows.some(r => r.act === 'iptvFind'));
    await page.evaluate(() => { sel = rows.findIndex(r => r.act === 'iptvFind'); render(); });
    await page.keyboard.press('Enter');
    await page.waitForSelector('#ivScreen .iv .nm:has-text("Sport")');
    if (await page.locator('#ivScreen .iv .nm:has-text("DE")').count()) fail('TV app: the hidden group was listed');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#ivScreen .iv.focus .ivdo.at:has-text("Add")');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await waitUntil(page, () => posts.some(p => p.action === 'add' && p.favourite === true && p.channels[0].key === 'x7'));
    if (!posts.some(p => p.action === 'add' && p.favourite === true && p.channels[0].key === 'x7')) fail('TV app: Put on Home did not add the channel and star it');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#ivScreen .iv.focus .ivdo.opens.at');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#ivScreen', { state: 'hidden' });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#ivScreen.mine .iv.focus .no:has-text("101")');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await waitUntil(page, () => posts.some(p => p.action === 'order'));
    if (JSON.stringify((posts.find(p => p.action === 'order') || {}).ids) !== '["p1:x2","p1:x1"]') fail('TV app: Move did not save the new order');
  } catch (e) {
    fail('TV app: ' + e.message.split('\n')[0] + ' (tab ' + await page.evaluate(() => T().key + ', list ' + sub).catch(() => '?') + ')');
  } finally { await page.close(); }
}

/*
 * The Inputs and Remote tabs: the inputs with their switches, the Input key's
 * choice of LG's list or the input bar and the No Signal switch on Inputs; the remote's keys on
 * Remote, which is left out where a TV has none to set.
 */
/*
 * Use Home Assistant, switched off with nothing set up: saved at once, since
 * Save & restart leaves Home Assistant's settings alone until an address or
 * token is there, and a switch left for it came back On (#1934).
 */
async function visitHaUseSwitch(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Use Home Assistant: ' + message);
  page.on('pageerror', error => fail(error.message));
  const saves = [];
  let enabled = true;
  try {
    await page.route('**/api/settings', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      try {
        const s = await (await route.fetch()).json();
        s.writable = true;
        s.homeAssistant = { enabled, url: '', tokenSet: false, tlsRejectUnauthorized: true, configured: false, status: null };
        await route.fulfill({ json: s });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/ha/save', async route => {
      const body = route.request().postDataJSON();
      saves.push(body);
      if (typeof body.enabled === 'boolean') enabled = body.enabled;
      await route.fulfill({ json: { ok: true, enabled, url: '', tokenSet: false, tlsRejectUnauthorized: true, configured: false, status: null } });
    });
    await page.goto(base + '/?tab=mqtt');
    await page.locator('#ha-goal-btn').click();
    await page.locator('#cfg-ha-enabled.good').waitFor();
    await page.locator('#cfg-ha-enabled').click();
    await page.locator('#cfg-ha-enabled:not(.good):enabled').waitFor();
    if (saves.length !== 1 || saves[0].enabled !== false) fail('switching it off with nothing set up was not saved: ' + JSON.stringify(saves));
    await page.reload();
    await page.locator('#ha-goal-btn').click();
    await page.locator('#cfg-ha-enabled:not(.good):enabled').waitFor();
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

// Before anything is set up the tab is the two cards: each form waits for its Set up, a search or a failure to read.
async function visitHaFirstUse(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Home Assistant, not set up: ' + message);
  page.on('pageerror', error => fail(error.message));
  let host = '', broken = false;
  const shown = () => page.evaluate(() => ['ha-api-section', 'mqtt-section', 'mqtt-gets'].filter(id => q(id).offsetParent).join());
  const open = async () => {
    await page.goto('about:blank');
    await page.goto(base + '/?tab=mqtt');
    await page.waitForFunction(() => q('mqtt-goal-btn').textContent.length > 1 || !q('mqtt-section').hidden);
  };
  const want = async (when, ids) => { const got = await shown(); if (got !== ids) fail(when + ' it shows: ' + (got || 'nothing')); };
  try {
    await page.route('**/api/settings', async route => {
      if (broken) return route.fulfill({ json: { ok: false, error: 'No reading' } });
      try {
        const s = await (await route.fetch()).json();
        Object.assign(s.mqtt, { enabled: false, host });
        s.writable = true;
        s.status = { state: 'disabled' };
        s.homeAssistant = { enabled: false, url: '', tokenSet: false, tlsRejectUnauthorized: true, configured: false, status: null };
        await route.fulfill({ json: s });
      } catch (e) { /* closed */ }
    });
    await open();
    await want('at first', '');
    await page.locator('#ha-goal-btn').click();
    await want('after Set up for the API', 'ha-api-section');
    await page.locator('#mqtt-goal-btn').click();
    await want('after Set up for MQTT', 'ha-api-section,mqtt-section');
    await page.evaluate(() => loadSettings());
    await want('after a fresh reading', 'ha-api-section,mqtt-section');
    await open();
    await page.evaluate(() => { showTab('control'); openHaSettings(); });
    await want('from a link', 'ha-api-section');
    host = '192.0.2.5';
    await open();
    await want('with a broker saved', 'mqtt-section,mqtt-gets');
    broken = true;
    await open();
    if (!await page.locator('#cfg-msg').isVisible()) fail('a failure to read the settings is not shown');
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

// The MQTT half says what is saved and running. Moving its switch changes nothing until the save.
async function visitMqttSavedState(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('MQTT connection: ' + message);
  page.on('pageerror', error => fail(error.message));
  const mqtt = { enabled: false, host: '192.0.2.5' };
  const ha = { enabled: false, url: 'http://192.0.2.5:8123', tokenSet: true, tlsRejectUnauthorized: true, configured: true, status: null };
  let status = { state: 'disabled' };
  const read = () => page.evaluate(() => {
    const net = q('mqtt-net').classList;
    return { net: ['off', 'error', 'on'].filter(c => net.contains(c)).join(), tv: q('mqtt-dot-tv').classList.contains('good'),
      note: q('cfg-enabled-note').textContent, done: !q('mqtt-done').hidden, camera: !q('mqtt-try-cam-note').hidden, tls: !q('mqtt-node-broker-tls').hidden };
  });
  const expect = async (when, want) => {
    const got = await read();
    for (const k of Object.keys(want)) {
      if (want[k] instanceof RegExp ? !want[k].test(got[k]) : got[k] !== want[k]) fail(when + ': ' + k + ' is ' + JSON.stringify(got[k]));
    }
  };
  try {
    await page.route('**/api/settings', async route => {
      if (route.request().method() !== 'GET') return fail('moving the switch saved by itself');
      try {
        const s = await (await route.fetch()).json();
        s.writable = true;
        Object.assign(s.mqtt, mqtt);
        s.homeAssistant = ha;
        s.status = status;
        await route.fulfill({ json: s });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/ha/test', route => route.fulfill({ json: { ok: true, message: 'OK' } }));
    await page.route('**/api/ha/save', route => {
      ha.enabled = route.request().postDataJSON().enabled;
      return route.fulfill({ json: Object.assign({ ok: true }, ha) });
    });
    const open = async () => {
      await page.goto('about:blank');
      await page.goto(base + '/?tab=mqtt');
      await page.locator('#cfg-save-btn:enabled').waitFor();
    };
    await open();
    await expect('saved off', { net: 'off', tv: false, note: /does not see/, done: false });
    await page.locator('#cfg-enabled').click();
    await expect('switched on, not saved', { net: 'off', tv: false, note: /switch it on, save/, done: false });
    await page.locator('#cfg-enabled').click();
    await expect('switched back', { net: 'off', note: /does not see/ });

    mqtt.enabled = true;
    status = { state: 'error', broker: '192.0.2.5:1883', tls: false, detail: 'refused' };
    await open();
    await expect('broker unreachable', { net: 'error', note: /Waiting for the MQTT broker/, done: false });

    status = { state: 'connected', broker: '192.0.2.5:1883', tls: false };
    await open();
    await expect('connected', { net: 'on', tv: true, note: /connected to the MQTT broker/, done: true, camera: true });
    await page.evaluate(() => cfgToggle('cfg-tls'));
    await expect('TLS changed, not saved', { net: 'on', tls: false });
    await page.locator('#cfg-enabled').click();
    await expect('switched off, not saved', { net: 'on', tv: true, note: /switch it off, save/, done: true });
    // The camera's picture needs the other connection on, not only set up.
    await page.locator('#cfg-ha-enabled').click();
    await page.locator('#cfg-ha-enabled.good:enabled').waitFor();
    await expect('Home Assistant on', { camera: false });
    await page.locator('#cfg-ha-enabled').click();
    await page.locator('#cfg-ha-enabled:not(.good):enabled').waitFor();
    await expect('Home Assistant off', { camera: true });

    let checks = 0;
    await page.route('**/api/ha/check-tv', route => route.fulfill({ json: { ok: ++checks < 3, found: checks === 1 } }));
    ha.enabled = true;
    ha.status = { state: 'connected', updateMode: 'websocket', wsConnected: true, checkedMs: 7000 };
    status.discoveryCount = 123;
    await page.evaluate(() => { cfgHaEnabled = true; return refreshCfgStatus(); });
    const check = page.locator('#mqtt-check-tv');
    await check.waitFor();
    if (checks || await page.locator('#mqtt-discovery-count').textContent() !== '123') fail('discovery should be passive');
    for (const word of ['lists this TV', 'not found', 'Could not check']) {
      await check.click();
      await page.waitForFunction(w => q('mqtt-check-result').textContent.includes(w), word);
    }
    ha.status.wsConnected = false;
    await page.evaluate(() => refreshCfgStatus());
    if (await check.isVisible() || await page.locator('#mqtt-check-result').isVisible() ||
        !(await page.locator('#ha-live-updates').textContent()).includes('reconnecting')) fail('stale result on reconnect');
    ha.status = { state: 'error', error: 'Home Assistant refused the token (401)' };
    status = { state: 'error', detail: 'bad username or password' };
    await page.evaluate(() => refreshCfgStatus());
    if (await page.locator('#ha-goal-txt').textContent() !== 'Token rejected' ||
        !(await page.locator('#mqtt-goal-txt').textContent()).includes('password')) fail('login errors mistaken for network outages');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

// Changes not saved on the Home Assistant tab: marked, kept while another tab is open, put back by Discard, and asked about on leaving.
async function visitUnsavedChanges(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Unsaved changes: ' + message);
  page.on('pageerror', error => fail(error.message));
  let asked = 0;
  page.on('dialog', d => { if (d.type() === 'beforeunload') asked++; d.accept().catch(() => {}); });
  const mqtt = { enabled: true, host: '192.0.2.5', port: 1883, passwordSet: true };
  const ha = { enabled: false, url: 'http://192.0.2.5:8123', tokenSet: true, tlsRejectUnauthorized: true, configured: true, status: null };
  const saves = [];
  const shown = async (when, want) => {
    await page.waitForTimeout(30);
    const got = await page.evaluate(() => ({ mqtt: !q('cfg-unsaved').hidden, ha: !q('cfg-ha-unsaved').hidden, tab: !q('mqtt-tab-unsaved').hidden, stick: q('cfg-save').classList.contains('stick') }));
    const all = Object.assign({ mqtt: false, ha: false, tab: !!(want.mqtt || want.ha), stick: !!want.mqtt }, want);
    if (JSON.stringify(got) !== JSON.stringify({ mqtt: all.mqtt, ha: all.ha, tab: all.tab, stick: all.stick })) fail(when + ': ' + JSON.stringify(got));
  };
  const leave = async (when, want) => {
    asked = 0;
    await page.goto('about:blank');
    if ((asked > 0) !== want) fail(when + (want ? ': leaving did not ask' : ': leaving asked'));
  };
  const open = async () => {
    await page.goto(base + '/?tab=mqtt');
    await page.waitForFunction(() => mqttFormSaved !== null);
  };
  try {
    await page.route('**/api/settings', async route => {
      try {
        if (route.request().method() === 'POST') {
          saves.push(route.request().postDataJSON());
          Object.assign(mqtt, { enabled: saves[saves.length - 1].mqtt.enabled });
          return await route.fulfill({ json: { ok: true } });
        }
        const s = await (await route.fetch()).json();
        s.writable = true;
        Object.assign(s.mqtt, mqtt);
        s.homeAssistant = ha;
        s.status = { state: 'connected', broker: '192.0.2.5:1883', tls: false };
        await route.fulfill({ json: s });
      } catch (e) { /* closed */ }
    });
    await open();
    await shown('as read', {});
    await page.locator('#cfg-enabled').click();
    await shown('switch moved', { mqtt: true });
    const bar = await page.evaluate(() => { scrollTo(0, q('mqtt-section').getBoundingClientRect().top + scrollY); const r = q('cfg-save').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, high: innerHeight }; });
    if (bar.top < 0 || bar.bottom > bar.high + 1) fail('Save is out of sight: ' + JSON.stringify(bar));
    await page.locator('#cfg-enabled').click();
    await shown('switch moved back', {});
    await page.evaluate(() => { const c = cfgCategories[0].id; cfgToggleCat(c); renderUnsaved(); });
    await shown('what Home Assistant gets', { mqtt: true });

    // Another tab and back leaves the change there.
    await page.evaluate(() => { showTab('control'); showTab('mqtt'); });
    await page.waitForTimeout(150);
    await shown('after another tab', { mqtt: true });
    // Discarding one half leaves what is typed in the other.
    await page.locator('#ha-edit-btn').click();
    await page.locator('#cfg-ha-url').fill('http://192.0.2.9:8123');
    await shown('both', { mqtt: true, ha: true });
    await page.locator('#cfg-discard').click();
    await page.waitForFunction(() => q('cfg-unsaved').hidden);
    await shown('broker discarded', { ha: true });
    if (await page.locator('#cfg-ha-url').inputValue() !== 'http://192.0.2.9:8123') fail('Discard lost the other address');
    await page.locator('#cfg-ha-discard').click();
    await shown('both discarded', {});
    await leave('nothing changed', false);

    await open();
    await page.locator('#cfg-enabled').click();
    await shown('switch moved again', { mqtt: true });
    await leave('a change not saved', true);
    await open();
    await page.locator('#cfg-enabled').click();
    await page.locator('#cfg-save-btn').click();
    await page.waitForFunction(() => q('cfg-unsaved').hidden);
    await shown('saved', {});
    if (saves.length !== 1 || saves[0].mqtt.enabled !== false) fail('saved ' + saves.length + ' times');
    await leave('saved', false);
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

async function visitInputsAndRemote(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Inputs and Remote: ' + message);
  page.on('pageerror', error => fail(error.message));
  const noSignal = { ok: true, available: true, on: false, mode: 'lg', applied: false, restartPending: false,
    savers: [{ id: 'saver-bokeh', saver: 'bokeh', label: 'Bokeh', preview: '/assets/screensaver-previews/bokeh.webp' },
      { id: 'saver-veils', saver: 'veils', label: 'Veils', preview: '/assets/screensaver-previews/veils.webp' }] };
  const layout = { hidden: { dev: [] }, hideUnused: false, deviceNames: {} };
  const devices = [{ id: 'TV', name: 'Live TV', tuner: true }, { id: 'HDMI_1', name: 'Console', port: 1 }, { id: 'HDMI_2', name: 'HDMI 2', port: 2, unused: true }];
  const keys = [{ key: 'input', title: 'Input', action: 'lg' }, { key: 'netflix', title: 'Netflix', action: 'open', id: 'com.tvweb.inputbar', opens: 'Input bar' }];
  let hasKeys = true;
  let hasQuickAccess = false;
  let appReads = 0;
  const writes = [];
  try {
    await page.route('**/api/remote/available', route => route.fulfill({ json: { ok: true, available: hasKeys || hasQuickAccess } }));
    await page.route('**/api/inputs', route => route.fulfill({ json: { ok: true, writable: true, noSignal, inputBar: { standing: 'tried', allowed: true, experimental: false } } }));
    await page.route('**/api/home/catalogue', route => route.fulfill({ json: { ok: true, layout, order: { dev: ['TV', 'HDMI_1', 'HDMI_2'] },
      devices: devices.map(d => layout.deviceNames[d.id] ? Object.assign({}, d, { name: layout.deviceNames[d.id], defaultName: d.name }) : d) } }));
    await page.route('**/api/home/layout', async route => {
      const patch = route.request().postDataJSON();
      writes.push(patch);
      if (patch.hidden) layout.hidden = patch.hidden;
      if (typeof patch.hideUnused === 'boolean') layout.hideUnused = patch.hideUnused;
      if (typeof patch.inputBarPrevious === 'boolean') layout.inputBarPrevious = patch.inputBarPrevious;
      if (typeof patch.inputBarPressCloses === 'boolean') layout.inputBarPressCloses = patch.inputBarPressCloses;
      if (patch.deviceNames) Object.assign(layout.deviceNames, patch.deviceNames);
      await route.fulfill({ json: { ok: true } });
    });
    await page.route('**/api/apps', async route => {
      appReads++;
      // The page may close with this still on its way.
      try {
        const apps = await (await route.fetch()).json();
        apps.writable = true;
        apps.quickAccess = hasQuickAccess ? { keys: [], choices: [] } : null;
        apps.remoteKeys = hasKeys ? { ok: true, supported: true, keys, choices: [] } : null;
        await route.fulfill({ json: apps });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/remotekeys', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const set = route.request().postDataJSON();
      writes.push(set);
      keys[0] = set.action === 'lg' ? { key: 'input', title: 'Input', action: 'lg' }
        : { key: 'input', title: 'Input', action: 'open', id: set.id, opens: 'Input bar' };
      await route.fulfill({ json: { ok: true } });
    });
    await page.route('**/api/control', async route => {
      const command = route.request().postDataJSON();
      writes.push(command);
      if (command.action === 'plainNoSignal') {
        noSignal.mode = command.value === 'icon' ? 'icon' : /^saver-/.test(command.value) ? command.value : (command.value === 'plain' || command.value === true ? 'plain' : 'lg');
        noSignal.on = noSignal.mode !== 'lg';
      }
      await route.fulfill({ json: Object.assign({ ok: true }, noSignal) });
    });
    await page.goto(base + '/?tab=control');
    await page.locator('#tab-btn-remote').waitFor({ state: 'visible' });
    if (appReads) fail('opening Control fetched the Apps catalogue');
    await page.goto(base + '/?tab=inputs');
    await page.locator('#inputs-list .home-tile').first().waitFor();
    if (await page.locator('#inputs-list .home-tile').count() !== 3) fail('the inputs are not listed');
    if (await page.locator('#inputs-list .home-tile .inp-ico .dico svg').count() !== 3) fail('input cards have no device icons');
    if (await page.locator('#inputs-list .home-tile').first().locator('.inp-status').count() !== 0) fail('Live TV card showed a connection status');
    if (!await page.locator('#inputs-sort').isVisible() || !await page.locator('#home-hide-unused').isVisible()) fail('the input list options are missing');
    await page.locator('#inputs-list [data-dev="HDMI_2"]').click();
    await page.locator('#inputs-list [data-dev="HDMI_2"].idle').waitFor();
    if (JSON.stringify(writes[0]) !== JSON.stringify({ hidden: { dev: ['HDMI_2'] } })) fail('hiding an input did not save it');
    // The owner's own picture for an input, in the window the Home tab's icons use.
    let sentAs = '';
    await page.route('**/api/home/card-icons/upload?*', async route => {
      sentAs = new URL(route.request().url()).searchParams.get('name');
      devices[1].picture = '/api/home/card-icon?name=' + sentAs + '&v=1-1';
      await route.fulfill({ json: { ok: true, name: sentAs, names: [] } });
    });
    await page.route('**/api/home/card-icons/remove', async route => {
      if (route.request().postDataJSON().name === sentAs) delete devices[1].picture;
      await route.fulfill({ json: { ok: true, names: [] } });
    });
    await page.locator('#inputs-list [data-picture="HDMI_1"]').click();
    const pictureBox = page.locator('#home-card-modal');
    await pictureBox.waitFor();
    if (!(await page.locator('#home-card-modal-title').textContent()).includes('Console')) fail('the picture window does not name its input');
    if (await page.locator('#home-card-modal-remove').isVisible()) fail('Remove shows with no picture to remove');
    await page.locator('#home-card-icon-file').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#fff"/></svg>') });
    await page.locator('#home-card-modal-remove').waitFor();
    if (sentAs !== 'tile-input.HDMI_1') fail('the picture was sent as ' + sentAs);
    if (await page.locator('#inputs-list [data-picture="HDMI_1"] img').count() !== 1) fail('the card does not show the new picture');
    await page.locator('#home-card-modal-remove').click();
    await page.locator('#inputs-list [data-picture="HDMI_1"] .dico svg').waitFor();
    await page.locator('#home-card-modal-close').click();
    // Editing an HDMI input's name directly on its card.
    const nameIn = page.locator('#inputs-list [data-dev-name="HDMI_1"]');
    await nameIn.fill('Living Room');
    await nameIn.press('Enter');
    await page.waitForFunction(() => {
      const inp = document.querySelector('#inputs-list [data-dev-name="HDMI_1"]');
      const port = inp && inp.parentElement && inp.parentElement.querySelector('.inp-port');
      return inp && inp.value === 'Living Room' && inp.getAttribute('data-cur') === 'Living Room' && port && port.textContent === 'HDMI 1';
    });
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ deviceNames: { HDMI_1: 'Living Room' } })) fail('renaming an input did not save deviceNames');
    // The Input key: LG's list or the bar, chosen here.
    await page.locator('#inputs-bar-lg.on').waitFor();
    const barOptions = page.locator('#inputs-bar-opts');
    if (!await barOptions.isVisible()) fail('missing settings with the bar on Netflix');
    if (!await page.evaluate(() => inputBarInUse({ keys: [{ action: 'lg', hold: { id: 'com.tvweb.inputbar' } }] }))) fail('a long press was ignored');
    keys.pop();
    await page.locator('#inputs-bar-ours').click();
    await page.locator('#inputs-bar-ours.on').waitFor();
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ key: 'input', action: 'open', id: 'com.tvweb.inputbar' })) fail('choosing the input bar did not set the Input key');
    await page.locator('#inputs-bar-lg').click();
    await page.locator('#inputs-bar-lg.on').waitFor();
    if (writes[writes.length - 1].action !== 'lg') fail('choosing LG\'s list did not put the Input key back');
    if (await barOptions.isVisible()) fail('the bar settings showed without a key');
    await page.locator('#inputs-bar-ours').click();
    await page.locator('#inputs-bar-previous').click();
    await page.locator('#inputs-bar-previous.good').waitFor();
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ inputBarPrevious: true })) fail('the previous app or input switch did not save');
    await page.locator('#inputs-bar-press-closes').click();
    await page.locator('#inputs-bar-press-closes.good').waitFor();
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ inputBarPressCloses: true })) fail('the switch for closing the bar with a further press did not save');
    await page.locator('#inputs-bar-lg').click();
    await barOptions.waitFor({ state: 'hidden' });
    await page.locator('#inputs-bar-ours').click();
    await page.locator('#inputs-bar-previous.good').waitFor();
    await page.locator('#inputs-top-subnav [data-inputs-top="connections"]').click();
    if (!await page.locator('#hdmiview').isVisible() || await page.locator('#inputs-main-panel').isVisible()) fail('Connections did not open inside Inputs');
    await page.locator('#inputs-top-nosignal').click();
    await page.locator('#ns-list [data-ns="lg"].on').waitFor();
    if (await page.locator('#ns-list [aria-pressed="true"]').count() !== 1) fail('the active No Signal screen has no unique selection');
    if (await page.locator('#ns-list .ss-card img.ss-preview').count() < 3) fail('the No Signal cards have no pictures');
    if (await page.locator('#ns-hero-title').textContent() !== 'LG\u2019s screen') fail('the No Signal stage does not show the screen in use');
    await page.locator('#ns-list [data-ns="plain"]').click();
    await page.locator('#ns-list [data-ns="plain"].on').waitFor();
    if (writes[writes.length - 1].action !== 'plainNoSignal' || writes[writes.length - 1].value !== 'plain') fail('the No Signal card did not send plain');
    await page.locator('#ns-list [data-ns="icon"]').click();
    await page.locator('#ns-list [data-ns="icon"].on').waitFor();
    if (writes[writes.length - 1].action !== 'plainNoSignal' || writes[writes.length - 1].value !== 'icon') fail('the No Signal icon card did not send icon');
    // A screen saver: one card, Veils to start with, and which one picked beside the stage.
    await page.locator('#ns-list [data-ns="saver-veils"]').click();
    await page.locator('#ns-list [data-ns="saver-veils"].on').waitFor();
    if (writes[writes.length - 1].value !== 'saver-veils') fail('the screen saver card did not send Veils');
    if (await page.locator('#ns-list [data-ns^="saver-"]').count() !== 1) fail('the screen savers were not one card');
    await page.locator('#ns-saver-sel').selectOption('saver-bokeh');
    await page.locator('#ns-list [data-ns="saver-bokeh"].on').waitFor();
    if (writes[writes.length - 1].value !== 'saver-bokeh') fail('picking Bokeh did not send it');
    if (!(await page.locator('#ns-hero-meta').textContent()).includes('Bokeh')) fail('the stage did not name the saver in use');
    await page.locator('#ns-list [data-ns="icon"]').click();
    await page.locator('#ns-list [data-ns="icon"].on').waitFor();
    if (await page.locator('#inputs-saver').isVisible()) fail('the saver picker stayed with another screen in use');
    await page.locator('#tab-btn-remote').click();
    if (await page.evaluate(() => activeTab) !== 'remote') fail('the Remote tab button did not open Remote');
    if (!await page.locator('#remotepane #disc-remotekeys').isVisible()) fail('Remote keys are not on the Remote tab');
    if (await page.locator('#appspane #disc-remotekeys, #sspane [id*="nosignal"]').count()) fail('remote keys or No Signal remain on their old tabs');
    hasKeys = false;
    hasQuickAccess = true;
    const readsBefore = appReads;
    await page.goto(base + '/?tab=control');
    await page.locator('#tab-btn-remote').waitFor({ state: 'visible' });
    if (appReads !== readsBefore) fail('Quick Access visibility fetched the Apps catalogue');
    hasQuickAccess = false;
    // A TV with no keys to set: no Remote tab, no input bar on Inputs, and no Your inputs while LG Home is active.
    hasKeys = false;
    await page.goto(base + '/?tab=inputs');
    await page.locator('#ns-list [data-ns="icon"].on').waitFor({state:'attached'});
    await page.locator('#tab-btn-remote').waitFor({ state: 'hidden' });
    if (await page.locator('#inputs-grp-bar').isVisible()) fail('the input bar is offered with no keys to open it');
    if (await page.locator('#inputs-grp-list').isVisible()) fail('Your inputs is shown with neither the input bar nor a Glasshouse launcher active');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

// The sleep timer's line says when the TV switches off, steadily, and the header the minutes left. A TV that reports no
// time left shows what was set.
async function visitSleepTime(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Sleep timer: ' + message);
  page.on('pageerror', error => fail(error.message));
  let set = '30', left = 23 * 60 + 10;
  await page.route('**/api/stats*', async route => {
    try {
      const d = await (await route.fetch()).json();
      await route.fulfill({ json: Object.assign(d, { sleepTimer: set, sleepLeft: left, clockHour12: false }) });
    } catch (e) { /* closed */ }
  });
  const line = () => page.locator('#tl-cur').textContent();
  const until = text => page.waitForFunction(text => q('tl-cur').textContent === text, text, { timeout: 8000 })
    .catch(async () => fail('its line should say ' + text + ', not ' + await line()));
  const at = seconds => page.evaluate(s => 'Off at ' + new Date(Date.now() + s * 1000).toTimeString().slice(0, 5), seconds);
  try {
    await page.goto(base + '/?tab=control');
    await page.waitForFunction(() => /^Off at/.test(q('tl-cur').textContent));
    const first = await line();
    if (first !== await at(left) && first !== await at(left - 60)) fail('the time is wrong: ' + first);
    const mins = await page.locator('#hdr-sleep span').textContent();
    if (mins !== '24 min') fail('the header says ' + mins);
    left += 14;   // A reading some seconds old: the same timer.
    await page.evaluate(() => tick());
    if (await line() !== first) fail('the time moved with an old reading, from ' + first + ' to ' + await line());
    set = '120'; left = 7198;
    await page.evaluate(() => tick());
    if (await line() === first) fail('a timer set again keeps the old time');
    left = null;
    await until('120 min');
    set = 'off';
    await until('Off');
  } catch (e) { fail(e.message.split('\n')[0]); } finally { await page.close(); }
}

/*
 * The keyboard's F-keys: a folded section at the end of Remote keys, open when
 * one is set and shut when none is, counting its own changes while Remote keys
 * counts the remote's, and left out where the server offers no F-keys.
 */
async function visitKeyboardKeys(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Keyboard keys: ' + message);
  page.on('pageerror', error => fail(error.message));
  let fKeys = true;
  let kbdChanged = true;
  let remoteChanged = false;
  const keysNow = () => {
    const out = [];
    if (fKeys) {
      for (let i = 1; i <= 12; i++) {
        const changed = i === 1 && kbdChanged;
        out.push({ key: 'kbdF' + i, title: 'F' + i, action: changed ? 'open' : 'lg',
          id: changed ? 'netflix' : '', opens: changed ? 'Netflix' : '' });
      }
    }
    out.push({ key: 'netflix', title: 'Netflix', action: remoteChanged ? 'open' : 'lg',
      id: remoteChanged ? 'youtube.leanback.v4' : '', opens: remoteChanged ? 'YouTube' : '' });
    return out;
  };
  const answer = () => ({ ok: true, supported: true, writable: true, keys: keysNow(),
    choices: [{ id: 'netflix', kind: 'app', title: 'Netflix' }, { id: 'youtube.leanback.v4', kind: 'app', title: 'YouTube' }] });
  const text = sel => page.locator(sel).first().textContent().then(t => (t || '').trim());
  const sectionOpen = () => page.locator('#apps-rk-fkeys').evaluate(el => el.open);
  const load = async () => {
    await page.goto(base + '/?tab=remote');
    await page.locator('#apps-rk-list .rk-key').first().waitFor({ state: 'attached' });
  };
  try {
    await page.route('**/api/remote/available', route => route.fulfill({ json: { ok: true, available: true } }));
    await page.route('**/api/apps', async route => {
      // The page may close with this still on its way.
      try {
        const apps = await (await route.fetch()).json();
        apps.writable = true;
        apps.quickAccess = null;
        apps.remoteKeys = answer();
        await route.fulfill({ json: apps });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/remotekeys', route => route.fulfill({ json: answer() }));

    // An F-key set: the section is open, holds the twelve keys and is not counted in Remote keys.
    await load();
    if (await page.locator('#tab-btn-keyboard').count()) fail('a Keyboard tab is still offered');
    if (await page.locator('#apps-rk-fkeys .rk-key').count() !== 12) fail('the section does not hold twelve keys');
    if (await page.locator('#apps-rk-fkeys .rk-key[data-key="netflix"]').count()) fail('the section holds a remote key');
    if (!await sectionOpen()) fail('the section is shut while an F-key is set');
    if (await text('#apps-rk-fkeys summary') !== 'Keyboard keys (F1 to F12)') fail('the section summary has extra status text');
    if (await text('#apps-rk-summary') !== 'Default') fail('Remote keys counts a keyboard key');

    // A remote key set and no F-key: the section is shut, and each counts its own.
    kbdChanged = false;
    remoteChanged = true;
    await load();
    if (await sectionOpen()) fail('the section is open while no F-key is set');
    if (await text('#apps-rk-fkeys summary') !== 'Keyboard keys (F1 to F12)') fail('the section summary has extra status text');
    if (await text('#apps-rk-summary') !== '1 changed') fail('Remote keys does not count the changed remote key');

    // Where the server offers no F-keys there is no section.
    fKeys = false;
    await load();
    if (await page.locator('#apps-rk-fkeys').count()) fail('the section is shown where the server offers no F-keys');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  }
}

/*
 * Brightness key settings: a section of its own on the Remote tab, there only
 * while a key is set to Brightness up or down. Brightness step and Level bar
 * style are its rows, the style offering LG's bar, a horizontal one, a vertical
 * one or no
 * bar, and left out where the bar cannot be shown (webOS 11).
 */
async function visitBrightnessKeySettings(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Brightness key settings: ' + message);
  page.on('pageerror', error => fail(error.message));
  const state = { brightnessKey: false, bar: true, style: 'lg', step: 10, sound: null };
  const writes = [];
  const keysNow = () => [
    { key: 'red', title: 'Red', action: state.brightnessKey ? 'open' : 'lg', id: state.brightnessKey ? 'action:brightnessUp' : '', opens: state.brightnessKey ? 'Brightness up' : '' },
    { key: 'green', title: 'Green', action: 'lg' }
  ];
  const choicesNow = () => [
    { id: 'action:brightnessUp', title: 'Brightness up', kind: 'action' }
  ];
  const remoteKeysPayload = () => ({
    ok: true, supported: true, keys: keysNow(), choices: choicesNow(),
    brightnessStep: state.step, brightnessBar: state.bar, brightnessBarStyle: state.style,
    ...(state.sound ? { soundOutputs: [['tv_speaker', 'TV Speaker'], ['external_arc', 'HDMI ARC'], ['headphone', 'Headphone / AUX']].map(([id, title]) => ({ id, title, on: state.sound.includes(id) })) } : {})
  });
  try {
    await page.route('**/api/remote/available', route => route.fulfill({ json: { ok: true, available: true } }));
    await page.route('**/api/apps', async route => {
      // The page may close with this still on its way.
      try {
        const apps = await (await route.fetch()).json();
        apps.writable = true;
        apps.quickAccess = null;
        apps.remoteKeys = remoteKeysPayload();
        await route.fulfill({ json: apps });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/remotekeys', async route => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: remoteKeysPayload() });
      const set = route.request().postDataJSON();
      writes.push(set);
      if (set.key === 'red') state.brightnessKey = set.action === 'open' && set.id === 'action:brightnessUp';
      if (set.brightnessBarStyle !== undefined) state.style = set.brightnessBarStyle;
      if (set.brightnessStep !== undefined) state.step = set.brightnessStep;
      if (set.soundOutputs) state.sound = set.soundOutputs;
      await route.fulfill({ json: { ok: true } });
    });
    const open = async () => {
      await page.goto(base + '/?tab=remote');
      await page.locator('#apps-rk-list .rk-key').first().waitFor();
    };
    const heading = page.locator('#apps-rk-list .rk-grp', { hasText: 'Brightness key settings' });
    const stepSel = page.locator('#apps-rk-step');
    const styleSel = page.locator('#apps-rk-bar-style');

    // No key set to Brightness: no section, and none of its rows.
    await open();
    if (await heading.count() || await stepSel.count() || await styleSel.count()) fail('the section shows with no key set to Brightness');

    // The same list can be paired with different handsets. A mixed set stays generic.
    for (const [ids, family] of [[['MR18'], 'classic'], [['MR19'], 'classic'], [['MR22N'], 'pad'], [['MR25GA'], 'compact'],
      [['MR18', 'MR25GA'], 'generic'], [['unknown'], 'generic'], [[], 'generic']]) {
      await page.evaluate(ids => {
        appsData.remoteKeys.remotes = { selected: ids.map(id => ({ id, title: id })) };
        appsData.remoteKeys.keys.push({ key: 'guide', title: 'Guide', action: 'lg' });
        renderRemoteKeys(appsData);
        appsData.remoteKeys.keys.pop();
      }, ids);
      if (!await page.locator('#rk-handset.rk-' + family).count()) fail('wrong diagram for ' + ids.join(','));
    }
    // The three buttons at the bottom differ between remotes of the same body (#2889).
    for (const [id, row] of [['MR18', 'teletext,textoption,livezoom'], ['MR19', 'movies,-,-'], ['MR20', '-,-,movies']]) {
      const drawn = await page.evaluate(id => {
        appsData.remoteKeys.remotes = { selected: [{ id, title: id }] };
        const added = ['teletext', 'textoption', 'livezoom', 'movies'].map(key => ({ key, title: key, action: 'lg' }));
        appsData.remoteKeys.keys.push(...added);
        renderRemoteKeys(appsData);
        appsData.remoteKeys.keys.splice(-added.length);
        return [...document.querySelectorAll('#rk-handset .rk-media .rk-cap')].map(c => c.dataset.remoteKey || '-').join();
      }, id);
      if (drawn !== row) fail('the bottom row of an ' + id + ' is ' + drawn + ', not ' + row);
    }
    // The MR26GC has Stan in Australia and Rakuten TV in Poland, and orders its shortcuts differently.
    for (const [id, order] of [['MR26GC', 'netflix,amazon,disneyplus,stan,lgchannels,youtube'],
      ['MR26GCPL', 'netflix,amazon,disneyplus,rakutentv,lgchannels,youtube']]) {
      const drawn = await page.evaluate(({ id, keys }) => {
        appsData.remoteKeys.remotes = { selected: [{ id, title: id }] };
        const added = keys.map(key => ({ key, title: key, action: 'lg' }));
        appsData.remoteKeys.keys.push(...added);
        renderRemoteKeys(appsData);
        appsData.remoteKeys.keys.splice(-added.length);
        return [...document.querySelectorAll('#rk-handset .rk-services .rk-cap')].map(c => c.dataset.remoteKey || '-').join();
      }, { id, keys: order.split(',').sort() });
      if (drawn !== order) fail('the shortcuts of an ' + id + ' are ' + drawn + ', not ' + order);
      if (process.env.SHOTDIR) await page.locator('.rk-diagram').screenshot({ path: process.env.SHOTDIR + '/remote-' + id + '.png' });
    }
    await open();

    // Both entry points use the same picker and reflect the saved mapping.
    await page.locator('#rk-handset [data-remote-key="green"]').click();
    await page.locator('#rk-inspector [data-map-key="green"]').waitFor();
    await page.locator('#rk-handset [data-remote-key="red"]').click();
    await page.locator('#rk-inspector [data-map-key="red"]').click();
    await page.locator('#apps-rk-list .rk-pick [data-value="action:brightnessUp"]').click();
    await heading.waitFor();
    if (!await page.locator('#rk-handset [data-remote-key="red"].assigned').isVisible()) fail('the handset did not mark the changed key');
    if (!await page.locator('#apps-rk-list .rk-key[data-key="red"] .rk-does', { hasText: 'Brightness up' }).isVisible()) {
      fail('setting a key did not refresh its tile without a reload');
    }

    // A deferred redraw while another key's picker is open flushes when the picker closes.
    await page.locator('#apps-rk-list .rk-key[data-key="green"]').click();
    await page.locator('#apps-rk-list .rk-pick .rk-opt').first().focus();
    await page.evaluate(() => {
      const g = appsData.remoteKeys.keys.find(k => k.key === 'green');
      g.action = 'nothing';
      renderRemoteKeys(appsData);
    });
    await page.locator('#apps-rk-list .rk-pick .rk-close').click();
    if (!await page.locator('#apps-rk-list .rk-key[data-key="green"] .rk-does', { hasText: 'Does nothing' }).isVisible()) {
      fail('closing the picker did not flush a deferred tile redraw');
    }

    // A key set to it: on desktop width, step and style sit side by side under the heading.
    await open();
    await heading.waitFor();
    if (!await stepSel.isVisible() || !await styleSel.isVisible()) fail('the step or the style row is missing from the section');
    const [hy, sy, by] = await Promise.all([heading.boundingBox(), stepSel.boundingBox(), styleSel.boundingBox()]);
    if (!(hy.y < sy.y && Math.abs(sy.y - by.y) < 10 && sy.x < by.x)) fail('step and style are not side by side under the heading on desktop');
    if (await page.locator('#apps-rk-list .rk-key:visible, #apps-rk-list .rk-more summary').last().boundingBox().then(b => b.y) > hy.y) fail('the section is above the keys');
    const options = await styleSel.locator('option').evaluateAll(o => o.map(x => x.value));
    if (JSON.stringify(options) !== JSON.stringify(['lg', 'horizontal', 'vertical', 'none'])) fail('the style offers ' + options + ', not lg, horizontal, vertical and none');
    if (await styleSel.inputValue() !== 'lg') fail('the style does not start on the LG-style bar');

    // Each choice is saved and comes back as chosen.
    await styleSel.selectOption('none');
    await page.waitForFunction(() => document.querySelector('#apps-rk-bar-style') && document.querySelector('#apps-rk-bar-style').value === 'none');
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ brightnessBarStyle: 'none' })) fail('choosing No bar did not save it');
    await styleSel.selectOption('horizontal');
    await page.waitForFunction(() => document.querySelector('#apps-rk-bar-style').value === 'horizontal');
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ brightnessBarStyle: 'horizontal' })) fail('choosing the horizontal bar did not save it');
    await styleSel.selectOption('vertical');
    await page.waitForFunction(() => document.querySelector('#apps-rk-bar-style').value === 'vertical');
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ brightnessBarStyle: 'vertical' })) fail('choosing the vertical bar did not save it');
    await stepSel.selectOption('15');
    await page.waitForFunction(() => document.querySelector('#apps-rk-step').value === '15');
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ brightnessStep: 15 })) fail('choosing a step did not save it');

    // Where the bar cannot be shown, the step is left in the section alone.
    state.bar = false;
    await open();
    await heading.waitFor();
    if (!await stepSel.isVisible()) fail('the step is missing where the bar cannot be shown');
    if (await styleSel.count()) fail('the style is offered where the bar cannot be shown');

    // At phone width the rows stack and stay inside the page.
    state.bar = true;
    await page.setViewportSize({ width: 390, height: 800 });
    await open();
    await heading.waitFor();
    if (!await styleSel.isVisible()) fail('the style row is not visible at phone width');
    const [syMob, byMob] = await Promise.all([stepSel.boundingBox(), styleSel.boundingBox()]);
    if (!(syMob.y < byMob.y)) fail('step and style did not stack vertically at phone width');
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail('the section makes the page scroll sideways at phone width');
    await page.setViewportSize({ width: 1280, height: 800 });

    // The key put back as LG has it: the section goes.
    state.brightnessKey = false;
    await open();
    if (await heading.count() || await stepSel.count() || await styleSel.count()) fail('the section stays with no key set to Brightness');

    // A key set to Sound output: the outputs to tick, each tick saved, and nothing wider than a phone.
    const outputs = page.locator('#apps-rk-list .rk-sound input');
    if (await outputs.count()) fail('the outputs show with no key set to Sound output');
    state.sound = ['tv_speaker'];
    await page.setViewportSize({ width: 390, height: 800 });
    await open();
    await outputs.first().waitFor();
    if (await outputs.count() !== 3 || await page.locator('#apps-rk-list .rk-sound input:checked').count() !== 1) fail('the outputs are not listed with the ticked one ticked');
    await outputs.nth(2).check();
    await page.waitForFunction(() => document.querySelectorAll('#apps-rk-list .rk-sound input:checked').length === 2);
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ soundOutputs: ['tv_speaker', 'headphone'] })) fail('ticking an output did not save it');
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail('the outputs make the page scroll sideways at phone width');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

async function visitRemoteFolding(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Remote folding: ' + message);
  page.on('pageerror', error => fail(error.message));
  const state = { mode: 'auto', known: true };
  const writes = [];
  const mr25 = { id: 'MR25GA', title: 'Magic Remote MR25GA', image: 'generic.png', numberKeys: false };
  const payload = () => {
    // Dead on the remote in use whenever it is known, folding (auto) or not (all); only
    // the toggle's own state (folding) decides whether the page hides it or sets it apart.
    const markedOff = state.known;
    const folding = state.known && state.mode === 'auto';
    return {
      ok: true,
      supported: true,
      keys: [
        { key: 'netflix', title: 'Netflix', action: 'lg' },
        { key: 'red', title: 'Red', action: 'lg', offRemote: markedOff }
      ],
      choices: [],
      brightnessStep: 10,
      brightnessBar: false,
      brightnessBarStyle: 'lg',
      remotes: state.known ? {
        mode: state.mode,
        canFold: true,
        folding: folding,
        why: '',
        selected: state.mode === 'auto' ? [mr25] : [],
        unknown: 0,
        detected: [{ name: 'LGE MR25GA', id: 'MR25GA', title: 'Magic Remote MR25GA', image: 'generic.png', current: true }]
      } : {
        mode: state.mode,
        canFold: false,
        folding: false,
        why: state.mode === 'auto' ? 'unknown' : '',
        selected: [],
        unknown: state.mode === 'auto' ? 1 : 0,
        detected: [{ name: 'LGE MR22GN', id: null, title: 'LGE MR22GN', image: 'generic.png', current: true }]
      }
    };
  };
  try {
    await page.route('**/api/remote/available', route => route.fulfill({ json: { ok: true, available: true } }));
    await page.route('**/api/apps', async route => {
      try {
        const apps = await (await route.fetch()).json();
        apps.writable = true;
        apps.quickAccess = { ok: true, supported: true, choices: [{ id: 'netflix', kind: 'app', title: 'Netflix' }, { id: 'com.webos.app.hdmi1', kind: 'input', title: 'PC' }],
          keys: [{ key: 1, title: 'Netflix', id: state.reset ? '' : 'netflix', installed: true, changed: !state.reset }] };
        apps.remoteKeys = payload();
        await route.fulfill({ json: apps });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/remotekeys', async route => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: payload() });
      const body = route.request().postDataJSON();
      writes.push(body);
      if (body && body.remotes && body.remotes.mode) state.mode = body.remotes.mode;
      await route.fulfill({ json: { ok: true } });
    });

    await page.goto(base + '/?tab=remote');
    const filter = page.locator('#apps-remote-filter');
    const toggle = page.locator('#btn_remote_only');
    await filter.waitFor();
    if (!await toggle.evaluate(el => el.classList.contains('good')) || (await toggle.textContent()).trim() !== 'On') {
      fail('toggle did not render as active On pill');
    }
    if (!/Detected: Magic Remote MR25GA/.test(await page.locator('#apps-remote-detected').textContent())) {
      fail('detected remote name was not shown under the switch');
    }
    const otherGroup = page.locator('#apps-rk-list .rk-more summary', { hasText: 'Buttons on other remotes (1)' });
    const redKey = page.locator('#apps-rk-list .rk-key[data-key="red"]');
    // Dead on the remote in use while folding: left off the page entirely, not shown folded.
    if (await otherGroup.count()) fail('Buttons on other remotes was shown while folding');
    if (await redKey.count()) fail('a key dead on the remote in use was shown while folding');
    await toggle.click();
    await page.waitForFunction(() => document.getElementById('btn_remote_only').classList.contains('idle'));
    if (JSON.stringify(writes[writes.length - 1]) !== JSON.stringify({ remotes: { mode: 'all' } })) {
      fail('clicking toggle did not save mode all');
    }
    if (!await filter.isVisible()) fail('folding switch disappeared when turned off');
    if (!/Magic Remote MR25GA/.test(await page.locator('#apps-remote-detected').textContent())) {
      fail('detected remote name disappeared when folding was turned off');
    }
    await otherGroup.waitFor();
    await otherGroup.click();
    if (!await redKey.isVisible()) fail('Red key did not show under Buttons on other remotes with folding off');

    state.mode = 'auto';
    state.known = false;
    await page.goto(base + '/?tab=remote');
    await page.locator('#apps-rk-changed').waitFor();
    if (await filter.isVisible()) fail('folding switch was shown for an unlisted remote');
    if (await otherGroup.count()) fail('Buttons on other remotes was shown for an unlisted remote');
    // Holding 1 is changed, so it is listed first and the groups are folded.
    if (!await page.locator('#apps-rk-changed .rk-box[data-num="1"]').isVisible()) fail('a changed key is not listed first');
    if (await redKey.isVisible()) fail('the groups are not folded while a key is changed');
    await page.locator('#apps-rk-list .rk-more summary', { hasText: 'Color keys' }).click();
    if (!await redKey.isVisible()) fail('Red key was not shown for an unlisted remote');

    // A number's hold is set from the number pad, with the picker's search, and Reset puts it back.
    const holdWrites = [];
    await page.route('**/api/quickaccess', async route => {
      const body = route.request().postDataJSON();
      holdWrites.push(body);
      if (body.reset) state.reset = true;
      await route.fulfill({ json: { ok: true } });
    });
    const holdKey = page.locator('#apps-rk-list .rk-key[data-key="hold:1"]');
    if (!/Netflix/.test(await holdKey.textContent())) fail('the number pad does not show what holding 1 opens');
    await holdKey.click();
    const pick = page.locator('#apps-rk-list .rk-pick');
    await pick.locator('.rk-find').fill('pc');
    if (await pick.locator('.rk-opt:visible').count() !== 1) fail('the search does not leave the one choice it matches');
    await pick.locator('.rk-find').fill('nothing like it');
    if (!await pick.locator('.rk-no-match').isVisible()) fail('a search with no match does not say so');
    await pick.locator('.rk-find').fill('');
    await pick.locator('.rk-opt[data-value="com.webos.app.hdmi1"]').click();
    await pick.waitFor({ state: 'detached' });
    if (JSON.stringify(holdWrites) !== JSON.stringify([{ key: 1, id: 'com.webos.app.hdmi1' }])) fail('choosing an input for a hold did not save it');
    page.on('dialog', d => d.accept());
    await page.locator('#btn_remote_reset').click();
    await page.locator('#apps-remote-reset').waitFor({ state: 'hidden' });
    if (JSON.stringify(holdWrites[1]) !== JSON.stringify({ reset: true })) fail('Reset did not put the holds back');
    if (writes.some(w => w.reset)) fail('Reset saved the presses where none is set');
    if (await page.locator('#apps-rk-changed').count()) fail('Changed stayed after Reset');
    if (!await redKey.isVisible()) fail('the groups are folded with nothing changed');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

/*
 * Home Assistant: Ambient's entity slots on the Screensaver tab: a slot given
 * its first entity shows its Label row at once, though the field picked from
 * still has focus (#1446), and a field tabbed to before a save keeps its focus
 * and what was typed in it.
 */
async function visitSaverEntitySlots(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Saver entity slots: ' + message);
  page.on('pageerror', error => fail(error.message));
  const slots = { sensor_1: { entity: '', label: '' }, sensor_2: { entity: 'sensor.office', label: '' } };
  let delay = 0;
  try {
    await page.route('**/api/screensaver', async route => {
      try {
        const d = await (await route.fetch()).json();
        d.writable = true;
        d.haConfigured = true;
        d.held = false;
        d.current = 'ambient';
        d.modes.forEach(m => { m.active = m.id === 'ambient'; });
        const ambient = d.modes.filter(m => m.id === 'ambient')[0];
        ambient.available = true;
        ambient.entities = Object.keys(slots).map(id => ({ id, label: id === 'sensor_1' ? 'Sensor 1' : 'Sensor 2',
          entity: slots[id].entity, customLabel: slots[id].label, def: '' }));
        await route.fulfill({ json: d });
      } catch (e) { /* closed */ }
    });
    await page.route('**/api/ha/entities', route => route.fulfill({ json: { ok: true, configured: true,
      entities: [
        { id: 'sensor.living_room', name: 'Living room', unit: '°C' },
        { id: 'sensor.office', name: 'Office', unit: '°C' },
        { id: 'weather.home', name: 'Forecast Home', unit: '' }
      ] } }));
    await page.route('**/api/control', async route => {
      const command = route.request().postDataJSON();
      if (command.action === 'screensaverEntities') {
        for (const [id, v] of Object.entries(command.value.entities)) {
          if (v.entity !== undefined) slots[id].entity = v.entity;
          if (v.label !== undefined) slots[id].label = v.label;
        }
      }
      if (delay) await new Promise(r => setTimeout(r, delay));
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto(base + '/?tab=screensaver');
    // The slots are in the screen saver's dialog, opened from the tab.
    await page.locator('#ss-ha-open').click();
    await page.locator('#ha-modal:not([hidden])').waitFor();
    const first = page.locator('#ss-ent-sensor_1');
    await first.waitFor();
    // Typed and confirmed with Enter: the field keeps focus through the save.
    await first.fill('sensor.living_room');
    await first.press('Enter');
    await first.dispatchEvent('change');
    try { await page.locator('#ss-lbl-sensor_1').waitFor({ timeout: 3000 }); }
    catch (e) { fail('the Label row did not appear for a slot given its first entity'); }
    // A label confirmed with Tab, with typing begun in the next field before the save answers.
    delay = 300;
    const label = page.locator('#ss-lbl-sensor_1');
    await label.fill('Lounge');
    await label.press('Tab');
    await page.keyboard.type('xyz');
    await page.waitForTimeout(900);
    // Typing in an entity field opens the picker with what was typed, in its search.
    const focused = await page.evaluate(() => {
      const a = document.activeElement;
      return a ? { id: a.id, picker: a.classList.contains('ha-pk-search'), value: a.value } : {};
    });
    if (!focused.picker && !(focused.id || '').startsWith('ss-')) fail('focus left the fields after a save: ' + focused.id);
    if (slots.sensor_1.label !== 'Lounge') fail('the label was not saved');
    if ((focused.picker || (focused.id || '').indexOf('ss-ent-') === 0) && !/xyz$/.test(focused.value || '')) {
      fail('what was typed in the next field was lost: ' + focused.value);
    }
    if (focused.picker) {
      await page.waitForTimeout(400);
      if (slots.sensor_2.entity !== 'sensor.office') fail('opening the picker saved what was typed as the entity: ' + slots.sensor_2.entity);
      await page.keyboard.press('Escape');
      await page.locator('.ha-pk-modal').waitFor({ state: 'hidden', timeout: 3000 });
    }

    // Open the reusable entity picker, filter by type, and ensure Escape closes only the picker.
    await page.locator('button[onclick*="ssHaToggle"][onclick*="sensor_1"]').click();
    const list1 = page.locator('.ha-pk-modal:not([hidden])');
    await list1.waitFor({ timeout: 3000 });
    await list1.locator('.ha-pk-chip', { hasText: 'Weather' }).click();
    const weatherOpt = list1.locator('.ha-pk-opt[data-entity="weather.home"]');
    await weatherOpt.waitFor({ timeout: 3000 });
    if (await list1.locator('.ha-pk-opt[data-entity="sensor.living_room"]').count() !== 0) {
      fail('domain filter chip did not filter out sensor entities');
    }
    await list1.locator('.ha-pk-search').press('Escape');
    if (!(await page.locator('.ha-pk-modal').isHidden())) fail('Escape did not close the open entity picker');
    if (await page.locator('#ha-modal').isHidden()) fail('Escape closed the parent modal instead of only the entity picker');
    if (await page.locator('.ha-pk-modal .ha-pk-opt').count()) fail('closed picker kept its result rows');
    await page.locator('button[onclick*="ssHaToggle"][onclick*="sensor_1"]').click();
    await list1.locator('.ha-pk-opt[data-entity="sensor.living_room"]').waitFor({ timeout: 3000 });
    await list1.locator('.ha-pk-search').press('Escape');
  } catch (e) {
    fail(e.message);
  } finally {
    await page.close();
  }
}

/*
 * Groups side by side, each against its own server and fake TV, as the Home
 * checks change the layout and uploads they read back. Within a group the
 * checks run in their order here, and the slowest group sets the run's
 * length, so they are kept about even (20 to 25 s on a laptop). CI runs each
 * job, its groups together, on a machine of its own: CHECK_JOB names one;
 * without it every group runs.
 */
async function visitHuesyncSettings(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Hue Sync: ' + message);
  page.on('pageerror', error => fail(error.message));
  const settings = { brightness: 50, intensity: 2, sync_mode: '1', current_ec: 'area-a',
    ec_list: [{ id: 'area-a', name: '<img src=x onerror=alert(1)>' }, { id: 'area-b', name: 'TV' }],
    background_lightning_video: true, background_lightning_games: false, auto_start: false, auto_start_notification: true };
  const diagnostics = { ready: { ready: true, supported: true }, bridge: { Connected: true, Authorized: true }, busy: false };
  let writable = true, supported = true, refuse = false, streaming = true, piccapRunning = false, piccapPresent = true, huesyncPresent = true;
  const writes = [];
  try {
    await page.route('**/api/stats*', async route => {
      const response = await route.fetch();
      const stats = await response.json();
      delete stats.piccapCapture;
      delete stats.huesyncStreaming;
      if (piccapPresent) stats.piccapCapture = { running: piccapRunning, writable };
      if (huesyncPresent) stats.huesyncStreaming = { streaming, writable, diagnostics, settings: supported ? settings : {} };
      await route.fulfill({ json: stats });
    });
    await page.route('**/api/control', async route => {
      const command = route.request().postDataJSON();
      writes.push(command);
      if (command.action === 'huesyncSetting' && !refuse) settings[command.value.key] = command.value.value;
      if (command.action === 'piccap' && !refuse) piccapRunning = command.value === 'on';
      if (command.action === 'huesync' && !refuse) streaming = command.value === 'on';
      await route.fulfill({ json: { ok: !refuse, settings } });
    });
    await page.goto(base + '/?tab=advanced');
    if (await page.locator('#advpane #row-piccap, #advpane #row-huesync').count()) fail('ambient controls remain in System');
    // With the TV's own settings in the sidebar, after OLED Care.
    const followsOled = await page.locator('#tabs [data-tab="ambient"]').evaluate(el => el.previousElementSibling.dataset.tab === 'oledcare');
    if (!followsOled) fail('Ambient Light does not follow OLED Care');
    await page.locator('#tabs [data-tab="ambient"]').click();
    await page.waitForSelector('#huesync-settings:not([hidden])');
    for (const key of ['background_lightning_video', 'background_lightning_games', 'auto_start', 'auto_start_notification']) {
      const toggle = page.locator('#huesync-' + key);
      if (!(await toggle.evaluate(el => el.tagName === 'BUTTON' && el.classList.contains('pill')))) fail(key + ' is not a standard pill toggle');
      if (await toggle.getAttribute('aria-pressed') !== String(settings[key]) ||
          await toggle.textContent() !== (settings[key] ? 'On' : 'Off')) fail(key + ' does not show its current state');
    }
    const categories = await page.locator('#ambient-huesync, #ambient-piccap').evaluateAll(els => els.filter(el => !el.hidden).map(el => el.querySelector('.pv-sec').textContent));
    if (JSON.stringify(categories) !== JSON.stringify(['Hue Sync', 'PicCap'])) fail('integration categories are missing or in the wrong order');
    if (await page.locator('#row-huesync .prot-title').textContent() !== 'Hue Sync Enabled' || await page.locator('#row-piccap .prot-title').textContent() !== 'PicCap Enabled') fail('enabled labels differ');
    if (!(await page.locator('#row-piccap .prot-desc').textContent()).includes('Hyperion or HyperHDR')) fail('PicCap description omits a supported server');
    if (await page.locator('#huesync-settings').evaluate(el => el.closest('.panel').id) !== 'ambientpane') fail('settings are on the wrong page');
    await page.locator('#btn_piccap').click();
    await page.waitForFunction(() => document.getElementById('btn_piccap').dataset.on === '1');
    if (!piccapRunning || !streaming || writes.some(command => command.action === 'huesync')) fail('turning on PicCap changed Hue Sync');
    await page.locator('#btn_huesync').click();
    await page.waitForFunction(() => document.getElementById('btn_huesync').dataset.on === '');
    if (!piccapRunning || writes.filter(command => command.action === 'piccap').length !== 1) fail('turning off Hue Sync changed PicCap');
    await page.evaluate(() => showTab('control'));
    await page.waitForSelector('#control-ambient:not([hidden])');
    const underVolume = await page.evaluate(() => document.getElementById('control-ambient').getBoundingClientRect().top >= document.getElementById('control-volume').getBoundingClientRect().bottom);
    if (!underVolume) fail('remote toggles are not below Volume');
    const shortcuts = await page.locator('#control-ambient button').evaluateAll(els => els.map(el => el.querySelector('[data-t]').textContent));
    if (JSON.stringify(shortcuts) !== JSON.stringify(['Hue Sync', 'PicCap'])) fail('remote shortcut order or short labels are wrong');
    if (await page.locator('#ctl_piccap').getAttribute('aria-pressed') !== 'true' || await page.locator('#ctl_huesync').getAttribute('aria-pressed') !== 'false') fail('remote toggle states differ from Ambient Light');
    await page.locator('#ctl_huesync').click();
    await page.waitForFunction(() => document.getElementById('ctl_huesync').getAttribute('aria-pressed') === 'true' && document.getElementById('btn_huesync').dataset.on === '1');
    await page.locator('#ctl_piccap').click();
    await page.waitForFunction(() => document.getElementById('ctl_piccap').getAttribute('aria-pressed') === 'false' && document.getElementById('btn_piccap').dataset.on === '');
    if (!streaming || piccapRunning) fail('remote quick toggles are not independent');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.getElementById('control-volume').getBoundingClientRect().width > 300);
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail('remote labels overflow on a phone');
    await page.evaluate(() => showTab('ambient'));
    if (await page.locator('#huesync-current_ec option').first().textContent() !== settings.ec_list[0].name) fail('area name was not rendered as text');
    if (await page.locator('#huesync-settings img').count()) fail('area markup was interpreted');
    if (await page.locator('#huesync-readiness').count()) fail('readiness paragraph is still shown');
    if (await page.locator('#huesync-more').count()) fail('More settings submenu remains');
    if (!(await page.locator('#huesync-auto_start').isVisible())) fail('startup switches are not directly accessible');
    for (const [width, colorScheme] of [[390, 'light'], [1280, 'dark']]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail('ambient page overflows at width ' + width);
    }
    const changes = [
      ['brightness', 60], ['intensity', 3], ['sync_mode', '0'], ['current_ec', 'area-b'],
      ['background_lightning_video', false], ['background_lightning_games', true], ['auto_start', true], ['auto_start_notification', false]
    ];
    for (const [key, value] of changes) {
      await page.evaluate(() => tick());
      const reply = page.waitForResponse(response => {
        if (new URL(response.url()).pathname !== '/api/control') return false;
        const command = response.request().postDataJSON();
        return command.action === 'huesyncSetting' && command.value.key === key;
      });
      const element = page.locator('#huesync-' + key);
      if (typeof value === 'boolean') await element.click();
      else if (key === 'brightness') { await element.fill(String(value)); await element.blur(); }
      else await element.selectOption(String(value));
      const command = (await reply).request().postDataJSON();
      await page.waitForFunction(() => !huesyncSettingsBusy);
      if (!command || command.action !== 'huesyncSetting' || command.value.key !== key || command.value.value !== value) fail('wrong command for ' + key);
      if (typeof value === 'boolean') {
        await page.waitForFunction(({ key, value }) => document.getElementById('huesync-' + key).getAttribute('aria-pressed') === String(value), { key, value });
        if (!(await element.evaluate((el, value) => el.classList.contains(value ? 'good' : 'idle'), value)) ||
            await element.textContent() !== (value ? 'On' : 'Off')) fail(key + ' pill did not update after confirmation');
      }
    }
    refuse = true;
    await page.locator('#huesync-auto_start').click();
    await page.waitForFunction(() => !huesyncSettingsBusy);
    if (await page.locator('#huesync-auto_start').getAttribute('aria-pressed') !== 'true' ||
        !(await page.locator('#huesync-auto_start').evaluate(el => el.classList.contains('good')))) fail('a refused boolean write changed its pill state');
    await page.locator('#huesync-brightness').fill('10');
    await page.locator('#huesync-brightness').blur();
    await page.waitForFunction(() => !huesyncSettingsBusy);
    if (await page.locator('#huesync-brightness').inputValue() !== '60') fail('a refused write left an optimistic value visible');
    settings._stale = ['brightness', 'auto_start'];
    await page.evaluate(() => tick());
    await page.waitForFunction(() => document.querySelector('#huesync-brightness').disabled && document.querySelector('#huesync-auto_start').disabled);
    if (!(await page.locator('#row-huesync-brightness').isVisible())) fail('a temporary failure removed the supported control');
    delete settings._stale;
    diagnostics.busy = true;
    await page.evaluate(() => tick());
    await page.waitForFunction(() => document.querySelector('#btn_huesync').disabled && document.querySelector('#ctl_huesync').disabled && document.querySelector('#huesync-auto_start').disabled);
    diagnostics.busy = false;
    diagnostics.bridge.Authorized = false;
    await page.evaluate(() => tick());
    await page.waitForFunction(() => document.querySelector('#huesync-intensity').disabled);
    if (await page.locator('#huesync-readiness').count()) fail('authorization produced a persistent status paragraph');
    diagnostics.bridge.Authorized = true;
    writable = false;
    await page.evaluate(() => tick());
    await page.waitForFunction(() => document.querySelector('#huesync-brightness').disabled && document.querySelector('#btn_piccap').disabled && document.querySelector('#ctl_piccap').disabled && document.querySelector('#ctl_huesync').disabled);
    for (const key of ['background_lightning_video', 'background_lightning_games', 'auto_start', 'auto_start_notification']) delete settings[key];
    await page.evaluate(() => tick());
    await page.waitForSelector('#row-huesync-auto_start[hidden]', { state: 'attached' });
    if (!(await page.locator('#huesync-brightness').isVisible())) fail('primary controls disappeared with unsupported secondary settings');
    supported = false;
    await page.evaluate(() => tick());
    await page.waitForSelector('#huesync-settings[hidden]', { state: 'attached' });
    huesyncPresent = false;
    await page.evaluate(() => tick());
    await page.waitForSelector('#row-huesync[hidden]', { state: 'attached' });
    if (!(await page.locator('#ambient-piccap').isVisible()) || !(await page.locator('#ambient-huesync').isHidden())) fail('missing Hue Sync left an empty category or hid PicCap');
    if (!(await page.locator('#ctl_huesync').evaluate(el => el.hidden))) fail('missing Hue Sync left its shortcut');
    piccapPresent = false;
    await page.evaluate(() => tick());
    await page.waitForFunction(() => document.getElementById('tab-btn-ambient').hidden && activeTab === 'control');
    if (!(await page.locator('#ambientpane').isHidden())) fail('unavailable Ambient Light panel remained open');
    if (!(await page.locator('#control-ambient').evaluate(el => el.hidden))) fail('empty remote toggle group remains visible');
    await page.evaluate(() => showTab('ambient'));
    if (await page.evaluate(() => activeTab) === 'ambient') fail('an unavailable Ambient Light tab can still be opened');
    huesyncPresent = true;
    await page.evaluate(() => tick());
    await page.waitForFunction(() => !document.getElementById('tab-btn-ambient').hidden);
    await page.evaluate(() => showTab('ambient'));
    await page.waitForSelector('#row-huesync:not([hidden])');
    if (await page.locator('#ambient-empty').isVisible()) fail('empty message remains with Hue Sync alone');
    if (!(await page.locator('#ambient-piccap').isHidden()) || !(await page.locator('#ambient-huesync').isVisible())) fail('missing PicCap left an empty category or hid Hue Sync');
    if (!(await page.locator('#ctl_piccap').evaluate(el => el.hidden))) fail('missing PicCap left its shortcut');
    huesyncPresent = false;
    await page.goto(base + '/?tab=ambient');
    await page.waitForFunction(() => ambientAvailable === false && activeTab === 'control');
    if (!(await page.locator('#tab-btn-ambient').isHidden()) || !(await page.locator('#control-ambient').isHidden())) fail('a deep link offered Ambient Light with neither integration installed');
  } finally { await page.unrouteAll({ behavior: 'wait' }); await page.close(); }
}

async function visitTvHuesync(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const fail = message => problems.push('TV Hue Sync: ' + message);
  page.on('pageerror', error => fail(error.message));
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/huesync-settings.json'), 'utf8')).settings;
  settings.ec_list[0].name = '<img src=x onerror=alert(1)>';
  const diagnostics = { busy: false, bridge: { Connected: true, Authorized: true } };
  const writes = [];
  let writable = true, present = true, refuse = false, streaming = true, piccapRunning = true, piccapPresent = true;
  async function choose(key) {
    await page.evaluate(key => {
      sel = rows.findIndex(row => row.key === key);
      if (sel < 0) throw new Error('missing Hue Sync row ' + key);
      render();
    }, key);
  }
  async function press(key) {
    await choose(key);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !busy);
  }
  try {
    await page.route('**/api/stats*', async route => {
      const response = await route.fetch();
      const stats = await response.json();
      delete stats.huesyncStreaming;
      delete stats.piccapCapture;
      if (piccapPresent) stats.piccapCapture = { running: piccapRunning, writable };
      if (present) stats.huesyncStreaming = { streaming, writable, diagnostics, settings };
      await route.fulfill({ json: stats });
    });
    await page.route('**/api/control', async route => {
      const command = route.request().postDataJSON();
      writes.push(command);
      if (!refuse) {
        if (command.action === 'huesyncSetting') settings[command.value.key] = command.value.value;
        if (command.action === 'huesync') streaming = command.value;
        if (command.action === 'piccap') piccapRunning = command.value;
      }
      await route.fulfill({ json: { ok: !refuse, error: refuse ? 'Synthetic failure' : undefined, settings } });
    });
    await page.goto(base + '/assets/dashboard.html?tab=ambient');
    await page.waitForFunction(() => rows.some(row => row.act === 'huesyncAdjust'));
    const categories = await page.evaluate(() => rows.filter(row => row.head).map(row => row.label));
    if (JSON.stringify(categories) !== JSON.stringify(['Hue Sync', 'PicCap'])) fail('integration categories are missing or in the wrong order');
    const labels = await page.evaluate(() => rows.filter(row => row.key === 'streaming' || row.key === 'piccap').map(row => row.label));
    if (JSON.stringify(labels) !== JSON.stringify(['Hue Sync Enabled', 'PicCap Enabled'])) fail('enabled labels are inconsistent');
    if (!(await page.evaluate(() => rows.find(row => row.key === 'piccap').hint)).includes('Hyperion or HyperHDR')) fail('PicCap hint omits a supported server');
    if (await page.locator('#rows img').count()) fail('area name was interpreted as markup');
    if (await page.evaluate(() => T().key) !== 'ambient') fail('ambient controls are not a top-level menu');
    for (const value of [false, true]) {
      await press('piccap');
      await page.waitForFunction(value => rows.some(row => row.key === 'piccap' && row.next === !value), value);
      if (writes[writes.length - 1].action !== 'piccap' || writes[writes.length - 1].value !== value || !streaming) fail('PicCap command changed Hue Sync');
    }
    await press('streaming');
    if (writes[writes.length - 1].action !== 'huesync' || writes[writes.length - 1].value !== false) fail('streaming command is wrong');
    await choose('brightness');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !adjusting && !adjustInFlight);
    const brightness = writes.filter(command => command.action === 'huesyncSetting' && command.value.key === 'brightness');
    if (!brightness.length || brightness[brightness.length - 1].value.value !== 61) fail('remote brightness adjustment sent the wrong final value');
    for (const [key, value] of [['intensity', 3], ['sync_mode', '1'], ['current_ec', 'area-example-b']]) {
      await press(key);
      const command = writes[writes.length - 1];
      if (command.action !== 'huesyncSetting' || command.value.key !== key || command.value.value !== value) fail('wrong native command for ' + key);
    }
    if (await page.evaluate(() => rows.some(row => row.key === 'huesyncMore') || sub !== null)) fail('More settings submenu remains');
    for (const [key, value] of [['background_lightning_video', false], ['background_lightning_games', true], ['auto_start', false], ['auto_start_notification', true]]) {
      await press(key);
      const command = writes[writes.length - 1];
      if (command.action !== 'huesyncSetting' || command.value.key !== key || command.value.value !== value) fail('wrong secondary command for ' + key);
    }
    refuse = true;
    await press('intensity');
    await page.waitForFunction(() => rows.some(row => row.key === 'intensity' && row.value === 'Extreme'));
    if (!(await page.locator('#flash').textContent()).includes('Synthetic failure')) fail('failed command had no short error');
    writable = false;
    await page.evaluate(() => fetchTab(true));
    await page.waitForFunction(() => rows.some(row => row.key === 'streaming' && !row.act) && rows.some(row => row.key === 'piccap' && !row.act));
    const count = writes.length;
    await press('streaming');
    await press('piccap');
    if (writes.length !== count) fail('read-only row sent a command');
    writable = true; diagnostics.busy = true;
    await page.evaluate(() => fetchTab(true));
    await page.waitForFunction(() => rows.some(row => row.key === 'brightness' && !row.act));
    await press('brightness');
    if (writes.length !== count) fail('busy row sent a command');
    present = false;
    await page.evaluate(() => fetchTab(true));
    await page.waitForFunction(() => rows.length === 2 && rows[0].head && rows[0].label === 'PicCap' && rows[1].key === 'piccap');
    piccapPresent = false;
    await page.evaluate(() => fetchTab(true));
    await page.waitForFunction(() => !TABS.some(section => section.key === 'ambient') && T().key !== 'ambient');
    if (await page.locator('#tabs [data-label="Ambient Light"]').count()) fail('the unavailable TV tab remained in navigation');
    await page.reload();
    await page.waitForFunction(() => !TABS.some(section => section.key === 'ambient') && T().key !== 'ambient');
    const emptyText = await page.locator('#rows').textContent();
    if (emptyText.includes('Hue Sync Enabled') || emptyText.includes('PicCap Enabled')) fail('an empty Ambient Light deep link left controls visible');
    present = true; streaming = false;
    await page.reload();
    await page.waitForFunction(() => rows.some(row => row.head && row.label === 'Hue Sync') && !rows.some(row => row.key === 'piccap'));
    if (await page.evaluate(() => T().key) !== 'ambient') fail('a stopped Hue Sync integration did not retain its TV tab');
    if (await page.evaluate(() => rows.some(row => row.head && row.label === 'PicCap'))) fail('missing PicCap left an empty category');
    present = false; piccapPresent = true; piccapRunning = false;
    await page.reload();
    await page.waitForFunction(() => rows.length === 2 && rows[1].key === 'piccap' && rows[1].next === true);
    if (await page.evaluate(() => T().key) !== 'ambient') fail('a stopped PicCap integration did not retain its TV tab');
  } finally { await page.unrouteAll({ behavior: 'wait' }); await page.close(); }
}

// Feed both dashboards the same sequence of ConnMan results. A test must
// never change the host firewall or send a request to the selected site.
async function visitConnectivity(browser, base, problems) {
  const languages = process.env.CHECK_JOB === 'connectivity'
    ? 'en pl ar cs es fi fr hu it pt pt-br ru sv tr vi'.split(' ') : ['en'];
  for (const lang of languages) {
    try { await checkConnectionLanguage(browser, base, problems, lang); }
    catch (err) { throw new Error(lang + ' connection check: ' + err.message); }
  }
}

async function checkConnectionLanguage(browser, base, problems, lang) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(7500);
  page.on('pageerror', err => problems.push('connection check: ' + err.message));
  const assert = require('assert');
  const site = 'https://check.example.org/';
  const state = { enabled: false, custom: false, writable: true, url: site,
    network: { state: 'ready', http: false, checking: false } };
  const writes = [];
  try {
    await page.route('**/api/local-connectivity*', async route => {
      const req = route.request();
      if (req.url().includes('details=1')) return route.fulfill({ json: {
        service: { dns: ['192.0.2.1'], host: 'lgtvonline.lge.com', ipv4: ['0.0.0.0'] }
      } });
      if (req.method() === 'POST') {
        const cmd = req.postDataJSON();
        writes.push(cmd);
        if (cmd.testUrl) return route.fulfill({ json: { ok: false, code: 301 } });
        if (!cmd.check) {
          state.custom = !!cmd.customUrl;
          state.enabled = state.custom || cmd.enabled;
          state.ready = state.last = state.recent = state.enabled;
          state.result = state.custom ? { ok: true, code: 204 } : null;
          state.network = { state: 'online', http: true };
        }
      }
      await route.fulfill({ json: state });
    });
    await page.route('**/api/setup', async route => {
      const setup = await (await route.fetch()).json();
      await route.fulfill({ json: Object.assign(setup, { ok: true, writable: true }) });
    });
    await page.goto(base + '/?tab=server&open=advanced&lang=' + lang);
    assert(!await page.locator('#local-check-box').evaluate(el => el.open), 'Internet connection should start collapsed');
    await page.locator('#local-check-summary').filter({ hasText: /\S/ }).waitFor();
    await page.locator('#local-check-box > summary').click();
    await page.locator('#local-check-service').filter({ hasText: '0.0.0.0' }).waitFor();
    await page.waitForSelector('#local-check-lg.on');
    Object.assign(state, { network: { state: 'online', http: null, internet: true, checking: false } });
    await page.evaluate(() => loadLocalCheck());
    assert.strictEqual(await page.locator('#local-check-info .pv-row').count(), 1, 'hide empty HTTP check and LG response rows when http is null');
    Object.assign(state, { network: { state: 'ready', http: false, checking: false } });
    await page.evaluate(() => loadLocalCheck());
    assert.strictEqual(await page.locator('#local-check-info .pv-row').count(), 2, 'show HTTP check row when firmware reports http status');
    await page.locator('#local-check-custom').click();
    await page.waitForSelector('#local-check-custom.on');
    assert.deepStrictEqual(writes.shift(), { customUrl: site });
    await page.locator('#custom-test').click();
    await page.locator('#custom-result').filter({ hasText: '301' }).waitFor();
    assert.deepStrictEqual(writes.shift(), { testUrl: site });
    await page.locator('#local-check-info').filter({ hasText: 'HTTP 204' }).waitFor();
    await page.locator('#local-check-service').filter({ hasText: '0.0.0.0' }).waitFor();
    await page.locator('#local-check-sim').click();
    await page.locator('#local-check-info').filter({ hasText: 'HTTP 200' }).waitFor();
    assert.deepStrictEqual(writes.shift(), { enabled: true });
    assert(!await page.locator('#local-check-dns-warning').isVisible());
    Object.assign(state, { last: false, network: { state: 'online', http: null, internet: true } });
    await page.evaluate(() => loadLocalCheck());
    assert(!/OK/.test(await page.locator('#local-check-result').innerText()), 'online without a local response is not confirmed');
    state.dnsOnly = true;
    await page.evaluate(() => loadLocalCheck());
    assert(/OK/.test(await page.locator('#local-check-result').innerText()), 'DNS-only TV with online status shows simulation ready');
    state.dnsOnly = false;
    state.last = true;
    await page.evaluate(() => loadLocalCheck());
    assert(/OK/.test(await page.locator('#local-check-result').innerText()), 'general internet status can confirm a local response');
    state.network.http = false;
    await page.evaluate(() => loadLocalCheck());
    assert(!/OK/.test(await page.locator('#local-check-result').innerText()), 'explicit HTTP failure takes precedence');
    Object.assign(state, { ready: false, last: false, starting: true, network: { state: 'ready', http: false } });
    await page.evaluate(() => loadLocalCheck());
    const preparing = lang === 'en' ? 'Preparing simulation'
      : require('../server/assets/i18n/' + lang + '.json')['pv.connectivity.starting'].text;
    assert((await page.locator('#local-check-result').innerText()).includes(preparing));
    Object.assign(state, { starting: false, error: 'ENOTFOUND', dnsIssue: true });
    await page.evaluate(() => loadLocalCheck());
    assert(await page.locator('#local-check-dns-warning').isVisible());
    assert(!/OK/.test(await page.locator('#local-check-result').innerText()));
    Object.assign(state, { dnsIssue: false, error: '', ready: true, last: true, network: { state: 'online', http: true } });
    await page.goto(base + '/assets/dashboard.html?tab=settings&lang=' + lang);
    const select = async act => {
      await page.waitForFunction(a => rows.some(r => r.act === a), act);
      await page.evaluate(a => { sel = rows.findIndex(r => r.act === a); render(); }, act);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !tvCheckWriting);
      assert.strictEqual(await page.evaluate(() => rows[sel].act), act);
    };
    for (const command of [{ enabled: false }, { customUrl: site }, { enabled: true }]) {
      await select('tvCheckMode');
      assert.deepStrictEqual(writes.shift(), command);
    }
    await select('tvCheckNow');
    assert.deepStrictEqual(writes.shift(), { check: true });
    state.network = { state: 'online', http: null, internet: true };
    state.last = false;
    await page.evaluate(() => refreshTvCheck());
    assert.notStrictEqual(await page.evaluate(() => tvCheckRows()[1].cls), 'st good');
    state.last = true;
    await page.evaluate(() => refreshTvCheck());
    assert.strictEqual(await page.evaluate(() => tvCheckRows()[1].cls), 'st good');
    state.network.http = false;
    await page.evaluate(() => refreshTvCheck());
    assert.notStrictEqual(await page.evaluate(() => tvCheckRows()[1].cls), 'st good');
    state.writable = false;
    await page.evaluate(() => refreshTvCheck());
    assert(!await page.evaluate(() => rows.some(r => r.act === 'tvCheckMode' || r.act === 'tvCheckNow')));
    assert.strictEqual(writes.length, 0);
    state.writable = true;
    state.enabled = false;
    state.customSupported = false;
    await page.evaluate(() => refreshTvCheck());
    assert(await page.evaluate(() => rows.some(r => r.act === 'tvCheckMode' && r.body.enabled === true)));
    state.supported = false;
    await page.evaluate(() => refreshTvCheck());
    assert(!await page.evaluate(() => rows.some(r => r.tvCheck)));
    await page.goto(base + '/?tab=server&open=advanced&lang=' + lang);
    await page.waitForSelector('#local-check-box[hidden]', { state: 'attached' });
    assert(!await page.locator('#local-check-box').isVisible());
    assert.strictEqual(writes.length, 0);
  } finally { await page.close(); }
}

/*
 * A screen saver's own settings: each kind of control sends its value, changes
 * made together go in one save, a refused one goes back to what it was, and
 * Undo all changes is offered only while something is changed. A long list to
 * tick stays where it was scrolled when it is drawn again. The saver's preview
 * page is told of a change as it is made, and cannot reach the server.
 */
async function visitSaverSettings(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('Saver settings: ' + message);
  page.on('pageerror', error => fail(error.message));
  const own = { metal: 'gold', accent: '#c9a227', size: 85, seconds: true, marks: ['12'] };
  const marks = Array.from({ length: 24 }, (_, i) => ({ value: String(i + 1), label: { en: 'Mark ' + (i + 1) } }));
  let now = { ...own };
  const writes = [];
  try {
    await page.route('**/api/screensaver', async route => {
      const data = await (await route.fetch()).json();
      Object.assign(data, { writable: true, held: false, current: 'clock' });
      data.modes.forEach(m => { m.active = m.id === 'clock'; });
      const clock = data.modes.find(m => m.id === 'clock');
      clock.previewPage = { url: '/saver-preview/clock/preview.html', locale: 'fi_FI', clock12: false };
      const group = { en: 'Colors' };
      clock.settings = { value: 'dial=gold', fields: [
        { key: 'size', type: 'number', slider: true, label: { en: 'Size' }, min: 60, max: 100, step: 5, unit: '%' },
        { key: 'metal', type: 'select', label: { en: 'Metal' }, group, options: [{ value: 'gold', label: { en: 'Gold' } }, { value: 'steel', label: { en: 'Steel' } }] },
        { key: 'accent', type: 'color', label: { en: 'Accent' }, group },
        { key: 'seconds', type: 'toggle', label: { en: 'Seconds' } },
        { key: 'marks', type: 'multiselect', label: { en: 'Marks' }, options: marks }
      ].map(f => ({ ...f, value: now[f.key], default: own[f.key] })) };
      await route.fulfill({ json: data });
    });
    await page.route('**/api/control', async route => {
      const { action, value } = route.request().postDataJSON();
      if (action !== 'screensaverSettings') return route.fulfill({ json: { ok: true } });
      writes.push(value.values);
      const refused = value.values.accent === '#ff0000';
      if (!refused) Object.entries(value.values).forEach(([k, v]) => { now[k] = v === null ? own[k] : v; });
      await route.fulfill({ json: refused ? { ok: false, error: 'refused' } : { ok: true } });
    });
    await page.route('**/saver-preview/clock/preview.html', route => route.fulfill({ contentType: 'text/html',
      body: `<p id="got"></p><p id="reach"></p><script>
        addEventListener('message', e => { got.textContent = e.data.choice; });
        try { reach.textContent = parent.document.title; } catch (e) { reach.textContent = 'refused'; }
        parent.postMessage('ready', '*');</script>` }));
    await page.goto(base + '/?tab=screensaver');
    await page.locator('#ss-set-row:not([hidden])').waitFor();
    const preview = page.frameLocator('#ss-set-preview iframe');
    const previewSays = text => preview.locator('#got').getByText(text, { exact: true }).waitFor({ timeout: 4000 })
      .catch(async () => fail('the preview was told ' + await preview.locator('#got').textContent() + ', not ' + text));
    await previewSays('dial=gold');
    if (await preview.locator('#reach').textContent() !== 'refused') fail('the preview can reach the dashboard');
    await page.locator('#ss-set-size').evaluate(el => { el.value = 60; el.dispatchEvent(new Event('input', { bubbles: true })); el.value = 85; });
    await previewSays('dial=gold&size=60');
    if (await page.locator('#ss-set-reset').isVisible()) fail('undo is offered with nothing changed');
    await page.locator('#ss-set-metal').selectOption('steel');
    await page.locator('#ss-set-seconds').click();
    await page.locator('#ss-set-size').press('ArrowRight');
    await page.locator('#ss-set-size').press('ArrowRight');
    if (await page.locator('#ss-set-size + .num').textContent() !== '95%') fail('the slider does not say where it is');
    await page.locator('#ss-set-reset').waitFor();
    if (JSON.stringify(writes) !== JSON.stringify([{ metal: 'steel', seconds: false, size: 95 }])) fail('unexpected writes: ' + JSON.stringify(writes));
    if (await page.evaluate(() => document.activeElement.id) !== 'ss-set-size') fail('the slider lost focus when saved');
    const list = page.getByRole('group', { name: 'Marks' });
    await list.getByLabel('Mark 24', { exact: true }).check();
    await list.getByLabel('Mark 20', { exact: true }).check();
    await previewSays('dial=gold&marks=12,20,24');
    const scrolled = await list.evaluate(el => el.scrollTop);
    if (!scrolled) fail('the end of a long list is shown without scrolling it');
    if (!await waitUntil(page, async () => writes.length === 2 && await page.evaluate(() => !ssSetBusy && ssSetKey_ !== ''))) fail('ticks were not saved together');
    if (JSON.stringify(writes[1]) !== '{"marks":["12","20","24"]}') fail('the ticks saved ' + JSON.stringify(writes[1]));
    if (await list.evaluate(el => el.scrollTop) !== scrolled) fail('the list to tick went back to its start when saved');
    if (await page.evaluate(() => document.activeElement.value) !== '20') fail('the box ticked lost focus when saved');
    await page.locator('#ss-set-accent').fill('#ff0000');
    if (!await waitUntil(page, async () => writes.length === 3 && await page.locator('#ss-set-accent').inputValue() === '#c9a227')) fail('a refused color stays shown');
    await page.locator('#ss-set-reset').click();
    await page.locator('#ss-set-reset').waitFor({ state: 'hidden' });
    if (Object.values(writes[3]).some(v => v !== null) || await list.locator(':checked').count() !== 1 || await page.locator('#ss-set-metal').inputValue() !== 'gold') fail('undo did not put the values back');
  } finally { await page.unrouteAll({ behavior: 'wait' }); await page.close(); }
}

/*
 * The settings a launcher and an add-on declare: every kind of control saves
 * its value, a slider moved with its keys and boxes ticked one after another
 * save once, and settings with a heading come after those without.
 */
async function visitDeclaredSettings(browser, base, problems) {
  const group = { en: 'Tiles' };
  const own = { size: 100, edge: '#c9a227', clock: true, units: 'c', shown: ['tv'], rows: 2, helper: '' };
  const declared = [
    { key: 'size', type: 'number', slider: true, label: { en: 'Tile size' }, group, min: 80, max: 120, step: 5, unit: '%' },
    { key: 'edge', type: 'color', label: { en: 'Outline' }, group },
    { key: 'clock', type: 'toggle', label: { en: '24-hour clock' } },
    { key: 'units', type: 'select', label: { en: 'Units' }, options: [{ value: 'c', label: { en: 'Celsius' } }, { value: 'f', label: { en: 'Fahrenheit' } }] },
    { key: 'shown', type: 'multiselect', label: { en: 'Shown' }, options: ['tv', 'music', 'news'].map(value => ({ value, label: { en: value } })) },
    { key: 'rows', type: 'number', label: { en: 'Rows' }, min: 1, max: 4, step: 1 },
    { key: 'helper', type: 'text', label: { en: 'Helper address' }, maxLength: 40 }
  ];
  for (const kind of ['launcher', 'addon']) {
    const page = await browser.newPage();
    const fail = message => problems.push('Declared settings (' + kind + '): ' + message);
    page.on('pageerror', error => fail(error.message));
    let now = { ...own };
    const writes = [];
    const fields = () => declared.map(f => ({ ...f, value: now[f.key], default: own[f.key] }));
    const keep = values => {
      writes.push(values);
      Object.entries(values).forEach(([k, v]) => { now[k] = v === null ? own[k] : v; });
    };
    try {
      await page.route('**/api/home**', async route => {
        const data = route.request().postDataJSON();
        if (kind === 'launcher' && data && data.settings) keep(data.settings);
        await route.fulfill({ json: { ok: true, available: true, enabled: true, supported: { ok: true }, installed: true, writable: true,
          layout: { rows: ['app', 'dev', 'ch'], order: { app: [], dev: [], ch: [] }, hidden: { app: [], dev: [], ch: [] }, channels: [], hintSeen: true, searchHintSeen: true },
          apps: [], devices: [], channels: [], order: { app: [], dev: [], ch: [] }, sources: { channels: 0 }, wallpapers: { slots: {} },
          launchers: { chosen: 'mine', launchers: [{ id: 'mine', title: 'Mine', kind: 'app', source: 'own', chosen: true, settings: { revision: 'r', fields: fields() } }] } } });
      });
      await page.route('**/api/addons**', async route => {
        const data = route.request().postDataJSON();
        if (data) keep(data.settings || data.changes || data.values);
        const addon = { id: 'mine', title: 'Mine', version: '1.0.0', author: 'Me', actions: [], permissions: [], settings: fields() };
        await route.fulfill({ json: data ? { ok: true, addon } : { ok: true, writable: true, addons: [addon] } });
      });
      await page.goto(base + (kind === 'launcher' ? '/?tab=home' : '/?tab=apps'));
      await page.evaluate(k => k === 'launcher' ? loadHome() : loadAddons(), kind);
      const box = page.locator(kind === 'launcher' ? '#home-launcher-settings' : '#addons-installed');
      const field = key => box.locator('[data-key="' + key + '"]');
      await field('size').waitFor({ state: 'attached' });
      const order = await box.locator('[data-key]').evaluateAll(els => els.map(el => el.dataset.key).join());
      if (order !== 'clock,units,shown,rows,helper,size,edge') fail('drawn in the order ' + order);
      if (await box.locator('.set-head').allTextContents().then(x => x.join()) !== 'Tiles') fail('the heading is missing');
      // Set as a press or a pick would, as the box may be in a closed section.
      const set = (key, value) => field(key).evaluate((el, v) => {
        if (el.tagName === 'BUTTON') return el.click();
        el.value = v;
        ['input', 'change'].forEach(name => el.dispatchEvent(new Event(name, { bubbles: true })));
      }, value);
      const saved = async (expected, what) => {
        if (!await waitUntil(page, () => JSON.stringify(writes[writes.length - 1]) === JSON.stringify(expected))) fail(what + ' saved ' + JSON.stringify(writes[writes.length - 1]));
        await page.waitForTimeout(150);
      };
      await set('clock'); await saved({ clock: false }, 'the toggle');
      await set('units', 'f'); await saved({ units: 'f' }, 'the select');
      await set('rows', '3'); await saved({ rows: 3 }, 'the number');
      await set('helper', 'http://a'); await saved({ helper: 'http://a' }, 'the text');
      await set('edge', '#00ff00'); await saved({ edge: '#00ff00' }, 'the color');
      const before = writes.length;
      await set('size', '105'); await set('size', '110');
      if (await field('size').evaluate(el => el.nextElementSibling.textContent) !== '110%') fail('the slider does not say where it is');
      await saved({ size: 110 }, 'the slider');
      if (writes.length !== before + 1) fail('a slider moved twice saved ' + (writes.length - before) + ' times');
      const tick = value => field('shown').locator('input[value="' + value + '"]').evaluate(el => el.click());
      await tick('news'); await tick('music'); await tick('tv');
      await saved({ shown: ['music', 'news'] }, 'the list to tick');
      if (writes.length !== before + 2) fail('three boxes ticked saved ' + (writes.length - before - 1) + ' times');
    } finally { await page.unrouteAll({ behavior: 'wait' }); await page.close(); }
  }
}

// The warning about LG's updates: only while they are allowed and a saver of Glasshouse's is on, and one press blocks them.
async function visitSaverUpdatesNote(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('screen saver updates note: ' + message);
  page.on('pageerror', error => fail(error.message));
  let blocked = false, current = 'clock';
  const writes = [];
  try {
    await page.route('**/api/screensaver', async route => {
      const data = await (await route.fetch()).json();
      Object.assign(data, { tvUpdatesBlocked: blocked, current, writable: true });
      const cannot = { available: false, active: false, note: 'It needs webOS 99 or later.' };
      Object.assign(data.modes.find(m => m.id === 'pelagia'), cannot);
      data.modes.push(Object.assign({ id: 'user-newer', label: 'Newer', description: '', builtin: false }, cannot));
      await route.fulfill({ json: data });
    });
    await page.route('**/api/control', async route => {
      const cmd = route.request().postDataJSON();
      if (cmd.action === 'blockTvUpdates') { writes.push(cmd.value); blocked = cmd.value; }
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto(base + '/?tab=screensaver');
    await page.waitForSelector('#ss-updates:not([hidden])');
    // One of Glasshouse's own that the TV cannot show is left out; one added on the TV says why.
    const cards = await page.locator('#ss-list').innerText();
    if (/Pelagia/.test(cards)) fail('Pelagia is listed on a TV that cannot show it');
    if (!/Newer[\s\S]*It needs webOS 99/.test(cards)) fail('one added on the TV is not listed with its reason');
    await page.locator('#ss-updates-block').click();
    await page.waitForSelector('#ss-updates', { state: 'hidden' });
    if (JSON.stringify(writes) !== '[true]') fail('unexpected writes: ' + JSON.stringify(writes));
    blocked = false; current = 'stock';
    await page.evaluate(() => loadScreensavers());
    if (await page.locator('#ss-updates').isVisible()) fail("shown while LG's own screen saver is on");
  } finally { await page.unrouteAll({ behavior: 'wait' }); await page.close(); }
}

async function visitAdblockCards(browser, base, problems) {
  const page = await browser.newPage();
  const fail = message => problems.push('adblock cards: ' + message);
  page.on('pageerror', error => fail(error.message));
  let mode = 'ads';
  const writes = [];
  let acceptDialog = false;
  page.on('dialog', d => acceptDialog ? d.accept() : d.dismiss());
  try {
    await page.route('**/api/privacy', async route => {
      const response = await route.fetch();
      const data = await response.json();
      data.adblock = { enabled: mode !== 'off', mode, custom: null };
      data.simple = require('../server/lib/privacy').simpleSummary({
        adblock: data.adblock,
        consent: { known: [{ key: 'voiceAllowed', group: 'watching', enabled: true, settable: true }] }
      });
      await route.fulfill({ json: data });
    });
    await page.route('**/api/control', async route => {
      const cmd = route.request().postDataJSON();
      if (cmd.action === 'setAdBlock') { writes.push(cmd.value); mode = cmd.value; }
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto(base + '/?tab=privacy');
    await page.waitForSelector('#ps-house[data-state="good"]');
    if (await page.locator('#ps-go').isVisible()) fail('voice alone offered a switch-off action');
    const areas = page.locator('#ps-areas .ps-area');
    if (await areas.nth(3).evaluate(el => el.tagName === 'BUTTON')) fail('link to unavailable promotions');
    await areas.nth(1).click();
    if (!await page.locator('#pv-adv[open] .pv-ab .pv-h:focus').count()) fail('ad tracking did not focus the blocker');
    await page.waitForSelector('#ab-cards #ab-ads.ss-card.on');
    if (await page.locator('#ab-cards button.ss-card').count() !== 3) fail('expected 3 tier cards');
    if (await page.locator('#ab-cards [aria-pressed="true"]').count() !== 1) fail('not one card marked in use');
    if (await page.locator('#ab-table').isVisible()) fail('comparison starts expanded');
    await page.locator('#ab-compare > summary').click();
    await page.waitForSelector('#ab-table th[aria-current="true"]');
    if (await page.locator('#ab-table tbody td').count() !== 9) fail('expected three effects for each mode');
    await page.locator('#ab-compare > summary').click();
    await page.locator('.pv-adid-sec > summary').click();
    await page.waitForSelector('#pv-lmt');
    await page.locator('.pv-adid-sec > summary').click();
    await page.locator('#ab-off').click();
    await page.waitForFunction(() => document.getElementById('ab-off').classList.contains('on'));
    await page.waitForSelector('#ps-house[data-state="warn"]');
    if (!await page.locator('#ps-go').isVisible()) fail('no switch-off action with the blocker off');
    if (await page.locator('#ps-go').textContent() !== 'Block ads and tracking') fail('wrong blocker-only action');
    acceptDialog = true;
    await page.locator('#ab-full').click();
    await page.waitForFunction(() => {
      const el = document.getElementById('ab-full');
      return el.classList.contains('on') && el.classList.contains('warn');
    });
    await page.waitForSelector('#ps-house[data-state="good"]');
    await page.locator('#ab-ads').click();
    await page.waitForFunction(() => !document.getElementById('adblock-reconnect').hidden);
    if (JSON.stringify(writes) !== JSON.stringify(['off', 'full', 'ads'])) fail('unexpected tier writes: ' + JSON.stringify(writes));
  } finally { await page.unrouteAll({ behavior: 'wait' }); await page.close(); }
}

/*
 * The remote's Motion mode, offered by the Android app's bridge alone: not
 * in a browser, nor where the phone has no gyroscope. Holding the pad reads
 * the turning each frame and moves the cursor against it (turned left, it
 * goes left), letting go stops reading, and a tap clicks.
 */
async function visitRemoteMotion(browser, base, problems) {
  const fail = what => problems.push('Remote motion: ' + what);
  const open = async bridge => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', e => fail(e.message));
    await page.addInitScript(bridge => {
      if (!bridge) return;
      window.__motion = { reads: [], started: 0, stopped: 0 };
      window.GlasshouseApp = {
        remoteState() {},
        motionAvailable: () => bridge.available,
        motionStart() { window.__motion.started++; },
        motionStop() { window.__motion.stopped++; },
        motionRead: () => window.__motion.reads.shift() || '0,0'
      };
    }, bridge);
    await page.goto(base + '/?view=remote');
    await page.waitForFunction(() => !document.getElementById('tab-control').hidden);
    // The pointer as a TV with LG's network input has it.
    await page.evaluate(() => applyPointerSettings({ enabled: true, transport: 'http' }));
    await page.waitForFunction(() => !document.getElementById('rp-mode-touch').hidden);
    return page;
  };
  const offered = page => page.evaluate(() => !document.getElementById('rp-mode-motion').hidden);
  // The Control tab in the app on a small phone: five modes in the row, and the app
  // told to leave a drag down the touchpad to the page rather than reload it.
  const small = await browser.newContext({ viewport: { width: 360, height: 640 }, userAgent: 'Mozilla/5.0 Glasshouse-Android/0.9.0' });
  const phone = await small.newPage();
  phone.on('pageerror', e => fail(e.message));
  try {
    await phone.addInitScript(() => {
      window.__told = [];
      window.GlasshouseApp = { navState() {}, tabState() {}, remoteState: v => window.__told.push(v), motionAvailable: () => true,
        motionStart() {}, motionStop() {}, motionRead: () => '0,0' };
    });
    await phone.goto(base + '/?tab=control');
    await phone.waitForFunction(() => !document.getElementById('tab-control').hidden);
    await phone.evaluate(() => applyPointerSettings({ enabled: true, transport: 'http' }));
    await phone.waitForFunction(() => !document.getElementById('rp-mode-motion').hidden);
    await phone.waitForTimeout(200);
    for (const mode of ['touch', 'motion', 'keys', 'more', 'buttons']) {
      await phone.locator('#remote-modes [data-mode="' + mode + '"]').click();
      await phone.waitForTimeout(80);
      const past = await phone.evaluate(() => Array.from(document.querySelectorAll('#remote-box button')).filter(b => !b.closest('.rp-apps') &&
        b.getBoundingClientRect().right > document.documentElement.clientWidth).map(b => b.textContent.trim()).concat(
        document.documentElement.scrollWidth > document.documentElement.clientWidth ? ['the page'] : []));
      if (past.length) fail('on a small phone, ' + mode + ' runs off the side: ' + past.join());
    }
    await phone.locator('#rp-mode-touch').click();
    await phone.evaluate(() => { showTab('metrics'); showTab('control'); openRemote(); closeRemote(); });
    const told = await phone.evaluate(() => window.__told.join());
    // Touchpad, Keyboard, then Touchpad, another tab and back: the remote over the touchpad changes nothing.
    if (told !== 'true,false,true,false,true') fail('the app was told ' + told);
  } finally { await small.close(); }
  for (const [label, bridge] of [['in a browser', null], ['without a gyroscope', { available: false }]]) {
    const page = await open(bridge);
    try {
      if (await offered(page)) fail('offered ' + label);
    } finally { await page.close(); }
  }
  const page = await open({ available: true });
  try {
    if (!await offered(page)) { fail('not offered in the app'); return; }
    await page.locator('#remote-modes [data-mode="motion"]').click();
    if (!await page.locator('#motion-pad').isVisible() || await page.locator('#pointer-pad').isVisible()) fail('Motion does not show its own pad');
    const held = await page.evaluate(async () => {
      const sent = [], moves = [];
      window.sendPointer = body => sent.push(body);
      window.queuePointerMove = (dx, dy) => moves.push([dx, dy]);
      const el = document.getElementById('motion-pad');
      const fire = type => el.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true,
        button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true }));
      const frames = n => new Promise(r => { const step = () => (--n ? requestAnimationFrame(step) : r()); requestAnimationFrame(step); });
      fire('pointerdown'); fire('pointerup');
      const clicks = sent.filter(b => b.click).length;
      // 0.05 rad left a frame, for ten frames: about 3 rad/s, a flick.
      window.__motion.reads = Array(10).fill('0.05,0');
      fire('pointerdown');
      await frames(14);
      fire('pointerup');
      const reads = window.__motion.reads.length;
      return { clicks, reads, dx: moves.reduce((n, m) => n + m[0], 0), dy: moves.reduce((n, m) => n + m[1], 0),
        clicked: sent.filter(b => b.click).length - clicks, started: window.__motion.started, stopped: window.__motion.stopped };
    });
    if (held.clicks !== 1) fail('a tap on the pad sent ' + held.clicks + ' clicks');
    if (held.reads) fail(held.reads + ' readings were left unread while held');
    if (held.dx > -300 || held.dy !== 0) fail('half a radian to the left moved the cursor ' + held.dx + ',' + held.dy);
    if (held.clicked) fail('turning while held clicked');
    if (held.started !== 2 || held.stopped !== 2) fail('the sensor started ' + held.started + ' and stopped ' + held.stopped + ' times for two holds');
  } finally { await page.close(); }
}

/*
 * A press goes to the TV on touching down and once only, a hold repeats until
 * it is let go, each after the TV's answer to the one before, and a key pressed
 * from the keyboard still goes once. The 123 keys send their own names.
 */
async function checkHeldKeys(page, fail) {
  const sent = [];
  let waiting = 0, overlapped = false;
  await page.route('**/api/control', async route => {
    sent.push(JSON.parse(route.request().postData()));
    if (++waiting > 1) overlapped = true;
    await new Promise(done => setTimeout(done, 60));
    waiting--;
    await route.fulfill({ json: { ok: true } });
  });
  const names = () => sent.splice(0).map(c => c.action === 'rcu' ? c.value : c.action + c.value).join(',');
  const down = async selector => {
    const box = await page.locator(selector).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  };
  await down('.rp-down');
  await page.waitForTimeout(150);
  const early = sent.length;
  await page.mouse.up();
  await page.waitForTimeout(200);
  const tap = names();
  if (early !== 1 || tap !== 'down') fail('a press on Down sent ' + early + ' before the release and "' + tap + '" in all');
  await down('[data-step="1"]');
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await page.waitForTimeout(250);
  const held = names().split(',');
  if (held.length < 4 || held.length > 9 || held.some(n => n !== 'volumeStep1')) fail('holding volume up for 1.2 s sent ' + JSON.stringify(held));
  if (overlapped) fail('a held key was sent again before the TV had answered');
  await page.waitForTimeout(400);
  if (sent.length) fail('a held key went on after the release: ' + names());
  await down('.rp-left');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(800);
  const lost = names();
  await page.mouse.up();
  if (lost !== 'left') fail('a key held as the window lost the focus sent "' + lost + '"');
  await page.locator('.rp-right').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const typed = names();
  if (typed !== 'right') fail('Enter on the Right key sent "' + typed + '"');
  await page.locator('#remote-modes [data-mode="more"]').click();
  if (await page.locator('.rp-body').isVisible()) fail('123 left the buttons showing');
  for (const button of await page.locator('.rp-more button').all()) { await button.click(); await page.waitForTimeout(90); }
  const more = names();
  if (more !== '1,2,3,4,5,6,7,8,9,channeldown,0,channelup,red,green,yellow,blue,guide,info,mediastop') fail('the 123 keys sent ' + more);
  await page.locator('#remote-modes [data-mode="buttons"]').click();
  // The TV is read again 320 ms after the last press.
  await page.waitForTimeout(600);
  await page.unroute('**/api/control');
}

/*
 * The remote on its own (?view=remote, #1586): on a phone and in a wide
 * window, only the remote, its modes and the way back, in one column, and the
 * full dashboard's remembered tab left alone; in the header's modal (embed=1),
 * no masthead and no way back. Holding an arrow repeats it until it is let go.
 * The header's Remote opens the modal over any tab with the page faded, Esc and
 * Back close it and empty its frame. The Control tab starts with the same
 * remote, on its buttons, or on the keyboard with ?open=.
 */
async function visitRemoteView(browser, base, problems) {
  const fail = what => problems.push('Remote view: ' + what);
  const shown = page => page.evaluate(() => {
    const vis = el => !!el && el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== 'none';
    return {
      cls: document.documentElement.classList.contains('remote-view'),
      // As they appear, top to bottom: the remote orders them with CSS.
      sets: Array.from(document.querySelector('#tab-control .col-controls').children)
        .reduce((all, el) => all.concat(el.id === 'remote-box' ? Array.from(el.children) : [el]), []).filter(vis)
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(el => el.id || el.className),
      vol: [document.getElementById('vol').textContent, document.getElementById('rp-vol').textContent],
      nav: vis(document.getElementById('sidenav')) || vis(document.querySelector('.nav-bar')),
      header: vis(document.querySelector('header')), button: vis(document.getElementById('hdr-remote')),
      cols: document.querySelectorAll('#tab-control .lcols').length,
      pointer: !document.getElementById('disc-pointer').hidden,
      tab: localStorage.getItem('tab'), shownPanels: Array.from(document.querySelectorAll('#panels > section')).filter(s => !s.hidden).map(s => s.id)
    };
  });
  for (const [label, path, viewport] of [['390', '/?view=remote', { width: 390, height: 844 }], ['1400', '/?view=remote', { width: 1400, height: 900 }],
                                         ['embed', '/?view=remote&embed=1', { width: 440, height: 880 }]]) {
    const page = await browser.newPage({ viewport });
    page.on('pageerror', e => fail(label + ': ' + e.message));
    try {
      await page.addInitScript(() => { try { if (!localStorage.getItem('tab')) localStorage.setItem('tab', 'apps'); } catch (e) {} });
      await page.goto(base + path);
      await page.waitForFunction(() => !document.getElementById('tab-control').hidden);
      await page.waitForTimeout(300);
      const s = await shown(page);
      const embed = label === 'embed';
      const want = ['remote-pad', 'remote-modes'].concat(embed ? [] : ['remote-full']);
      if (!s.cls) fail(label + ': no remote-view class');
      if (JSON.stringify(s.sets) !== JSON.stringify(want)) fail(label + ': shows ' + JSON.stringify(s.sets) + ', not ' + JSON.stringify(want));
      if (s.nav) fail(label + ': the tabs are shown');
      if (s.header === embed) fail(label + ': masthead shown ' + s.header);
      if (s.button) fail(label + ': the header\'s Remote shows in the remote');
      if (s.cols) fail(label + ': in columns');
      if (s.vol[0] !== s.vol[1]) fail(label + ': the pad\'s volume says ' + s.vol[1] + ', the Control tab\'s ' + s.vol[0]);
      if (label === '390') {
        // Input: the sources in place of the buttons; Keyboard: the keyboard box; back to the buttons.
        await page.locator('#rp-input').click();
        const inputs = await shown(page);
        if (JSON.stringify(inputs.sets.slice(0, 2)) !== JSON.stringify(['remote-pad', 'control-source'])) fail('Input shows ' + JSON.stringify(inputs.sets));
        if (await page.locator('.rp-body').isVisible()) fail('Input left the buttons showing');
        await page.locator('#remote-modes [data-mode="keys"]').click();
        const keys = await shown(page);
        if (keys.sets.indexOf('disc-keyboard') === -1 || keys.sets.indexOf('control-source') !== -1) fail('Keyboard shows ' + JSON.stringify(keys.sets));
        await page.locator('#remote-modes [data-mode="buttons"]').click();
        if (!(await page.locator('.rp-ring').isVisible())) fail('Buttons left the D-pad hidden');
        if (await page.evaluate(() => localStorage.getItem('remoteMode')) !== 'buttons') fail('the mode is not kept');
        // Off-axis taps between the arrows used to miss every button.
        const targets = await page.locator('.rp-ring').evaluate(ring => {
          const rect = ring.getBoundingClientRect();
          return [[.7,.2],[.8,.7],[.3,.8],[.2,.3],[.5,.5]].map(([x,y]) =>
            document.elementFromPoint(rect.left + x * rect.width, rect.top + y * rect.height)?.closest('button')?.dataset.rcu);
        });
        if (targets.join(',') !== 'up,right,down,left,ok') fail('directional pad hit areas: ' + targets);
        await checkHeldKeys(page, fail);
        // In standby: Power on, everything else put aside, a line saying why; back on, as it was.
        const asleep = async on => page.evaluate(on => {
          const st = document.getElementById('state');
          st.classList.toggle('standby', on);
          st.classList.toggle('on', !on);
          return new Promise(r => setTimeout(() => r({
            label: document.getElementById('rp-screen-label').textContent,
            screen: document.getElementById('rp-screen').disabled,
            others: Array.from(document.querySelectorAll('#remote-pad button')).filter(b => b.id !== 'rp-screen' && !b.disabled).length,
            note: getComputedStyle(document.querySelector('.rp-asleep')).display !== 'none'
          }), 50));
        }, on);
        const off = await asleep(true);
        if (off.label !== 'Power on' || off.screen || off.others || !off.note) fail('in standby: ' + JSON.stringify(off));
        const back = await asleep(false);
        if (back.label !== 'Screen off' || back.others === 0 || back.note) fail('out of standby: ' + JSON.stringify(back));
        // The touchpad with fingers: a tap clicks, a drag moves further than a mouse would, two fingers scroll.
        const pad = await page.evaluate(() => {
          const sent = [], moves = [];
          window.sendPointer = body => sent.push(body);
          window.queuePointerMove = (dx, dy) => moves.push([dx, dy]);
          const el = document.getElementById('pointer-pad');
          const fire = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1,
            clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true }));
          fire('pointerdown', 1, 100, 100); fire('pointerup', 1, 100, 100);
          const clicks = sent.filter(b => b.click).length;
          fire('pointerdown', 1, 100, 100);
          for (let i = 1; i <= 10; i++) fire('pointermove', 1, 100 + i * 10, 100);
          fire('pointerup', 1, 200, 100);
          const moved = moves.reduce((n, m) => n + m[0], 0);
          sent.length = 0;
          fire('pointerdown', 1, 100, 200); fire('pointerdown', 2, 160, 200);
          for (let i = 1; i <= 6; i++) { fire('pointermove', 1, 100, 200 - i * 10); fire('pointermove', 2, 160, 200 - i * 10); }
          fire('pointerup', 1, 100, 140); fire('pointerup', 2, 160, 140);
          const scrolled = sent.filter(b => b.scroll).reduce((n, b) => n + b.scroll.dy, 0);
          return { clicks, moved, scrolled, clicked: sent.filter(b => b.click).length };
        });
        if (pad.clicks !== 1) fail('a tap on the touchpad sent ' + pad.clicks + ' clicks');
        if (pad.moved <= 150) fail('a 100 px finger drag moved the cursor only ' + pad.moved + ' px');
        if (pad.scrolled < 2 || pad.clicked) fail('two fingers up 60 px scrolled ' + pad.scrolled + ' and clicked ' + pad.clicked);
      }
      if (s.tab !== 'apps') fail(label + ': the remembered tab became ' + s.tab);
      if (JSON.stringify(s.shownPanels) !== JSON.stringify(['tab-control'])) fail(label + ': panels shown ' + JSON.stringify(s.shownPanels));
    } finally {
      await page.close();
    }
  }
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', e => fail('dashboard: ' + e.message));
  try {
    // The Android app's bridge, told while the remote shows.
    await page.addInitScript(() => { window.__app = []; window.GlasshouseApp = { remoteState: v => window.__app.push(v) }; });
    await page.goto(base + '/?tab=metrics');
    await page.waitForFunction(() => !document.getElementById('tab-metrics').hidden);
    if (await page.locator('#remote-full').isVisible()) fail('the remote\'s way back shows on the full dashboard');
    const modalState = () => page.evaluate(() => {
      const m = document.getElementById('remote-modal'), f = document.getElementById('remote-frame');
      let src = '';
      try { src = f ? f.contentWindow.location.href : 'none'; } catch (e) { src = 'unreadable'; }
      return { hidden: m.hidden, shown: m.classList.contains('shown'), src };
    });
    for (const how of ['Escape', 'back']) {
      await page.locator('#hdr-remote').click();
      await page.waitForFunction(() => document.getElementById('remote-modal').classList.contains('shown'));
      await page.waitForFunction(() => /view=remote/.test(document.getElementById('remote-frame').contentWindow.location.href));
      const open = await modalState();
      if (!/\?view=remote&embed=1$/.test(open.src)) fail('the modal\'s frame opens ' + JSON.stringify(open.src));
      await page.waitForFunction(() => {
        const f = document.getElementById('remote-frame'), d = f && f.contentDocument;
        return d && f.classList.contains('loaded') && d.documentElement.classList.contains('remote-embed') && !d.getElementById('tab-control').hidden;
      }, null, { timeout: 8000 }).catch(() => fail('the remote did not load in the modal'));
      if (how === 'Escape') {
        await page.evaluate(() => document.getElementById('hdr-remote').focus());
        await page.keyboard.press('Escape');
      } else {
        // The phone's or the browser's Back: one step through the history.
        await page.evaluate(() => history.back());
      }
      await page.waitForFunction(() => document.getElementById('remote-modal').hidden, null, { timeout: 3000 }).catch(() => {});
      const shut = await modalState();
      if (!shut.hidden || shut.src !== 'none') fail(how + ' left the modal ' + JSON.stringify(shut));
      if (!(await page.evaluate(() => !document.getElementById('tab-metrics').hidden))) fail(how + ' left the Metrics tab');
    }
    const told = await page.evaluate(() => window.__app.join(','));
    if (told !== 'true,false,true,false') fail('the app was told ' + JSON.stringify(told));
    await page.goto(base + '/?open=keyboard');
    await page.waitForFunction(() => !document.getElementById('tab-control').hidden);
    if (!(await page.locator('#kb-text').isVisible()) || await page.locator('.rp-ring').isVisible()) fail('?open=keyboard left the keyboard shut');
    // The Control tab opens on the buttons, whatever the remote on its own was left on.
    await page.evaluate(() => localStorage.setItem('remoteMode', 'keys'));
    await page.goto(base + '/?tab=control');
    await page.waitForFunction(() => !document.getElementById('tab-control').hidden);
    if (!(await page.locator('.rp-ring').isVisible()) || !(await page.locator('#control-source').isVisible())) fail('the Control tab does not open on the remote and the sources');
    if (await page.locator('#rp-input').isVisible()) fail('the Control tab shows Input beside the sources');
  } finally {
    await page.close();
  }
}

/*
 * The Android app's menu button, along the foot of the screen, stays in reach
 * while the remote's modal covers the page. The menu opened from it closes the
 * remote, which would otherwise cover the menu, and keeps the focus.
 */
async function visitRemoteThenMenu(browser, base, problems) {
  const fail = what => problems.push('Remote then menu: ' + what);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 Glasshouse-Android/0.7.0' });
  const page = await context.newPage();
  page.on('pageerror', e => fail(e.message));
  try {
    await page.addInitScript(() => { window.GlasshouseApp = { navState() {}, remoteState() {} }; });
    await page.goto(base + '/?tab=metrics');
    await page.waitForFunction(() => !document.getElementById('tab-metrics').hidden);
    await page.evaluate(() => openRemote());
    await page.waitForFunction(() => document.getElementById('remote-modal').classList.contains('shown'));
    // As the app's button does.
    await page.evaluate(() => openNav());
    await page.waitForFunction(() => document.getElementById('remote-modal').hidden, null, { timeout: 3000 })
      .catch(() => fail('the remote stayed open'));
    const s = await page.evaluate(() => {
      const nav = document.getElementById('sidenav'), r = nav.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { open: nav.classList.contains('open'), onTop: !!top && nav.contains(top),
               focus: nav.contains(document.activeElement), remote: !!(history.state && history.state.remote) };
    });
    if (!s.open) fail('the menu did not open');
    if (!s.onTop) fail('the menu is covered');
    if (!s.focus) fail('the focus left the menu');
    if (s.remote) fail('the remote\'s step was left in the history');
  } finally {
    await context.close();
  }
}

/*
 * Times of day follow the TV's 12-hour clock, not the browser's language
 * (#2598): the timers, bedtime, a picture profile's time and the nightly
 * power-down, sent as 24-hour times whichever is shown.
 */
async function visitTimeBoxes(browser, base, problems) {
  const fail = what => problems.push('Time boxes: ' + what);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  page.on('pageerror', e => fail(e.message));
  let twelve = false;
  const sent = [];
  const timer = { enabled: true, time: '21:30', days: [1] };
  try {
    await page.route('**/api/stats*', async r => {
      const d = await (await r.fetch()).json();
      Object.assign(d, { clockHour12: twelve, powerTimers: { on: timer, off: { enabled: false, time: '00:05', days: [] } }, alwaysReady: true, alwaysReadyOff: { start: '23:00', end: '04:00' } });
      await r.fulfill({ json: d });
    });
    await page.route('**/api/control*', async r => {
      const d = JSON.parse(r.request().postData());
      sent.push(d);
      if (d.action === 'powerTimer' && d.value.time) timer.time = d.value.time;
      await r.fulfill({ json: { ok: true } });
    });
    // The timers have a view of their own in the System tab, which a link can open.
    await page.goto(base + '/?tab=advanced&open=timers');
    const on = page.locator('#time_ontimer'), off = page.locator('#time_offtimer');
    await on.locator('select').first().waitFor();
    const shown = box => box.evaluate(el => [...el.querySelectorAll('select')].map(s => s.selectedOptions[0].textContent).join(' '));
    const is = async (box, want, what) => { const got = await shown(box); if (got !== want) fail(what + ' shows ' + got + ', not ' + want); };
    await is(on, '21 30', 'a 24-hour clock');
    await is(off, '00 05', 'midnight on a 24-hour clock');
    await on.locator('.time-m').selectOption('45');
    await on.locator('.time-h').focus();
    twelve = true;
    await page.waitForFunction(() => document.querySelectorAll('#time_ontimer select').length === 3, null, { timeout: 8000 });
    await is(on, '9 45 PM', 'a 12-hour clock');
    await is(off, '12 05 AM', 'midnight on a 12-hour clock');
    if (!/^11:00 PM . 4:00 AM$/.test(await page.locator('#sel_aroff option:checked').textContent())) fail('the nightly power-down is not on the 12-hour clock');
    await on.locator('.time-half').selectOption('0');
    await on.locator('.time-h').selectOption({ label: '12' });
    for (let i = 0; i < 40 && sent.filter(d => d.action === 'powerTimer').length < 3; i++) await page.waitForTimeout(50);
    const times = sent.filter(d => d.action === 'powerTimer').map(d => d.value.time).join();
    if (times !== '21:45,09:45,00:45') fail('sent ' + times);
    if (await on.locator('.time-h option[value=""]').evaluate(o => !o.disabled)) fail('a timer can be left with no time');
    // One that can be empty, as bedtime can.
    const got = await page.evaluate(() => {
      const box = document.createElement('time-box'), out = [];
      box.setAttribute('optional', '');
      box.setAttribute('value', '');
      document.body.appendChild(box);
      box.addEventListener('change', e => out.push(e.target === box ? box.value : 'a list'));
      const pick = (name, v) => { const s = box.querySelector('.time-' + name); s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); };
      pick('m', '15'); pick('h', '8'); pick('half', '12'); pick('h', '');
      box.disabled = true;
      out.push([...box.querySelectorAll('select')].every(s => s.disabled));
      box.remove();
      return out.join();
    });
    if (got !== '08:15,20:15,,true') fail('one that can be empty gave ' + got);
  } finally {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.close();
  }
}

async function visitProcessOwners(browser, base, problems) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const top = [
    { pid: 4346, name: 'WebAppMgr (renderer)', appName: 'A <b>TV</b> 192.168.1.20', mb: 26, pct: 12 },
    { pid: 3623, name: 'WebAppMgr (browser)', shared: true, mb: 18, pct: 5 }
  ];
  try {
    await page.route('**/api/cpu*', r => r.fulfill({ json: { ok: true, busy: 17, active: 2, top } }));
    await page.route('**/api/processes*', r => r.fulfill({ json: { ok: true, count: 2, totalMb: 44, top } }));
    await page.goto(base + '/?tab=metrics');
    await page.click('#metrics-subnav [data-metrics-view="performance"]');
    for (const list of ['#cpu-list', '#proc-list']) {
      await page.waitForSelector(list + ' .p-name strong');
      const names = await page.locator(list + ' .p-name').allTextContents();
      if (!names[0].includes(top[0].appName) || !names[0].includes('4346') ||
          !names[1].includes('Shared system process') || !names[1].includes('WebAppMgr (browser)'))
        problems.push('Process ownership: incorrect or unescaped labels in ' + list);
    }
    await page.route('**/api/logs?*', r => r.fulfill({ json: { ok: true, entries: [
      { source: 'glasshouse', level: 'info', proc: 'node', msg: 'test 192.168.1.30' }
    ] } }));
    await page.route('**/api/processes*', r => r.fulfill({ json: { ok: false } }));
    const download = page.waitForEvent('download');
    await page.evaluate(() => downloadDiagnostics());
    const text = fs.readFileSync(await (await download).path(), 'utf8');
    if (!text.includes('test <IP>') || !text.includes('A <b>TV</b> <IP>') ||
        !text.includes('12%') || text.includes('192.168.') || text.includes('# RAM'))
      problems.push('Process ownership: incomplete or unredacted diagnostic download');
  } finally {
    await page.close();
  }
}

// Disabled buttons still receive the pointer for titles and to keep clicks off the row beneath.
async function visitDisabledButtons(browser, base, problems) {
  const page = await browser.newPage();
  try {
    await page.goto(base + '/?tab=control');
    await page.addStyleTag({ content: 'button,button::before{transition:none!important}' });
    await page.evaluate(() => {
      const row = document.createElement('div');
      row.id = 'disabled-test';
      row.style.cssText = 'position:fixed;top:100px;left:100px;z-index:99999';
      row.innerHTML = '<button disabled>Save</button><button class="pill pill-toggle good" disabled>On</button>' +
        '<button class="pill iptv-primary" disabled>Add</button><button class="subtab" disabled>Sources</button>' +
        '<button class="chip" disabled>All</button><button>Refresh</button>';
      row.onclick = () => { row.dataset.clicked = 'yes'; };
      // Screensaver keeps native pointer events so its title can explain the refusal.
      const saver = document.createElement('button');
      saver.textContent = 'Screensaver';
      refuseScreensaver(saver, 'TV off');
      row.appendChild(saver);
      document.body.appendChild(row);
    });
    for (const btn of await page.locator('#disabled-test button').all()) {
      const colours = () => btn.evaluate(el => {
        const s = getComputedStyle(el);
        return [s.color, s.borderColor, s.backgroundColor, s.transform].join('|');
      });
      await page.mouse.move(1, 1);
      const before = await colours();
      const disabled = await btn.isDisabled();
      await btn.hover();
      const hover = await colours();
      await page.mouse.down();
      const pressed = await colours();
      await page.mouse.up();
      const refused = await btn.getAttribute('aria-disabled') === 'true';
      if (refused && await btn.getAttribute('title') !== 'TV off') problems.push('Missing screen saver tooltip');
      if (disabled && (before !== hover || before !== pressed ||
          (!refused && await page.locator('#disabled-test').getAttribute('data-clicked')))) {
        problems.push('Disabled button reacted to the pointer: ' + await btn.textContent());
      }
      if (!disabled && before === hover) problems.push('Enabled button lost hover feedback');
    }
  } finally {
    await page.close();
  }
}

function groups(web, tv) {
  if (process.env.CHECK_JOB === 'connectivity') {
    return [{ job: 'connectivity', tabs: [], visits: [visitConnectivity] }];
  }
  return [
    { job: 'tabs', tabs: web.map(t => ({ path: '/?tab=' + t, label: 'web ' + t })), visits: [visitDeclaredSettings, visitProcessOwners, visitGameHistory, visitSettingsBarControls, visitAppearance, visitBlack, visitServerTab, visitTargetSizes, visitDisabledButtons, visitHomeAnimations, visitHuesyncSettings, visitHaUseSwitch, visitHaFirstUse, visitMqttSavedState, visitUnsavedChanges, visitSettingsBarUnused, visitInputsAndRemote, visitUsbEject, visitKeyboardKeys, visitSleepTime, visitBrightnessKeySettings, visitRemoteFolding, visitAdblockCards, visitSaverUpdatesNote, visitConnectivity, visitSaverEntitySlots, visitSaverSettings, visitRemoteView, visitRemoteMotion, visitRemoteThenMenu, visitTimeBoxes] },
    { job: 'tabs', tabs: tv.map(t => ({ path: '/assets/dashboard.html?tab=' + t, label: 'TV ' + t })),
      visits: [visitTvDashboard, visitTvPages, visitTvConfigNote, visitTvLanguage, visitTvAudio, visitTvPictureWrites, visitPictureUnavailable, visitPictureCards, visitLabelGaps, visitTvNonOled, visitTvHuesync, visitTvScreenshots, visitTvAppVpn] },
    { job: 'home', tabs: [], visits: [visitHomeOpensBarSetting, visitHeaderRow, visitHomePicture, visitHomePreview, visitHomePreviewOptions, visitHomePreviewWebos4, visitHomePreviewSize, visitHomePreviewSizeDetails, visitInputBarBehindHome, visitBarsTvTile, visitVolumeDial, visitVolumeLevels, visitInputBarPressCloses, visitInputBarDrawnAgain, visitInputBarSwitchOnOk, visitInputBarEject, visitPreviousInput, visitAppSwitcher, visitOverlayClicks, visitSettingsBarFocus, visitSettingsBarSoundOutput, visitSettingsBarBluetooth, visitSettingsBarBluetoothNone, visitSettingsBarHeight, visitSettingsBarPresses, visitOverlayAnimations, visitHaCardAnimations, visitSettingsBarLong, visitSettingsBarLongText, visitSettingsBarPages, visitHomeBarPrewarm, visitHomeBarIconsReady, visitHomeBarTiles, visitHomeBarHaTile, visitHomeBarBesideHome, visitHomeBarScroll, visitHaBar, visitHaCard, visitAskCard, visitTestCard, visitHomeHaRow, visitHomeUpDown, visitHomeFolderKeys, visitHomePointerOff, visitHomeOrder, visitHomeBarOrder, visitHomeAvailability, visitHomeSearch, visitHomeSearchTop, visitHomeWeather, visitHomeTopOrder, visitHomeTopOrderSetting, visitHomeWeatherSetting, visitHomeRemoteBattery, visitHomeRemoteBatterySetting] },
    { job: 'home', tabs: [], visits: [visitHomeArrangement, visitHomeVisibility, visitHomeColours, visitHomeInputsEditor, visitHomeEditor,
      visitHomeRecentsHidden, visitHomeSwitcherSettings, visitHomeSaverWake, visitHomePulseRests, visitHomeFillIcons, visitHomeNewsRests, visitHomeUploads, visitHomeShuffle, visitHomeLauncher, visitHomeReadiness, visitBluetoothPairing, visitAudioOverride, visitAudioPollStill, visitHomeRecents, visitHomeRecentsChannel, visitHomeRecentsOff, visitHomeBackToLast, visitHomeBackLeaves, visitHomeGuide,
      visitHomeFadeAndInputs, visitAppFade, visitHomeReturnOnce, visitHomeLoadedAhead, visitDragOrder] },
    { job: 'home', tabs: [], visits: [visitPlayerWheel, visitHomeRadioRow, visitHomeSquareChannels, visitHomeInternetTv, visitIptvChannels, visitSameChannel, visitChannelGuide, visitIptvFirstRun, visitRadioCountry, visitRadioStations, visitIptvAppSearch, visitIptvOpenLast, visitGuideOpeningTab, visitGuideLeft, visitTvChannels, visitHomeChannelLogos, visitChannelLogoColours, visitTvGuideTile, visitRadioScreenSetting, visitRadioLine, visitRadioStop] },
    /*
     * Scrolling and motion read the row's place frame by frame, and missed
     * frames with the other groups sharing CI's four cores: 3 of 15 runs
     * failed on them after the groups went side by side (#1126). On CI they
     * have a machine to themselves; run with the rest, they wait for them.
     */
    { job: 'motion', tabs: [], visits: [visitHomeScrolling, visitHomeMotion, visitMinimalWheel], alone: true }
  ].filter(g => !process.env.CHECK_JOB || g.job === process.env.CHECK_JOB);
}

async function runGroup(browser, group, problems, after) {
  const server = await startServer();
  if (after) await after;
  const base = 'http://127.0.0.1:' + server.port;
  await visitAll(browser, group.tabs.map(t => ({ url: base + t.path, label: t.label })), problems);
  for (const visitOne of group.visits) await runVisit(visitOne, browser, base, problems);
}

// Each page on a slowed CPU, where CPU_SLOWDOWN asks for one.
function slowCpu(browser, rate) {
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...args) => {
    const page = await newPage(...args);
    try { await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate }); } catch (e) {}
    return page;
  };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    context.on('page', async p => {
      try { await (await context.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate }); } catch (e) {}
    });
    return context;
  };
}

const flaky = [];
// A check run once more where it found a problem: see the top of this file.
/*
 * The longest one check may take. A step with no limit of its own, such as
 * page.evaluate or page.close on a page that stopped answering, once held the
 * home job until it was cancelled 15 minutes in, with nothing in the log to say
 * where. Each check's time is printed as it ends, so a stall shows by name.
 */
const VISIT_LIMIT_MS = 60000;

function withinLimit(promise, name) {
  let timer;
  const limit = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('did not finish within ' + VISIT_LIMIT_MS / 1000 + ' s')), VISIT_LIMIT_MS);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// A reply still on its way through a page's route when the page closes is dropped:
// it would throw outside the check, and end the whole run.
function closesQuietly(page) {
  const close = page.close.bind(page);
  page.close = async options => {
    await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    return close(options);
  };
  return page;
}

async function runVisit(visitOne, browser, base, problems) {
  let first = null;
  for (;;) {
    const found = [];
    const startedAt = Date.now();
    try { await withinLimit(visitOne(browser, base, found), visitOne.name); }
    catch (e) { found.push(visitOne.name + ': ' + String(e.message).split('\n')[0]); }
    console.log('  ' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' s  ' + visitOne.name + (found.length ? ' (problem)' : ''));
    if (!found.length) {
      if (first) flaky.push(visitOne.name + ' passed on a second try; the first found: ' + first.join('; '));
      return;
    }
    if (first) { problems.push(...found); return; }
    first = found;
  }
}

(async () => {
  const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async options => closesQuietly(await newPage(options));
  if (Number(process.env.CPU_SLOWDOWN) > 1) slowCpu(browser, Number(process.env.CPU_SLOWDOWN));
  const problems = [];
  const web = webTabs(), tv = tvTabs();
  const all = groups(web, tv);
  const together = Promise.all(all.filter(g => !g.alone).map(g => runGroup(browser, g, problems)));
  await Promise.all([together].concat(all.filter(g => g.alone).map(g => runGroup(browser, g, problems, together))));
  await browser.close();
  for (const f of flaky) console.log('flaky: ' + f);
  for (const p of problems) console.log(p);
  const opened = all.reduce((n, g) => n + g.tabs.length, 0);
  const checks = all.reduce((n, g) => n + g.visits.length, 0);
  console.log((process.env.CHECK_JOB ? process.env.CHECK_JOB + ': ' : '') + opened + ' tabs opened and ' + checks +
              ' checks run, ' + problems.length + ' problem' + (problems.length === 1 ? '' : 's'));
  process.exit(problems.length ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(1); });
