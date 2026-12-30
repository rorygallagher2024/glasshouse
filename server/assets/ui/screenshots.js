let screenshotCanDelete = false, screenshotCode = '';
let screenshotWritable = false, screenshotBusy = false;
// Whether screenshots are switched on, and whether this dashboard may see them.
let screenshotsOn = false, screenshotsHere = true;
let screenshotsDisablePending = false;
let screenshotTimer = null, screenshotListController = null, screenshotImageController = null;
let screenshotVersion = '', screenshotUrls = new Map();
let screenshotDeleteId = '', screenshotDeleteUntil = 0, screenshotDeleteTimer = null;
let screenshotViewerOpener = null;

function screenshotsVisible() {
  return activeTab === 'tools' && typeof toolsSubView !== 'undefined' && toolsSubView === 'screenshots' && !document.hidden;
}

function clearScreenshotGallery() {
  closeScreenshotViewer(false);
  if (screenshotImageController) screenshotImageController.abort();
  screenshotImageController = null;
  screenshotVersion = '';
  q('screenshots-gallery').innerHTML = '';
}

function updateScreenshots() {
  clearTimeout(screenshotTimer);
  if (!screenshotsVisible()) {
    clearScreenshotDelete();
    renderScreenshotsAllowed();
    if (screenshotListController) screenshotListController.abort();
    screenshotListController = null;
    clearScreenshotGallery();
  } else if (!screenshotBusy && q('screenshot-viewer').hidden) loadScreenshots();
}

function screenshotControls() {
  renderScreenshotsAllowed();
  q('screenshots-refresh').disabled = screenshotBusy;
  q('screenshots-readonly').hidden = screenshotWritable;
  const deletes = Array.from(q('screenshots-gallery').querySelectorAll('.screenshot-delete'));
  [q('screenshots-clear')].concat(deletes).forEach(button => {
    const all = button.dataset.id === '*';
    const armed = button.dataset.id === screenshotDeleteId;
    const label = all ? t('tools.screenshots.clearAll', 'Clear all') : t('tools.screenshots.delete', 'Delete');
    button.hidden = !screenshotCanDelete;
    button.disabled = screenshotBusy || (all && !deletes.length);
    button.className = 'pill screenshot-delete ' + (armed ? 'warn' : 'bad') + (screenshotBusy && (!all || deletes.length) ? ' screenshot-pending' : '');
    button.textContent = armed ? t('tools.screenshots.pressAgain', 'Press again') : label;
    button.setAttribute('aria-label', all
      ? (armed ? t('tools.screenshots.confirmClear', 'Press again to delete all screenshots') : label)
      : armed
      ? t('tools.screenshots.confirmDeleteImage', 'Press again to delete {name}', { name: button.dataset.id })
      : t('tools.screenshots.deleteImage', 'Delete {name}', { name: button.dataset.id }));
  });
}

function clearScreenshotDelete() {
  clearTimeout(screenshotDeleteTimer);
  screenshotDeleteId = '';
  screenshotDeleteUntil = 0;
}

function confirmScreenshotDelete(id) {
  if (screenshotDeleteId === id && Date.now() < screenshotDeleteUntil) return true;
  clearScreenshotDelete();
  screenshotDeleteId = id;
  screenshotDeleteUntil = Date.now() + 5000;
  screenshotDeleteTimer = setTimeout(() => { clearScreenshotDelete(); screenshotControls(); }, 5000);
  screenshotControls();
  return false;
}

function openScreenshotViewer(button) {
  const image = button.querySelector('img');
  if (!screenshotsVisible() || !button.isConnected || button.disabled || !image.complete || !image.naturalWidth) return;
  clearScreenshotDelete();
  screenshotControls();
  clearTimeout(screenshotTimer);
  if (screenshotListController) screenshotListController.abort();
  screenshotListController = null;
  screenshotViewerOpener = button;
  const previews = readyScreenshots();
  q('screenshot-nav').hidden = previews.length < 2;
  q('screenshot-position').textContent = (previews.indexOf(button) + 1) + ' / ' + previews.length;
  q('screenshot-viewer-image').src = image.src;
  q('screenshot-viewer-image').alt = image.alt;
  q('screenshot-viewer').hidden = false;
  document.addEventListener('keydown', screenshotViewerKeys);
  q('screenshot-viewer-close').focus();
}

