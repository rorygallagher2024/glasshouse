/*
 * Settings a launcher, an add-on or a screen saver declares (lib/settingfields.js),
 * drawn the same way for all three. Labels come in its own languages, English
 * where it has none for the dashboard's.
 */
function launcherText(map) {
  if (!map) return '';
  const lang = I18N.lang();
  return map[lang] || map[lang.split('-')[0]] || map.en || '';
}

// [{ label, items: [{ f, i }] }], i being its place in the list: those without a heading first.
function settingGroups(fields) {
  const groups = [{ label: '', items: [] }];
  fields.forEach((f, i) => {
    const name = f.group ? f.group.en : '';
    let g = groups.find(x => x.name === name || (!name && !x.name));
    if (!g) groups.push(g = { name, label: launcherText(f.group), items: [] });
    g.items.push({ f, i });
  });
  return groups.filter(g => g.items.length);
}

function settingNumber(f, value) {
  return String(value) + (f.unit || '');
}

// A multiselect's ticks are compared in any order.
function settingChanged(f) {
  const plain = v => JSON.stringify(Array.isArray(v) ? [...v].sort() : v);
  return plain(f.value) !== plain(f.default);
}

// What is ticked in a multiselect, in the order of its options.
function settingTicked(box) {
  return [...box.querySelectorAll('input:checked')].map(el => el.value);
}

// Settings drawn again after a save, a long list to tick staying where it was scrolled.
function drawSettings(box, html) {
  const scrolled = [...box.querySelectorAll('.set-ticks')].map(el => [el.id, el.scrollTop]);
  box.innerHTML = html;
  scrolled.forEach(([id, top]) => { if (q(id)) q(id).scrollTop = top; });
}

// A slider moved with its keys, or a list being ticked, changes many times; one save follows the last.
const settingTimers = {};
function settingSoon(el, save) {
  clearTimeout(settingTimers[el.id]);
  settingTimers[el.id] = setTimeout(() => { delete settingTimers[el.id]; save(); }, 500);
}

/*
 * One setting's control. save(value) is the code that saves it, value being
 * code too; without it the page listens for the changes itself, by data-key.
 */
function settingControl(f, id, save) {
  const on = (event, code) => save ? ` ${event}="${code}"` : '';
  const attrs = `id="${id}" data-key="${esc(f.key)}"`;
  if (f.type === 'toggle') {
    return `<button type="button" class="pill pill-toggle ${f.value ? 'good' : 'idle'}" ${attrs} data-on="${f.value ? '1' : ''}" aria-pressed="${f.value}"${
      on('onclick', save && save(String(!f.value)))}>${esc(f.value ? t('common.on', 'On') : t('common.off', 'Off'))}</button>`;
  }
  if (f.type === 'select') {
    return `<select class="pill-sel" ${attrs}${on('onchange', save && save('this.value'))}>${f.options.map(o =>
      `<option value="${esc(o.value)}"${o.value === f.value ? ' selected' : ''}>${esc(launcherText(o.label))}</option>`).join('')}</select>`;
  }
  if (f.type === 'multiselect') {
    return `<div class="ss-pool-box set-ticks" role="group" aria-labelledby="${id}:label" ${attrs}${
      on('onchange', save && `settingSoon(this, () => ${save('settingTicked(this)')})`)}>${f.options.map((o, i) =>
      `<label class="ss-pool-item"><input type="checkbox" id="${id}:${i}" value="${esc(o.value)}"${
        f.value.includes(o.value) ? ' checked' : ''}><span class="ss-pool-name">${esc(launcherText(o.label))}</span></label>`).join('')}</div>`;
  }
  if (f.type === 'color') {
    return `<input type="color" class="set-color" ${attrs} value="${esc(f.value)}"${on('onchange', save && save('this.value'))}>`;
  }
  if (f.type === 'number') {
    const limits = ['min', 'max', 'step'].filter(k => f[k] !== undefined).map(k => ` ${k}="${f[k]}"`).join('');
    if (f.slider) {
      return `<div class="lgs-range"><input type="range" ${attrs}${limits} value="${f.value}" data-unit="${esc(f.unit || '')}"
        oninput="this.nextElementSibling.textContent = this.value + this.dataset.unit"${
        on('onchange', save && `settingSoon(this, () => ${save('Number(this.value)')})`)}><span class="num">${esc(settingNumber(f, f.value))}</span></div>`;
    }
    return `<input class="pill-sel home-ls-num" type="number" ${attrs}${limits} value="${f.value}"${
      on('onchange', save && save("this.value === '' ? null : Number(this.value)"))}>${f.unit ? ` <span class="set-unit">${esc(f.unit)}</span>` : ''}`;
  }
  const ph = launcherText(f.placeholder);
  return `<input class="home-ls-text" type="text" ${attrs} value="${esc(f.value)}" maxlength="${f.maxLength}" autocomplete="off" spellcheck="false"${
    ph ? ` placeholder="${esc(ph)}"` : ''}${on('onchange', save && save('this.value'))}>`;
}

// A setting's label: a multiselect is a group of boxes, which a label element cannot name.
function settingLabel(f, id, cls) {
  const text = esc(launcherText(f.label));
  return f.type === 'multiselect' ? `<div class="${cls}" id="${id}:label">${text}</div>` : `<label class="${cls}" for="${id}">${text}</label>`;
}

// The settings as rows, under their headings: ids are prefix and the place in the list.
function settingRows(fields, prefix, save) {
  return settingGroups(fields).map(g => (g.label ? `<div class="set-head">${esc(g.label)}</div>` : '') + g.items.map(({ f, i }) => {
    const help = launcherText(f.help);
    const title = settingLabel(f, prefix + i, 'prot-title') +
      (help ? `<div class="prot-desc">${esc(help)}</div>` : '');
    const control = settingControl(f, prefix + i, value => save(i, value));
    return f.type === 'text' || f.type === 'multiselect'
      ? `<div class="prot-row"><div class="prot-main">${title}${control}</div></div>`
      : `<div class="prot-row"><div class="prot-main">${title}</div><div class="prot-status">${control}</div></div>`;
  }).join('')).join('');
}
