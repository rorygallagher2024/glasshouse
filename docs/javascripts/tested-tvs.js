// Tested TVs: a box that finds a TV in the list by its model, opening the years it is under.
(() => {
  const list = document.querySelector('.tv-list');
  if (!list) return;
  const tidy = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // A model without its panel and screen size: OLED55C24LA is a C24LA.
  const series = s => s.replace(/^(OLED|QNED)?\d\d(?=[A-Z])/, '');
  const years = [...list.querySelectorAll('details')].map(box => ({
    box,
    rows: [...box.querySelectorAll('tbody tr')].map(row => ({ row, model: tidy(row.cells[0].textContent) }))
  }));
  const all = years.flatMap(y => y.rows);

  const find = document.createElement('input');
  find.type = 'search';
  find.className = 'tv-find';
  find.placeholder = 'Type your model, such as C2 or OLED55C24LA';
  find.setAttribute('aria-label', 'Find your TV by its model');
  const said = document.createElement('p');
  said.className = 'tv-said';
  said.setAttribute('role', 'status');
  list.prepend(find, said);

  find.addEventListener('input', () => {
    const typed = tidy(find.value).replace(/^LG(?=.)/, '');
    let found = all.filter(r => r.model.includes(typed));
    let near = false;
    // Not that exact one: the same series, as closely as the letters go.
    for (let name = series(typed); !found.length && name.length > 1; name = name.slice(0, -1)) {
      found = all.filter(r => series(r.model).startsWith(name));
      near = found.length > 0;
    }
    years.forEach(y => {
      y.rows.forEach(r => { r.row.hidden = !found.includes(r); });
      const some = y.rows.some(r => !r.row.hidden);
      y.box.hidden = !some;
      y.box.open = !!typed && some;
    });
    said.textContent = !typed ? '' : !found.length ? 'Not in the list yet. It should still work if it is rooted and on webOS 2.2 to 11.'
      : near ? 'That exact model is not in the list yet. These are the closest.'
      : found.length === 1 ? '1 TV' : found.length + ' TVs';
  });
})();