function closeScreenshotViewer(resume = true) {
  if (q('screenshot-viewer').hidden) return;
  q('screenshot-viewer').hidden = true;
  q('screenshot-viewer-image').removeAttribute('src');
  document.removeEventListener('keydown', screenshotViewerKeys);
  if (screenshotViewerOpener && screenshotViewerOpener.isConnected && screenshotsVisible()) screenshotViewerOpener.focus({ preventScroll: true });
  screenshotViewerOpener = null;
  if (resume) updateScreenshots();
}

function readyScreenshots() {
  return Array.from(q('screenshots-gallery').querySelectorAll('img'))
    .filter(image => image.complete && image.naturalWidth && !image.parentElement.disabled)
    .map(image => image.parentElement);
}

function stepScreenshot(direction) {
  const previews = readyScreenshots();
  const index = previews.indexOf(screenshotViewerOpener);
  if (index < 0 || previews.length < 2) return;
  const focused = document.activeElement;
  openScreenshotViewer(previews[(index + direction + previews.length) % previews.length]);
  focused.focus();
}

function screenshotViewerKeys(event) {
  if (event.key === 'Escape') { event.preventDefault(); closeScreenshotViewer(); }
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    stepScreenshot(event.key === 'ArrowLeft' ? -1 : 1);
  } else if (event.key === 'Tab') {
    event.preventDefault();
    const buttons = [q('screenshot-viewer-close')];
    if (!q('screenshot-nav').hidden) buttons.push(q('screenshot-prev'), q('screenshot-next'));
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
  }
}

async function fetchScreenshotImage(id, signal) {
  const response = await fetch('/api/screenshots/image?id=' + encodeURIComponent(id), {
    cache: 'no-store', headers: token ? { Authorization: 'Bearer ' + token } : {}, signal
  });
  if (!response.ok) throw new Error(t('tools.screenshots.imageFailed', 'Could not load screenshot.'));
  const blob = await response.blob();
  if (blob.type !== 'image/png' || !blob.size) throw new Error(t('tools.screenshots.imageFailed', 'Could not load screenshot.'));
  return blob;
}

async function renderScreenshots(images) {
  const focused = q('screenshots-gallery').contains(document.activeElement) ? document.activeElement : null;
  const gallery = q('screenshots-gallery');
  const versions = new Map(images.map(image => [image.id, JSON.stringify([image.size, image.modified])]));
  const previous = JSON.parse(screenshotVersion || '[]');
  const reuseCards = images.length > 0 &&
    JSON.stringify(previous.filter(image => versions.has(image.id))) === JSON.stringify(images);
  if (reuseCards) {
    if (screenshotImageController) screenshotImageController.abort();
    gallery.querySelectorAll('.screenshot-card').forEach(card => {
      if (!versions.has(card.querySelector('img').dataset.id)) card.remove();
    });
  } else clearScreenshotGallery();
  screenshotVersion = JSON.stringify(images);
  screenshotUrls.forEach((cached, id) => {
    if (cached.version !== versions.get(id)) {
      URL.revokeObjectURL(cached.url);
      screenshotUrls.delete(id);
    }
  });
  if (!reuseCards) gallery.innerHTML = images.length ? images.map(image => {
    const date = new Date(image.modified).toLocaleString();
    return `<article class="screenshot-card">
      <button type="button" class="screenshot-preview" data-id="${esc(image.id)}" data-action="view" onclick="openScreenshotViewer(this)" disabled
        aria-label="${esc(t('tools.screenshots.viewImage', 'Enlarge {name}', { name: image.id }))}">
        <img data-id="${esc(image.id)}" alt="${esc(t('tools.screenshots.image', 'Screenshot from {date}', { date }))}" title="${esc(image.id)}">
      </button>
      <div class="screenshot-meta">
        <time datetime="${esc(image.modified)}">${esc(date)}</time>
        <span class="sub screenshot-resolution" dir="ltr"></span>
      </div>
      <button type="button" class="pill" data-id="${esc(image.id)}" data-action="download" onclick="downloadScreenshot(this)">${esc(t('tools.screenshots.download', 'Download'))} (${esc(fmtSize(image.size))})</button>
      <button type="button" class="pill screenshot-delete" data-id="${esc(image.id)}" data-action="delete" onclick="deleteScreenshot(this)" hidden></button>
    </article>`;
  }).join('') : `<p class="sub">${esc(t('tools.screenshots.empty', 'No screenshots yet. Press a physical remote key assigned to screenshots.'))}</p>`;
  screenshotControls();
  let replacement = null;
  if (focused) {
    replacement = Array.from(gallery.querySelectorAll('button')).find(button =>
      button.dataset.id === focused.dataset.id && button.dataset.action === focused.dataset.action);
    if (replacement && document.activeElement !== replacement && !replacement.hidden && !replacement.disabled) replacement.focus({ preventScroll: true });
  }
  const controller = screenshotImageController = new AbortController();
  for (const image of gallery.querySelectorAll('img')) {
    try {
      let cached = screenshotUrls.get(image.dataset.id);
      if (!cached) {
        const blob = await fetchScreenshotImage(image.dataset.id, controller.signal);
        if (screenshotImageController !== controller || !screenshotsVisible()) return;
        cached = { url: URL.createObjectURL(blob), version: versions.get(image.dataset.id) };
        screenshotUrls.set(image.dataset.id, cached);
      }
      if (image.src === cached.url) continue;
      const date = new Date(images.find(item => item.id === image.dataset.id).modified).toLocaleString();
      image.alt = t('tools.screenshots.image', 'Screenshot from {date}', { date });
      image.onload = () => {
        const preview = image.parentElement;
        preview.parentElement.querySelector('.screenshot-resolution').textContent = image.naturalWidth + '×' + image.naturalHeight;
        preview.disabled = false;
        if (preview === replacement && document.activeElement === document.body) preview.focus({ preventScroll: true });
      };
      image.onerror = () => {
        if (screenshotUrls.get(image.dataset.id) !== cached) return;
        screenshotUrls.delete(image.dataset.id);
        URL.revokeObjectURL(cached.url);
      };
      image.src = cached.url;
    } catch (error) {
      if (error.name === 'AbortError' || screenshotImageController !== controller) return;
      image.alt = error.message;
    }
  }
}

