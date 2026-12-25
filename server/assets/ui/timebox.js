// Times of day in the TV's own 12- or 24-hour clock (System tab), where the
// browser's own time field follows the language of the browser instead.

let clock12 = false;

// '21:30' as the TV shows it.
function clockTime(at) {
  const h = Number(at.slice(0, 2)), m = at.slice(3);
  if (!clock12) return at;
  return (h % 12 || 12) + ':' + m + ' ' + (h < 12 ? t('common.am', 'AM') : t('common.pm', 'PM'));
}

function setClock12(on) {
  if (clock12 === on) return;
  clock12 = on;
  document.querySelectorAll('time-box').forEach(box => box.draw());
}

/*
 * <time-box>: an hour, a minute and AM or PM as lists in one box. It has the
 * value ('21:30', or ''), disabled and change event of an <input type="time">.
 * With the attribute optional it can be cleared, by choosing no hour.
 */
class TimeBox extends HTMLElement {
  constructor() {
    super();
    // Its own event in place of the lists'.
    this.addEventListener('change', e => { if (e.target !== this) this.chosen(e); }, true);
  }

  connectedCallback() {
    this.setAttribute('role', 'group');
    if (this.hasAttribute('value') && this.at === undefined) this.value = this.getAttribute('value');
  }

  get value() { return this.at || ''; }
  set value(v) {
    v = /^\d\d:\d\d$/.test(v) ? v : '';
    if (v === this.at) return;
    this.at = v;
    this.draw();
  }

  get disabled() { return !!this.off; }
  set disabled(off) {
    this.off = !!off;
    this.classList.toggle('off', this.off);
    this.querySelectorAll('select').forEach(s => { s.disabled = this.off; });
  }

  // The lists are made once for each clock, so choosing in one keeps it open to the keyboard.
  draw() {
    if (this.at === undefined) return;
    if (this.made !== clock12) this.make();
    const [hour, minute, half] = this.querySelectorAll('select');
    const h = this.at ? Number(this.at.slice(0, 2)) : null;
    // A time that must be there has no empty choice once it is.
    hour.options[0].hidden = hour.options[0].disabled = h !== null && !this.hasAttribute('optional');
    hour.value = h === null ? '' : clock12 ? h % 12 : h;
    minute.value = this.at.slice(3);
    if (half) half.value = h === null ? '' : h < 12 ? 0 : 12;
    this.classList.toggle('unset', h === null);
  }

  make() {
    this.made = clock12;
    const list = (name, label, options) => '<select class="time-' + name + '" aria-label="' + esc(label) + '"' + (this.off ? ' disabled' : '') + '>' +
      options.map(o => '<option value="' + o[0] + '">' + esc(o[1]) + '</option>').join('') + '</select>';
    const pad = n => String(n).padStart(2, '0');
    const count = (n, shown) => Array.from({ length: n }, (x, i) => [i, shown(i)]);
    this.innerHTML = list('h', t('common.hour', 'Hour'), [['', '--']].concat(clock12 ? count(12, i => String(i || 12)) : count(24, pad))) +
      '<span aria-hidden="true">:</span>' +
      list('m', t('common.minute', 'Minute'), [['', '--']].concat(count(60, pad).map(o => [o[1], o[1]]))) +
      (clock12 ? list('half', t('common.ampm', 'AM or PM'), [['', '--'], [0, t('common.am', 'AM')], [12, t('common.pm', 'PM')]]) : '');
    // Empty with the hour alone.
    this.querySelectorAll('.time-m option:first-child,.time-half option:first-child').forEach(o => { o.hidden = o.disabled = true; });
  }

  // A minute or a half of the day chosen first waits for its hour.
  chosen(e) {
    e.stopPropagation();
    const [hour, minute, half] = this.querySelectorAll('select');
    if (hour.value === '' && e.target !== hour) return;
    const at = hour.value === '' ? '' :
      String(Number(hour.value) + (half ? Number(half.value) : 0)).padStart(2, '0') + ':' + (minute.value || '00');
    if (at === this.at) return;
    this.value = at;
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
customElements.define('time-box', TimeBox);