function showScreenshotRequest(code, error = '') {
  const status = q('screenshots-approval');
  const button = q('screenshots-request');
  button.hidden = !screenshotsOn || !screenshotWritable || !!code;
  if (code) status.textContent = t('tools.screenshots.match', 'Check that the TV shows {code}, then approve with the remote.', { code });
  else if (error || screenshotCode) status.textContent = error || t('tools.screenshots.denied', 'Access was not granted.');
  status.hidden = !screenshotsOn || !status.textContent;
  screenshotCode = code;
}

async function requestScreenshots() {
  if (screenshotBusy || screenshotCode || !screenshotsVisible()) return;
  screenshotBusy = true;
  clearTimeout(screenshotTimer);
  if (screenshotListController) screenshotListController.abort();
  screenshotListController = null;
  q('screenshots-request').disabled = true;
  screenshotControls();
  try {
    const response = await fetch(api('/api/screenshots'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'request' })
    });
    const result = await response.json();
    if (!response.ok || !result.code) throw new Error(result.error || t('tools.screenshots.denied', 'Access was not granted.'));
    showScreenshotRequest(result.code);
  } catch (error) {
    showScreenshotRequest('', error.message);
  } finally {
    screenshotBusy = false;
    q('screenshots-request').disabled = false;
    screenshotControls();
    updateScreenshots();
  }
}

async function loadScreenshots(clearMessage = false) {
  if (!screenshotsVisible() || screenshotBusy || !q('screenshot-viewer').hidden) return;
  clearTimeout(screenshotTimer);
  if (screenshotListController) screenshotListController.abort();
  const controller = screenshotListController = new AbortController();
  if (clearMessage) q('screenshots-message').textContent = '';
  try {
    const response = await fetch(api('/api/screenshots'), { cache: 'no-store', signal: controller.signal });
    const result = await response.json();
    if (screenshotListController !== controller || !screenshotsVisible()) return;
    if (!response.ok || !result.ok) throw new Error(result.error || t('tools.screenshots.loadFailed', 'Could not load screenshots'));
    screenshotWritable = !!result.writable;
    screenshotCanDelete = screenshotWritable && result.canDelete !== false;
    screenshotsOn = !!result.enabled;
    screenshotsDisablePending = !!result.disablePending;
    screenshotsHere = result.here !== false;
    if (screenshotsHere || !screenshotsOn) {
      screenshotCode = '';
      q('screenshots-approval').textContent = '';
    }
    showScreenshotRequest(result.code || '');
    if (!screenshotsOn || !screenshotsHere) {
      q('screenshots-body').hidden = true;
      // Explain gallery access before someone enables capture.
      q('screenshots-nothere').hidden = screenshotsHere;
      clearScreenshotDelete();
      renderScreenshotsAllowed();
      clearScreenshotGallery();
      return;
    }
    q('screenshots-body').hidden = false;
    q('screenshots-nothere').hidden = true;
    const images = result.screenshots || [];
    const target = screenshotDeleteId;
    const canConfirm = (target === '*' ? images.length > 0 : images.some(image => image.id === target));
    if (target && (!screenshotWritable || !canConfirm)) clearScreenshotDelete();
    screenshotControls();
    const total = images.reduce((sum, image) => sum + image.size, 0);
    q('screenshots-storage').textContent = (fmtSize(total) || t('apps.install.kb', '{n} KB', { n: 0 })) + ' / ' + fmtSize(result.maxBytes);
    if (clearMessage || JSON.stringify(images) !== screenshotVersion) renderScreenshots(images);
  } catch (error) {
    if (screenshotListController === controller && error.name !== 'AbortError') q('screenshots-message').textContent = error.message;
  } finally {
    if (screenshotListController === controller) {
      screenshotListController = null;
      if (screenshotsVisible() && !screenshotBusy) screenshotTimer = setTimeout(loadScreenshots, screenshotCode ? 1000 : 3000);
    }
  }
}

// The switch: On or Off, and whether this dashboard may change it.
function renderScreenshotsAllowed() {
  const btn = q('btn_screenshots');
  btn.textContent = screenshotsDisablePending ? t('tv.apps.install.retry', 'Retry') : screenshotsOn ? t('common.on', 'On') : t('common.off', 'Off');
  btn.className = 'pill ' + (screenshotsOn ? 'good' : 'idle');
  btn.disabled = screenshotBusy || !screenshotWritable;
}

async function toggleScreenshotsAllowed() {
  if (!screenshotWritable || screenshotBusy || !screenshotsVisible()) return;
  const on = !screenshotsOn && !screenshotsDisablePending;
  clearScreenshotDelete();
  screenshotBusy = true;
  if (screenshotListController) screenshotListController.abort();
  screenshotListController = null;
  screenshotControls();
  const message = q('screenshots-switch-message');
  message.textContent = '';
  message.hidden = true;
  try {
    const response = await fetch(api('/api/screenshots'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'enable', on })
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || t('tools.screenshots.switchFailed', 'Could not change the setting'));
    screenshotsOn = !!result.enabled;
    screenshotsDisablePending = false;
  } catch (error) {
    message.textContent = error.message;
    message.hidden = false;
  } finally {
    screenshotBusy = false;
    screenshotControls();
    updateScreenshots();
  }
}

async function changeScreenshot(body, success, failure) {
  if (!screenshotWritable || screenshotBusy) return;
  clearScreenshotDelete();
  screenshotBusy = true;
  clearTimeout(screenshotTimer);
  if (screenshotListController) screenshotListController.abort();
  screenshotListController = null;
  screenshotControls();
  q('screenshots-message').textContent = '';
  try {
    const response = await fetch(api('/api/screenshots'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || failure);
    if (screenshotsVisible()) q('screenshots-message').textContent = success;
  } catch (error) {
    if (screenshotsVisible()) q('screenshots-message').textContent = error.message;
  } finally {
    screenshotBusy = false;
    screenshotControls();
    updateScreenshots();
  }
}

function deleteScreenshot(button) {
  if (!screenshotCanDelete || screenshotBusy || !screenshotsVisible() || !button.isConnected || button.disabled) return;
  const id = button.dataset.id;
  if (!confirmScreenshotDelete(id)) return;
  if (id === '*') return changeScreenshot({ action: 'clear' }, t('tools.screenshots.cleared', 'Screenshots cleared.'),
    t('tools.screenshots.clearFailed', 'Could not clear screenshots'));
  return changeScreenshot({ action: 'delete', id }, t('tools.screenshots.deleted', 'Screenshot deleted.'),
    t('tools.screenshots.deleteFailed', 'Could not delete screenshot'));
}

async function downloadScreenshot(button) {
  button.disabled = true;
  try {
    const blob = await fetchScreenshotImage(button.dataset.id);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = button.dataset.id;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Safari may read the download after the click handler returns.
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  } catch (error) {
    if (screenshotsVisible() && button.isConnected) q('screenshots-message').textContent = error.message;
  } finally { button.disabled = false; }
}

document.addEventListener('visibilitychange', updateScreenshots);
