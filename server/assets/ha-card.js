/*
 * The entity card of a Home Assistant tile, opened by holding OK on it: its
 * state, its day from Home Assistant's history, and every
 * choice the entity offers. Shared by Glasshouse Home (home.html) and the
 * Home Assistant bar (habar.html), each giving it its own actions and clock
 * through create(), and its words through the page's global t(): Home's
 * from i18n.js, the bar's from the server. Styled by ha-card.css.
 *
 *   var card = HaCard.create({ el, keys, esc, hm, iconSvg, tint, findTile,
 *     act, isBusy, getJson, tick, onChange, showHints });
 *
 * Strict ES5: the TV's own browser runs it.
 */
(function () {
  function create(o) {
    var KEY = o.keys;
    var esc = o.esc, hm = o.hm;
    function haIconSvg(domain, deviceClass) { return o.iconSvg(domain, deviceClass); }
    function haTileTint(h) { return o.tint ? o.tint(h) : ''; }
    function findHaTile(id) { return o.findTile(id); }
    function actHa(tile, action, value) { o.act(tile, action, value); }
    function getJson(url, cb) { o.getJson(url, cb); }
    function navTick() { if (o.tick) o.tick(); }
    function stageClass() { if (o.onChange) o.onChange(haCard.open); }
    function haIsOneShot(domain) {
      return domain === 'scene' || domain === 'script' || domain === 'button' || domain === 'input_button';
    }
    function haKelvinColor(k) {
      if (k <= 2300) return '#ff9e44';
      if (k <= 2850) return '#ffbe73';
      if (k <= 3500) return '#ffd8aa';
      if (k <= 4500) return '#fff1dc';
      if (k <= 5500) return '#edf5ff';
      return '#d4e8ff';
    }
    var HA_KELVIN_PRESETS = [2200, 2700, 3200, 4000, 5000, 6500];
    var HA_COLOR_PRESETS = [
      [255, 59, 48], [255, 138, 0], [255, 200, 36], [255, 240, 80], [48, 209, 88],
      [32, 201, 176], [50, 210, 255], [45, 125, 255], [160, 80, 255], [255, 64, 155]
    ];
    // The white presets within the bulb's range, with its ends where they lie apart.
    function haKelvinChoices(h) {
      var minK = typeof h.minKelvin === 'number' && h.minKelvin > 0 ? h.minKelvin : 2000;
      var maxK = typeof h.maxKelvin === 'number' && h.maxKelvin > 0 ? h.maxKelvin : 6500;
      var out = [];
      for (var i = 0; i < HA_KELVIN_PRESETS.length; i++) {
        if (HA_KELVIN_PRESETS[i] >= minK && HA_KELVIN_PRESETS[i] <= maxK) out.push(HA_KELVIN_PRESETS[i]);
      }
      if (!out.length) {
        out.push(minK);
        if (maxK > minK) out.push(maxK);
      } else {
        if (out[0] - minK >= 300) out.unshift(minK);
        if (maxK - out[out.length - 1] >= 300) out.push(maxK);
      }
      return out;
    }
    function haClosestIdx(list, val) {
      var best = -1, bestD = Infinity;
      for (var i = 0; i < list.length; i++) {
        var d = Math.abs(list[i] - val);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }
    function haClosestRgbIdx(rgb) {
      var best = -1, bestD = Infinity;
      for (var i = 0; i < HA_COLOR_PRESETS.length; i++) {
        var c = HA_COLOR_PRESETS[i];
        var d = (c[0] - rgb[0]) * (c[0] - rgb[0]) + (c[1] - rgb[1]) * (c[1] - rgb[1]) + (c[2] - rgb[2]) * (c[2] - rgb[2]);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }
    var haCard = { open: false, id: '', rows: [], r: 0, c: 0, hist: null, histTimer: null, live: {}, sendTimer: null, held: 0, lastMove: 0 };
    // As often as the server reads the day again (lib/habar.js HISTORY_CACHE_MS).
    var HA_HISTORY_REFRESH_MS = 300000;
    var haCardLastHtml = '';
    // The spans of a reading's graph, chosen with Left and Right and kept for
    // the next card opened (lib/habar.js HISTORY_HOURS).
    var HA_RANGES = [6, 24, 72, 168, 720], HA_DAY = 1;
    var haRange = HA_DAY;
    function haRangeWord(i) {
      return [t('home.ha.card.history6h', 'Last 6 hours'), t('home.ha.card.history', 'Last 24 hours'), t('home.ha.card.history3d', 'Last 3 days'),
        t('home.ha.card.history7d', 'Last 7 days'), t('home.ha.card.history30d', 'Last 30 days')][i];
    }
    // A card with choices keeps the arrows for them, and a climate device its day.
    function haHasRanges(h) { return !haCard.rows.length && h.domain !== 'climate'; }
    // Past a day only where Home Assistant keeps the reading's means.
    function haRangeLast(h) { return haShown(h).hasMeans ? HA_RANGES.length - 1 : HA_DAY; }
    // The span chosen, or a day where this reading goes no further.
    function haRangeAt(h) { return haHasRanges(h) ? Math.min(haRange, haRangeLast(h)) : HA_DAY; }
    function haRangeHours(h) { return HA_RANGES[haRangeAt(h)]; }
    // The reading in the graph: the tile's, or the humidity beside its temperature.
    function haShown(h) { return haCard.also && h.also ? h.also : h; }
    function haShownId() {
      var h = findHaTile(haCard.id);
      return h ? haShown(h).id : haCard.id;
    }
    // A reading in numbers has a tall graph, as that is all its card shows.
    function haIsTall(h) { return h.domain === 'sensor' && isFinite(Number(h.state)); }
    function haReloadGraph() {
      haCard.hist = null;
      navTick();
      loadHaHistory(haShownId());
    }
    function haRangeStep(h, step) {
      var at = haRangeAt(h), to = Math.max(0, Math.min(haRangeLast(h), at + step));
      if (to === at || !haHasRanges(h) || !haCard.hist) return;
      haRange = to;
      haReloadGraph();
    }
    // The arrows on a card without choices.
    function haReadingKey(k) {
      var h = findHaTile(haCard.id);
      if (!h) return;
      if (h.also && (k === KEY.up || k === KEY.down)) {
        haCard.also = !haCard.also;
        return haReloadGraph();
      }
      if (k === KEY.left) return haRangeStep(h, -1);
      if (k === KEY.right) return haRangeStep(h, 1);
    }
    function haReadingHints(h) {
      var out = [];
      if (haHasHistory(h) && haHasRanges(h)) out.push(t('home.ha.card.hintRange', 'Left/Right for time range'));
      if (h.also) out.push(haCard.also ? t('home.ha.card.toTemperature', 'Up/Down for temperature') : t('home.ha.card.toHumidity', 'Up/Down for humidity'));
      return out;
    }
    // An arrow beside the time range, which the pointer can click.
    function haRangeArrow(step, sign) { return '<span class="hc-range" data-hcrange="' + step + '">' + sign + '</span>'; }
    // "Humidity · ‹ Last 7 days ›": what the graph shows, and whether it goes shorter or longer.
    function haGraphTitleHtml(h) {
      var tile = findHaTile(haCard.id), what = '';
      // Each in its own <bdi>, or a right-to-left language puts an arrow between the words.
      if (tile && tile.also) what = '<bdi>' + esc(haCard.also ? t('home.ha.card.humidity', 'Humidity') : t('home.ha.card.temperature', 'Temperature')) + '</bdi> \u00b7 ';
      var ranged = haHasRanges(h), at = haRangeAt(h);
      return what + (ranged && at > 0 ? haRangeArrow(-1, '\u2039') + ' ' : '') + '<bdi>' + esc(haRangeWord(at)) + '</bdi>' +
        (ranged && at < haRangeLast(h) ? ' ' + haRangeArrow(1, '\u203a') : '');
    }
    // A time under the graph: the hour within a day, the weekday too within
    // three, the date beyond.
    function haAxisWord(date, spanMs) {
      if (spanMs <= 24 * 3600 * 1000) return hm(date);
      var lang = document.documentElement.lang || undefined;
      // As the page writes these two: Serbian in Latin script, Arabic with 0 to 9.
      if (/^sr\b/.test(lang)) lang = 'sr-Latn';
      if (/^ar\b/.test(lang)) lang = 'ar-u-nu-latn';
      if (spanMs <= 72 * 3600 * 1000) return date.toLocaleDateString(lang, { weekday: 'short' }) + ' ' + hm(date);
      return date.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
    }
    /*
     * The rows of choices an entity card offers, by what the entity is. Each has
     * its place (at): the switch in the heading, a tall slider down the left, or
     * one of the two columns beside it.
     */
    var HA_HEAD = -1, HA_TALL = 0, HA_FIRST = 1, HA_SECOND = 2;
    function buildHaCardRows(h) {
      var rows = [];
      if (h.readOnly || h.error) return rows;
      var d = h.domain;
      var add = function (at, row) { row.at = at; rows.push(row); return row; };
      var onOff = function () { add(HA_HEAD, { kind: 'power', items: [null] }); };
      // Its value above it and - and + below, each to the next ten.
      var tall = function (kind, label) {
        var row = add(HA_TALL, haSlider(kind, label, 0, 100, 1));
        row.items = [0, -1, 1];
      };
      if (d === 'light') {
        onOff();
        var beside = h.hasColor || h.hasTemp;
        if (h.adjustable && beside) tall('brightness', t('habar.light.brightness', 'Brightness'));
        else if (h.adjustable) add(HA_FIRST, haSlider('brightness', t('habar.light.brightness', 'Brightness'), 0, 100, 1));
        if (h.hasColor) {
          add(HA_FIRST, { kind: 'preset_col', action: 'color', label: t('habar.light.colour', 'Colour'), items: HA_COLOR_PRESETS, per: 5 });
          add(HA_FIRST, haSlider('hue', '', 0, 359, 2));
          add(HA_FIRST, haSlider('saturation', t('home.ha.card.saturation', 'Saturation'), 0, 100, 1));
        }
        if (h.hasTemp) {
          var whites = haKelvinChoices(h), at = h.hasColor ? HA_SECOND : HA_FIRST;
          add(at, { kind: 'preset_ct', action: 'color_temp', label: t('habar.light.white', 'White'), items: whites,
            per: whites.length < 5 ? whites.length : whites.length > 6 ? 4 : 3, value: h.colorMode === 'color_temp' ? 'color_temp' : '' });
          add(at, haSlider('color_temp', '',
            typeof h.minKelvin === 'number' && h.minKelvin > 0 ? h.minKelvin : 2000,
            typeof h.maxKelvin === 'number' && h.maxKelvin > 0 ? h.maxKelvin : 6500, 50));
        }
      } else if (d === 'switch' || d === 'input_boolean' || d === 'media_player') {
        onOff();
      } else if (d === 'fan') {
        onOff();
        if (h.adjustable) add(HA_FIRST, haSlider('percentage', t('home.ha.card.speed', 'Speed'), 0, 100, 1));
      } else if (d === 'climate') {
        // The target in the entity's own steps and range, or two for a range:
        // its value between - and +, which Left and Right step.
        var tMin = typeof h.minTemp === 'number' ? h.minTemp : 15, tMax = typeof h.maxTemp === 'number' ? h.maxTemp : 30;
        var tStep = h.step > 0 ? h.step : 0.5;
        var target = function (kind, label) {
          var row = add(HA_FIRST, haSlider(kind, label, tMin, tMax, tStep));
          row.stepper = true;
          row.unit = h.tempUnit || '\u00b0';
        };
        var modes = h.hvacModes && h.hvacModes.length;
        if (!modes) onOff();
        if (h.adjustable && typeof h.targetLow === 'number' && typeof h.targetHigh === 'number') {
          target('temp_low', t('home.ha.card.heatTo', 'Heat to'));
          target('temp_high', t('home.ha.card.coolTo', 'Cool to'));
        } else if (h.adjustable && typeof h.targetTemp === 'number') {
          target('temperature', t('home.ha.card.targetLabel', 'Target'));
        } else if (h.adjustable) {
          add(HA_FIRST, { kind: 'step', label: '', items: [-1, 1], names: ['\u2212', '+'] });
        }
        if (modes) add(HA_FIRST, { kind: 'hvac_mode', label: t('home.ha.card.mode', 'Mode'), items: h.hvacModes, names: h.hvacModeLabels || h.hvacModes });
        var more = [];
        var modeRow = function (kind, label, choice) {
          if (choice && choice.values && choice.values.length) more.push({ kind: kind, label: label, items: choice.values, names: choice.labels, current: choice.current });
        };
        modeRow('fan_mode', t('home.ha.card.fanMode', 'Fan'), h.fanModes);
        modeRow('swing_mode', t('home.ha.card.swing', 'Vertical swing'), h.swingModes);
        modeRow('swing_horizontal_mode', t('home.ha.card.swingH', 'Horizontal swing'), h.swingHModes);
        if (h.adjustable && typeof h.targetHumidity === 'number') {
          more.push(haSlider('humidity', t('home.ha.card.humidity', 'Humidity'),
            typeof h.minHumidity === 'number' ? h.minHumidity : 30, typeof h.maxHumidity === 'number' ? h.maxHumidity : 99, 1));
        }
        // Last, as it applies only in some modes: i-See's air direction needs the vanes on auto.
        modeRow('preset_mode', h.presetModes && h.presetModes.airDirection
          ? t('home.ha.card.airDirection', 'Air direction') : t('home.ha.card.preset', 'Preset'), h.presetModes);
        // One more goes under the rest; with two or more, a second column, with the longer half.
        for (var m = 0; m < more.length; m++) add(more.length < 2 || m < Math.floor((more.length - 1) / 2) ? HA_FIRST : HA_SECOND, more[m]);
      } else if (d === 'cover') {
        var acts = ['open'], names = [t('home.ha.card.open', 'Open')], icons = ['up'];
        if (h.canStop) { acts.push('stop'); names.push(t('home.ha.card.stop', 'Stop')); icons.push('stop'); }
        acts.push('close'); names.push(t('home.ha.card.close', 'Close')); icons.push('down');
        if (h.canPosition) tall('position', t('home.ha.card.position', 'Position'));
        // Beside the position one above the other, else in a line.
        add(HA_FIRST, { kind: 'cover', label: '', items: acts, names: names, icons: icons, per: h.canPosition ? 1 : acts.length });
      } else if (d === 'lock') {
        add(HA_FIRST, { kind: 'power', label: '', items: ['on', 'off'], names: [t('home.ha.card.lock', 'Lock'), t('home.ha.card.unlock', 'Unlock')] });
      } else if (haIsOneShot(d)) {
        add(HA_FIRST, { kind: 'toggle', label: '', items: [null], names: [d === 'scene' ? t('home.ha.card.activate', 'Activate') : t('home.ha.card.run', 'Run')] });
      }
      if (rows.length) haGrids(rows);
      return rows;
    }
    /*
     * Choices too many for one line, as an air conditioner's modes: as many to
     * a line as fit in every line, all as wide where the longest name allows
     * it (row.even). Widths are estimated from ha-card.css (.hl-chip): a letter
     * 13px, the padding and gap 60px.
     */
    function haGrids(rows) {
      var width = rows[rows.length - 1].at === HA_SECOND ? 608 : 792;
      for (var i = 0; i < rows.length; i++) {
        var names = rows[i].names;
        if (!names || rows[i].per) continue;
        var wide = names.map(function (name) { return String(name).length * 13 + 60; });
        var fits = function (per) {
          for (var n = 0; n < wide.length; n += per) {
            if (wide.slice(n, n + per).reduce(function (sum, w) { return sum + w; }, 0) > width) return false;
          }
          return true;
        };
        var lines = 1, per = names.length;
        while (per > 1 && !fits(per)) per = Math.ceil(names.length / ++lines);
        if (lines === 1) continue;
        rows[i].per = per;
        rows[i].lines = true;
        rows[i].even = per < 6 && Math.max.apply(null, wide) <= width / per;
      }
    }
    // Where a card opens: its first choice under the heading, else the switch.
    function haFirstRow() {
      for (var i = 0; i < haCard.rows.length; i++) if (haCard.rows[i].at !== HA_HEAD) return i;
      return 0;
    }
    // A slider: one stop in its row, moved with Left and Right.
    function haSlider(kind, label, min, max, step) {
      return { kind: kind, label: label, items: [null], slider: { min: min, max: max, step: step } };
    }
    // A slider's value: the one being set, until Home Assistant has had time
    // to report it, else the entity's own.
    var HA_SLIDER_HOLD_MS = 3000;
    function haSliderValue(h, row) {
      var live = haCard.live[row.kind];
      if (live && Date.now() - live.at < HA_SLIDER_HOLD_MS) return live.v;
      var sl = row.slider, v;
      if (row.kind === 'brightness' || row.kind === 'percentage') v = h.active && typeof h.pct === 'number' ? h.pct : 0;
      else if (row.kind === 'position') v = typeof h.pct === 'number' ? h.pct : 0;
      else if (row.kind === 'color_temp') v = h.kelvin || Math.round((sl.min + sl.max) / 2);
      else if (row.kind === 'hue') v = h.hs ? h.hs[0] : 0;
      else if (row.kind === 'saturation') v = h.hs ? h.hs[1] : 100;
      else if (row.kind === 'temperature') v = h.targetTemp;
      else if (row.kind === 'temp_low') v = h.targetLow;
      else if (row.kind === 'temp_high') v = h.targetHigh;
      else if (row.kind === 'humidity') v = h.targetHumidity;
      return Math.max(sl.min, Math.min(sl.max, v));
    }
    function haSliderText(row, v) {
      if (row.kind === 'color_temp') return v + 'K';
      if (row.kind === 'hue') return v + '\u00b0';
      if (row.unit) return haTemp(v, row.unit);
      return v + '%';
    }
    // The track behind a slider: its range in colour where it is one.
    function haSliderTrack(h, row) {
      var sl = row.slider, grad = '';
      if (row.kind === 'color_temp') {
        var stops = [];
        for (var k = 0; k <= 4; k++) stops.push(haKelvinColor(sl.min + (sl.max - sl.min) * k / 4));
        grad = stops.join(',');
      } else if (row.kind === 'hue') {
        grad = '#ff0000,#ffff00,#00ff00,#00ffff,#0000ff,#ff00ff,#ff0000';
      } else if (row.kind === 'saturation') {
        grad = '#ffffff,hsl(' + haSliderValue(h, haCard.rows[haCardRowOf('hue')] || row) + ',100%,50%)';
      }
      return grad ? 'background:-webkit-linear-gradient(left,' + grad + ');background:linear-gradient(to right,' + grad + ')' : '';
    }
    function haCardRowOf(kind) {
      for (var i = 0; i < haCard.rows.length; i++) if (haCard.rows[i].kind === kind) return i;
      return -1;
    }
    // Moves a slider by steps, sent once the keys rest, as each send waits
    // for Home Assistant to report the change.
    function haSliderMove(h, row, steps) {
      var sl = row.slider;
      // Rounded, as steps of 0.5 or 0.1 add up to 21.499999.
      var v = Math.round(Math.max(sl.min, Math.min(sl.max, haSliderValue(h, row) + steps * sl.step)) * 100) / 100;
      // A range's ends never cross.
      if (row.kind === 'temp_low') v = Math.min(v, haSliderValue(h, haCard.rows[haCardRowOf('temp_high')]));
      if (row.kind === 'temp_high') v = Math.max(v, haSliderValue(h, haCard.rows[haCardRowOf('temp_low')]));
      if (row.kind === 'hue') v = Math.max(0, Math.min(359, v));
      haCard.live[row.kind] = { v: v, at: Date.now() };
      renderHaCard();
      clearTimeout(haCard.sendTimer);
      haCard.sendTimer = setTimeout(haSliderSend, HA_SLIDER_SEND_MS);
    }
    var HA_SLIDER_SEND_MS = 450;
    var HA_COLOUR = { action: 'hs', kinds: ['hue', 'saturation'] }, HA_RANGE = { action: 'temp_range', kinds: ['temp_low', 'temp_high'] };
    var HA_SLIDER_PAIRS = { hue: HA_COLOUR, saturation: HA_COLOUR, temp_low: HA_RANGE, temp_high: HA_RANGE };
    function haSliderSend() {
      var tile = findHaTile(haCard.id);
      if (!haCard.open || !tile) return;
      if (o.isBusy(tile.id)) { haCard.sendTimer = setTimeout(haSliderSend, 250); return; }
      var unsent = [];
      for (var kind in haCard.live) {
        if (haCard.live.hasOwnProperty(kind) && !haCard.live[kind].sent) unsent.push(kind);
      }
      if (!unsent.length) return;
      // One at a time; hue and saturation go together, as one colour, and a
      // range's two ends as one range.
      var first = unsent[0];
      var pair = HA_SLIDER_PAIRS[first];
      var together = pair ? pair.kinds : [first];
      for (var i = 0; i < together.length; i++) {
        if (haCard.live[together[i]]) { haCard.live[together[i]].sent = true; haCard.live[together[i]].at = Date.now(); }
      }
      if (pair) {
        actHa(tile, pair.action, [haSliderValue(tile, haCard.rows[haCardRowOf(pair.kinds[0])]), haSliderValue(tile, haCard.rows[haCardRowOf(pair.kinds[1])])]);
      } else {
        actHa(tile, first, haCard.live[first].v);
      }
      if (unsent.length > together.length) haCard.sendTimer = setTimeout(haSliderSend, 250);
    }
    // Which choice in a row is the entity's state now, or -1.
    function haCardActive(h, row) {
      if (row.at === HA_HEAD) return -1;
      if (row.kind === 'power') return h.active ? 0 : 1;
      if (row.kind === 'hvac_mode') return row.items.indexOf(h.state);
      if (row.current !== undefined) return row.items.indexOf(row.current);
      if (row.kind === 'cover') return h.state === 'opening' ? 0 : h.state === 'closing' ? row.items.length - 1 : -1;
      if (!h.active) return -1;
      if (row.kind === 'preset_ct') return h.colorMode === 'color_temp' && h.kelvin ? haClosestIdx(row.items, h.kelvin) : -1;
      if (row.kind === 'preset_col') return h.colorMode !== 'color_temp' && h.rgb ? haClosestRgbIdx(h.rgb) : -1;
      return -1;
    }
    // A camera's card is its picture, which OK opens.
    function haHasCard(h) { return !!(h && h.id && h.domain && h.domain !== 'camera'); }
    function haHasHistory(h) { return !!(h && !h.error && !haIsOneShot(h.domain) && h.domain !== 'camera'); }
    // The colour an entity is drawn in: a light's own, else its domain's, as on its tile.
    function haAccent(h) {
      return haTileTint(h) || { light: '#ffcf70', climate: '#5cc8ff', sensor: '#5cc8ff', cover: '#b4adff' }[h.domain] || '#4ae37b';
    }
    // Whether a state in the day's history counts as off.
    function haOffState(st) {
      return st === 'off' || st === 'closed' || st === 'locked' || st === 'idle' || st === 'standby' || st === 'not_home';
    }
    // "On · 8 h 40 min": how long the graph's day has been on, or a cover open.
    function haOnFor(h, hist) {
      var word = h.domain === 'cover' ? t('home.ha.card.stateOpen', 'Open')
        : { light: 1, 'switch': 1, input_boolean: 1, fan: 1, media_player: 1 }[h.domain] ? t('home.ha.card.on', 'On') : '';
      if (!word) return '';
      var ms = 0;
      for (var i = 0; i < hist.points.length; i++) {
        var st = hist.points[i][1];
        if (st === 'unavailable' || st === 'unknown' || haOffState(st)) continue;
        ms += (i + 1 < hist.points.length ? hist.points[i + 1][0] : hist.until) - hist.points[i][0];
      }
      var mins = Math.round(ms / 60000), hours = Math.floor(mins / 60);
      return word + ' \u00b7 ' + (!hours ? t('home.search.minutes', '{m} min', { m: mins })
        : mins % 60 ? t('home.search.hoursMinutes', '{h} h {m} min', { h: hours, m: mins % 60 }) : t('home.search.hours', '{h} h', { h: hours }));
    }
    // A day of states is one thin band (ha-card.css .hc-plot.bands).
    var HA_GRAPH_W = 980, HA_GRAPH_H = 92, HA_GRAPH_TALL = 260, HA_BANDS_H = 16;
    // The history behind the card: a line for a reading in numbers, bands of
    // state for anything else.
    // A temperature always with its tenth, 24.0 as 24.5, so that it keeps its width.
    function haTemp(val, unit) { return (Math.round(val * 10) / 10).toFixed(1) + unit; }
    function haIsTemp(h) { return h.domain === 'climate' || h.deviceClass === 'temperature'; }
    // A reading's unit, from its tile: a climate device's, or what follows a sensor's state.
    function haUnit(h) {
      if (h.domain === 'climate') return h.tempUnit || '\u00b0';
      return h.state && h.valueText && h.valueText.indexOf(h.state) === 0 ? h.valueText.slice(h.state.length) : '';
    }
    function haGraphHtml(h) {
      var hist = haCard.hist;
      if (!haHasHistory(h)) return '';
      var body, note = '';
      var tile = findHaTile(haCard.id);
      var graphH = tile && haIsTall(tile) ? HA_GRAPH_TALL : HA_GRAPH_H;
      // The times under the graph, there from the start, so that the card
      // keeps its size when the history comes.
      var axisHtml = function (since, span) {
        var out = '';
        for (var a = 0; a <= 4; a++) out += '<span>' + esc(a === 4 ? t('home.ha.card.now', 'Now') : haAxisWord(new Date(since + span * a / 4), span)) + '</span>';
        return out;
      };
      var waiting = !hist || hist.id !== h.id || hist.loading;
      if (waiting || !hist.ok || !hist.points || !hist.points.length) {
        body = '<div class="hc-none">' + (waiting ? '' : esc(t('home.ha.card.noHistory', 'No history'))) + '</div>' +
          '<div class="hc-axis">' + axisHtml(Date.now() - haRangeHours(h) * 3600 * 1000, haRangeHours(h) * 3600 * 1000) + '</div>';
      } else {
        var span = hist.until - hist.since;
        var x = function (ms) { return Math.round((ms - hist.since) / span * HA_GRAPH_W * 10) / 10; };
        var svg = '<svg viewBox="0 0 ' + HA_GRAPH_W + ' ' + (hist.numeric ? graphH : HA_BANDS_H) + '" preserveAspectRatio="none" aria-hidden="true">';
        var labels = '', accent = haAccent(h);
        var i;
        if (hist.numeric) {
          var lo = Infinity, hi = -Infinity;
          // The values now, from the tile, which the last average lags behind.
          var nowVal = h.domain === 'climate' ? (typeof h.currentTemp === 'number' ? h.currentTemp : null)
            : (isFinite(parseFloat(h.state)) ? parseFloat(h.state) : null);
          // A climate entity's settings, dashed: one target, or the range's two ends.
          var targets = [];
          var addTarget = function (pts, val, cls) {
            if (h.domain === 'climate' && pts && pts.length && typeof val === 'number') targets.push({ pts: pts, val: val, cls: cls });
          };
          addTarget(hist.target, h.targetTemp, 'tgt');
          addTarget(hist.targetLow, h.targetLow, 'tgt');
          addTarget(hist.targetHigh, h.targetHigh, 'tgt hi');
          // The reading's own lowest and highest, written over the graph.
          var least = nowVal === null ? Infinity : nowVal, most = nowVal === null ? -Infinity : nowVal;
          for (i = 0; i < hist.points.length; i++) {
            if (hist.points[i][1] === null) continue;
            least = Math.min(least, hist.points[i][1]);
            most = Math.max(most, hist.points[i][1]);
          }
          var all = hist.points.concat([[0, nowVal]]);
          for (i = 0; i < targets.length; i++) all = all.concat(targets[i].pts, [[0, targets[i].val]]);
          // The line ends at the value now, where its dot is.
          var series = nowVal === null ? hist.points : hist.points.concat([[hist.until, nowVal]]);
          for (i = 0; i < all.length; i++) {
            var v = all[i][1];
            if (v === null) continue;
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          // A reading that never moved: one value, drawn mid-way.
          if (hi === lo) { hi += 1; lo -= 1; }
          var pad = (hi - lo) * 0.14;
          var top = hi + pad, bottom = lo - pad;
          var y = function (val) { return Math.round((top - val) / (top - bottom) * graphH * 10) / 10; };
          var line = '', area = '', runStart = -1, lastX = 0;
          var closeRun = function () {
            if (runStart < 0) return;
            area += 'L' + lastX + ' ' + graphH + 'L' + runStart + ' ' + graphH + 'Z';
            runStart = -1;
          };
          for (i = 0; i < series.length; i++) {
            var p = series[i];
            if (p[1] === null) { closeRun(); continue; }
            // Held until the next point, or until now for the last.
            var x0 = x(p[0]), x1 = i + 1 < series.length ? x(series[i + 1][0]) : HA_GRAPH_W, yy = y(p[1]);
            if (runStart < 0) { runStart = x0; line += 'M' + x0 + ' ' + yy; area += 'M' + x0 + ' ' + graphH + 'L' + x0 + ' ' + yy; }
            else { line += 'L' + x0 + ' ' + yy; area += 'L' + x0 + ' ' + yy; }
            line += 'L' + x1 + ' ' + yy; area += 'L' + x1 + ' ' + yy;
            lastX = x1;
          }
          closeRun();
          svg += '<path class="hc-area" fill="' + accent + '" d="' + area + '"/>';
          // Each setting as steps, dashed: held from each change to the next.
          for (var ti = 0; ti < targets.length; ti++) {
            var tp = targets[ti].pts, targetLine = '';
            for (i = 0; i < tp.length; i++) {
              if (tp[i][1] === null) continue;
              var tx0 = x(tp[i][0]), tx1 = i + 1 < tp.length ? x(tp[i + 1][0]) : HA_GRAPH_W, ty = y(tp[i][1]);
              targetLine += (i && tp[i - 1][1] !== null ? 'L' : 'M') + tx0 + ' ' + ty + 'L' + tx1 + ' ' + ty;
            }
            if (targetLine) svg += '<path class="hc-target' + (/hi/.test(targets[ti].cls) ? ' hi' : '') + '" d="' + targetLine + '" vector-effect="non-scaling-stroke"/>';
          }
          svg += '<path class="hc-line" stroke="' + accent + '" d="' + line + '" vector-effect="non-scaling-stroke"/>';
          var unit = haUnit(h);
          var num = function (val) { return haIsTemp(h) ? haTemp(val, unit) : String(Math.round(val * 10) / 10) + unit; };
          if (most >= least) note = num(least) + (most > least ? ' \u2013 ' + num(most) : '');
          // A dot where each line ends, at the value now.
          if (nowVal !== null) labels += '<i class="hc-dot" style="background:' + accent + ';top:' + y(nowVal) + 'px"></i>';
          for (ti = 0; ti < targets.length; ti++) {
            labels += '<i class="hc-dot ' + targets[ti].cls + '" style="top:' + y(targets[ti].val) + 'px"></i>';
          }
        } else {
          for (i = 0; i < hist.points.length; i++) {
            var st = hist.points[i][1];
            var sx = x(hist.points[i][0]), ex = i + 1 < hist.points.length ? x(hist.points[i + 1][0]) : HA_GRAPH_W;
            var cls = st === 'unavailable' || st === 'unknown' ? 'hc-gone' : haOffState(st) ? 'hc-off' : 'hc-on';
            svg += '<rect class="' + cls + '"' + (cls === 'hc-on' ? ' fill="' + accent + '"' : '') + ' x="' + sx + '" y="0" width="' + Math.max(1, ex - sx) + '" height="' + HA_BANDS_H + '"/>';
          }
          note = haOnFor(h, hist);
        }
        svg += '</svg>';
        body = '<div class="hc-plot' + (hist.numeric ? '' : ' bands') + '">' + svg + labels + '</div><div class="hc-axis">' + axisHtml(hist.since, span) + '</div>';
      }
      return '<div class="hc-graph"><div class="hc-slhead"><span class="hl-lbl">' + haGraphTitleHtml(h) + '</span>' +
        '<span class="hc-note">' + esc(note) + '</span></div>' + body + '</div>';
    }
    // "On · 52%" with room either side of the dot, which a plain space leaves tight.
    function haParts(text) {
      return String(text).split(/\s*\u00b7\s*/).map(esc).join('<span class="hc-sep">\u00b7</span>');
    }
    function renderHaCard() {
      var el = o.el;
      if (!haCard.open) { el.innerHTML = ''; return; }
      var h = findHaTile(haCard.id);
      if (!h || !haHasCard(h)) return closeHaCard();
      // The humidity went away while its graph was up: back to the temperature.
      if (haCard.also && !h.also) {
        haCard.also = false;
        return loadHaHistory(h.id);
      }
      haCard.rows = buildHaCardRows(h);
      if (haCard.r >= haCard.rows.length) haCard.r = Math.max(0, haCard.rows.length - 1);
      if (haCard.rows.length && haCard.c >= haCard.rows[haCard.r].items.length) haCard.c = haCard.rows[haCard.r].items.length - 1;
      var value = valueText(h), parts = [];
      if (h.domain === 'climate') {
        // A climate device's state now: what it is doing and the room's temperature.
        if (h.actionText || h.modeText) parts.push(h.actionText || h.modeText);
        if (typeof h.currentTemp === 'number') parts.push(haTemp(h.currentTemp, h.tempUnit || '\u00b0'));
        if (!parts.length) parts.push(value);
        if (typeof h.currentHumidity === 'number') parts.push(Math.round(h.currentHumidity) + '%');
      } else {
        // A reading's value is at the right, large.
        if (!h.readOnly && !haIsOneShot(h.domain)) parts.push(value);
        if (h.subText) parts.push(h.subText);
      }
      var second = haCard.rows.length && haCard.rows[haCard.rows.length - 1].at === HA_SECOND;
      var cls = 'open dom-' + h.domain + (second ? ' wide' : '') + (h.error ? ' err' : '') + (haIsTall(h) ? ' hc-tall' : '');
      if (el.className.replace(' hc-full', '') !== cls) { el.className = cls; haCardLastHtml = ''; }
      var html = '<div class="hc-head"><div class="hc-ico"' + (h.active ? ' style="color:' + haAccent(h) + '"' : '') + '>' + haIconSvg(h.domain, h.deviceClass) + '</div>' +
        '<div class="hc-title"><div class="hl-name"><span>' + esc(h.label || h.id) + '</span></div>' +
        (parts.length ? '<div class="hc-sub">' + haParts(parts.join(' \u00b7 ')) + '</div>' : '') + '</div>';
      if (haCard.rows[0] && haCard.rows[0].at === HA_HEAD) {
        html += '<button type="button" class="hc-switch' + (h.active ? ' on' : '') + (haCard.r === 0 ? ' focus' : '') + '" data-hlr="0" data-hlc="0"><i></i></button>';
      } else if (h.readOnly) html += '<div class="hc-val">' + haParts(value) + '</div>';
      html += '</div>';
      var cols = '', column = HA_HEAD;
      for (var r = 0; r < haCard.rows.length; r++) {
        if (haCard.rows[r].at === HA_HEAD) continue;
        if (haCard.rows[r].at !== column) {
          cols += (column === HA_HEAD ? '' : '</div>') + '<div class="' + (haCard.rows[r].at === HA_TALL ? 'hc-vcol' : 'hc-col') + '">';
          column = haCard.rows[r].at;
        }
        cols += haRowHtml(h, r);
      }
      if (cols) html += '<div class="hc-cols">' + cols + '</div></div>';
      html += haGraphHtml(haShown(h));
      // The page's Button hints setting holds here too, for the keys the card does not show itself.
      if (!o.showHints || o.showHints()) {
        var hints = haCard.rows.length ? [] : haReadingHints(h);
        // A slider moves with the channel keys too, as it does without a pointer.
        for (var hr = 0; hr < haCard.rows.length; hr++) {
          if (haCard.rows[hr].slider) { hints.push(t('home.row.haHintAdjust', 'CH Up/Down to adjust')); break; }
        }
        if (hints.length) html += '<div class="hl-hint"><span>' + esc(hints.join('  \u00b7  ')) + '</span></div>';
      }
      if (html === haCardLastHtml) return;
      el.innerHTML = html;
      haCardLastHtml = html;
      el.className = cls;
      // Every choice stays on the screen: the graph gives way on a climate device with too many.
      if (h.domain === 'climate' && el.offsetHeight > HA_MAX_H) el.className += ' hc-full';
    }
    var HA_MAX_H = 1040;
    var HA_ICONS = { up: '<path d="M6 14l6-6 6 6"/>', stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>', down: '<path d="M6 10l6 6 6-6"/>' };
    // One row of the card: a tall slider, a target between - and +, a slider, or its choices.
    function haRowHtml(h, r) {
      var row = haCard.rows[r], here = r === haCard.r, at = ' data-hlr="' + r + '" data-hlc="';
      var v = row.slider ? haSliderValue(h, row) : 0;
      var pos = row.slider ? (v - row.slider.min) / ((row.slider.max - row.slider.min) || 1) * 100 : 0;
      // - and +. c is its place in the row: a target's two are one stop, moved with Left and Right.
      var step = function (dir, c) {
        return '<button type="button" class="hl-chip hc-step' + (c && here && haCard.c === c ? ' focus' : '') + '"' + at + c + '" data-hcstep="' + dir + '">' + (dir < 0 ? '\u2212' : '+') + '</button>';
      };
      if (row.at === HA_TALL) {
        return '<div class="hc-vtext"><b>' + esc(haSliderText(row, v)) + '</b>' + esc(row.label) + '</div>' +
          '<div class="hc-vslider' + (here && haCard.c === 0 ? ' focus' : '') + '"' + at + '0"><i style="height:' + pos + '%;background:' + haAccent(h) + '"></i></div>' +
          '<div class="hc-vsteps">' + step(-1, 1) + step(1, 2) + '</div>';
      }
      if (row.stepper) {
        return '<div class="hl-sec"><div class="hc-stepper' + (here ? ' focus' : '') + '"' + at + '0">' + step(-1, 0) +
          '<span class="hc-stval"><b>' + esc(haSliderText(row, v)) + '</b>' + esc(row.label) + '</span>' + step(1, 0) + '</div></div>';
      }
      var side = row.slider && row.label ? haSliderText(row, v) : '';
      if (row.value) side = haSliderText(haCard.rows[haCardRowOf(row.value)], haSliderValue(h, haCard.rows[haCardRowOf(row.value)]));
      var html = '<div class="hl-sec' + (row.per === 1 ? ' list' : '') + '">' +
        (row.label ? '<div class="hc-slhead"><span class="hl-lbl">' + esc(row.label) + '</span><span class="hc-sval">' + esc(side) + '</span></div>' : '');
      if (row.slider) {
        var track = haSliderTrack(h, row);
        return html + '<div class="hc-slider' + (here ? ' focus' : '') + '"' + at + '0"><div class="hc-track"' + (track ? ' style="' + track + '"' : '') + '>' +
          (track ? '' : '<i style="width:' + pos + '%;background:' + haAccent(h) + '"></i>') + '</div><b class="hc-knob" style="left:' + pos + '%"></b></div></div>';
      }
      var active = haCardActive(h, row), swatch = row.kind === 'preset_col' || row.kind === 'preset_ct';
      html += '<div class="hl-row' + (!swatch && (row.lines ? !row.even : row.items.length < 5) ? ' fill' : '') + '">';
      for (var c = 0; c < row.items.length; c++) {
        if (row.lines && !row.even && c && c % row.per === 0) html += '<i class="hl-br"></i>';
        var state = (c === active ? ' active' : '') + (here && c === haCard.c ? ' focus' : '');
        if (swatch) {
          var white = row.kind === 'preset_ct', col = row.items[c];
          html += '<button type="button" class="hl-swatch per' + row.per + state + '" style="background:' +
            (white ? haKelvinColor(col) : 'rgb(' + col.join(',') + ')') + '"' + at + c + '">' + (white ? col + 'K' : '') + '</button>';
        } else {
          html += '<button type="button" class="hl-chip' + (row.kind === 'step' ? ' hc-step' : '') + (row.even ? ' per' + row.per : '') + state + '"' + at + c + '">' +
            (row.icons ? '<svg viewBox="0 0 24 24" aria-hidden="true">' + HA_ICONS[row.icons[c]] + '</svg>' : '') + esc(row.names[c]) + '</button>';
        }
      }
      return html + '</div></div>';
    }
    function loadHaHistory(id) {
      clearTimeout(haCard.histTimer);
      if (!haCard.open || haShownId() !== id) return;
      if (!haCard.hist || haCard.hist.id !== id) haCard.hist = { id: id, loading: true };
      renderHaCard();
      var shown = findHaTile(haCard.id);
      var hours = shown ? haRangeHours(haShown(shown)) : HA_RANGES[HA_DAY];
      getJson('/api/ha/bar/history?id=' + encodeURIComponent(id) + '&hours=' + hours, function (r) {
        // Dropped where the graph or its span changed while it was on its way.
        if (!haCard.open || haShownId() !== id || (shown && hours !== haRangeHours(haShown(shown)))) return;
        haCard.hist = { id: id, ok: !!(r && r.ok), numeric: !!(r && r.numeric), since: r && r.since, until: r && r.until, points: (r && r.points) || [],
          target: (r && r.target) || [], targetLow: (r && r.targetLow) || [], targetHigh: (r && r.targetHigh) || [] };
        renderHaCard();
        // The line moves on with the day while the card stays open.
        haCard.histTimer = setTimeout(function () { loadHaHistory(id); }, HA_HISTORY_REFRESH_MS);
      });
    }
    function openHaCard(h) {
      if (!haHasCard(h)) return;
      haCard.open = true;
      haCard.id = h.id;
      haCard.also = false;
      haCard.rows = buildHaCardRows(h);
      haCard.r = haFirstRow();
      haCard.c = haCard.rows.length ? Math.max(0, haCardActive(h, haCard.rows[haCard.r])) : 0;
      haCard.under = null;
      haCard.hist = null;
      haCard.live = {};
      renderHaCard();
      stageClass();
      if (haHasHistory(h)) loadHaHistory(h.id);
    }
    function closeHaCard() {
      if (!haCard.open) return;
      clearTimeout(haCard.histTimer);
      // A slider still moving is sent as it was left.
      if (haCard.sendTimer) { clearTimeout(haCard.sendTimer); haSliderSend(); }
      haCard.sendTimer = null;
      haCard.open = false;
      haCard.id = '';
      haCard.rows = [];
      haCard.hist = null;
      haCardLastHtml = '';
      o.el.innerHTML = '';
      o.el.className = '';
      stageClass();
    }
    // To a place on the card, redrawn.
    function haGo(r, c) {
      haCard.r = r;
      haCard.c = c;
      navTick();
      renderHaCard();
    }
    // Places in a line of a row's choices: a grid's, or all of them.
    function haPer(row) { return row.per || row.items.length; }
    // Into a row from above (down) or below, as far along as it was left (0 to 1).
    function haEnter(r, down, along) {
      var row = haCard.rows[r], per = haPer(row);
      if (row.at === HA_TALL || row.slider) return haGo(r, 0);
      var from = down ? 0 : Math.floor((row.items.length - 1) / per) * per;
      haGo(r, from + Math.round(along * (Math.min(per, row.items.length - from) - 1)));
    }
    // Up or down: within a grid, then to the next row of the same column, and
    // from the topmost to the switch, whose Down comes back.
    function haVertical(row, dir) {
      if (row.at === HA_HEAD) {
        if (dir < 0 || haCard.rows.length < 2) return;
        return haCard.under ? haGo(haCard.under[0], haCard.under[1]) : haGo(haFirstRow(), 0);
      }
      var per = haPer(row), c = haCard.c, line = Math.floor(c / per) + dir;
      if (row.at !== HA_TALL && !row.slider && line >= 0 && line * per < row.items.length) {
        return haGo(haCard.r, Math.min(row.items.length - 1, line * per + c % per));
      }
      var next = haCard.rows[haCard.r + dir];
      if (next && next.at === row.at) return haEnter(haCard.r + dir, dir > 0, per > 1 ? c % per / (per - 1) : 0);
      if (dir < 0 && haCard.rows[0].at === HA_HEAD) {
        haCard.under = [haCard.r, c];
        haGo(0, 0);
      }
    }
    // Across to the next column: level with where it was left, on its
    // choices rather than on a slider, which Left and Right would then move.
    function haAcross(row, dir) {
      var to = [], level = 0, foot = row.at === HA_TALL && haCard.c > 0;
      for (var i = 0; i < haCard.rows.length; i++) {
        if (haCard.rows[i].at === row.at + dir) to.push(i);
        if (haCard.rows[i].at === row.at && i < haCard.r) level++;
      }
      if (!to.length) return;
      var line = Math.floor(haCard.c / haPer(row));
      if (haCard.rows[to[0]].at === HA_TALL) return haGo(to[0], level || line ? 2 : 0);
      var choices = to.filter(function (r) { return !haCard.rows[r].slider; });
      if (!choices.length) return haGo(to[0], 0);
      var r = foot ? choices[choices.length - 1] : choices[Math.min(level, choices.length - 1)];
      var next = haCard.rows[r], per = haPer(next), lines = Math.ceil(next.items.length / per);
      var from = (foot ? lines - 1 : row.at === HA_TALL ? 0 : Math.min(line, lines - 1)) * per;
      haGo(r, dir > 0 ? from : Math.min(from + per, next.items.length) - 1);
    }
    // - and + under a tall slider: to the next ten, as a press for each percent is too many.
    function haTenStep(tile, row, dir) {
      var v = haSliderValue(tile, row);
      haSliderMove(tile, row, (dir > 0 ? Math.floor(v / 10) + 1 : Math.ceil(v / 10) - 1) * 10 - v);
    }
    // One step of a slider; held, a key repeats about ten times a second, and after a second of it the steps grow.
    function haKeyStep(tile, row, dir) {
      var at = Date.now();
      haCard.held = at - haCard.lastMove < 250 ? haCard.held + 1 : 0;
      haCard.lastMove = at;
      haSliderMove(tile, row, dir * (haCard.held > 10 ? 5 : 1));
    }
    function haCardKey(k) {
      var row = haCard.rows[haCard.r], tile = findHaTile(haCard.id);
      if (k === KEY.ok && !row) return closeHaCard();
      if (!row) return haReadingKey(k);
      if (!tile) return;
      // On a slider, or its - and +, the channel keys move it: a remote
      // without a pointer or a wheel has no other way to set it finely.
      if (row.slider && KEY.chUp && (k === KEY.chUp || k === KEY.chDown)) return haKeyStep(tile, row, k === KEY.chUp ? 1 : -1);
      if (k === KEY.up || k === KEY.down) {
        // The tall slider, then - and + under it.
        if (row.at === HA_TALL && (k === KEY.down || haCard.c > 0)) {
          if (k === KEY.up || !haCard.c) haGo(haCard.r, k === KEY.up ? 0 : 1);
          return;
        }
        return haVertical(row, k === KEY.up ? -1 : 1);
      }
      if (k === KEY.left || k === KEY.right) {
        var dir = k === KEY.left ? -1 : 1;
        if (row.at === HA_TALL && haCard.c > 0 && haCard.c + dir > 0 && haCard.c + dir < 3) return haGo(haCard.r, haCard.c + dir);
        if (row.at === HA_TALL || row.at === HA_HEAD) return row.at === HA_TALL ? haAcross(row, dir) : undefined;
        if (row.slider) return haKeyStep(tile, row, dir);
        var to = haCard.c + dir, per = haPer(row);
        if (to >= 0 && to < row.items.length && Math.floor(to / per) === Math.floor(haCard.c / per)) return haGo(haCard.r, to);
        return haAcross(row, dir);
      }
      if (k !== KEY.ok) return;
      if (row.at === HA_HEAD) return actHa(tile, 'power', tile.active ? 'off' : 'on');
      if (row.at === HA_TALL && haCard.c > 0) return haTenStep(tile, row, row.items[haCard.c]);
      if (row.slider) return;
      // Choosing the state it is in already would wait for a change that never comes.
      if ((row.kind === 'power' || row.kind === 'hvac_mode' || row.current !== undefined) && haCardActive(tile, row) === haCard.c) return;
      actHa(tile, row.action || row.kind, row.items[haCard.c]);
    }
    // The wheel on an entity card moves the slider under the pointer, and
    // only there: up raises it, a notch a step, for setting it exactly.
    var HA_WHEEL_STEPS = 1;
    function haCardWheel(target, d) {
      var tile = findHaTile(haCard.id);
      if (!tile) return;
      var under = haCardAt(target);
      if (!under) return;
      var r = +under.getAttribute('data-hlr'), row = haCard.rows[r];
      if (!row || !row.slider) return;
      if (r !== haCard.r) { haCard.r = r; haCard.c = 0; }
      haSliderMove(tile, row, (d > 0 ? -1 : 1) * HA_WHEEL_STEPS);
    }
    function haCardAt(target) { return haUnder(target, 'data-hlr'); }
    // The nearest element from target up that has the attribute.
    function haUnder(target, attr) {
      while (target && target !== document.body) {
        if (target.hasAttribute && target.hasAttribute(attr)) return target;
        target = target.parentNode;
      }
      return null;
    }

    // The pointer over a choice focuses it.
    function hover(target) {
      var btn = haCardAt(target);
      if (!btn) return;
      var r = +btn.getAttribute('data-hlr'), c = +btn.getAttribute('data-hlc');
      if (r !== haCard.r || c !== haCard.c) { haCard.r = r; haCard.c = c; navTick(); renderHaCard(); }
    }
    // A click on a choice picks it, on a slider sets it where it was clicked,
    // and on an arrow beside the time range changes that. False where it was
    // not on one, for the page to decide.
    function click(target, clientX, clientY) {
      var arrow = haUnder(target, 'data-hcrange'), reading = findHaTile(haCard.id);
      if (arrow && reading) {
        haRangeStep(reading, Number(arrow.getAttribute('data-hcrange')));
        return true;
      }
      var pick = haCardAt(target);
      if (!pick) return false;
      haCard.r = +pick.getAttribute('data-hlr');
      haCard.c = +pick.getAttribute('data-hlc');
      var row = haCard.rows[haCard.r], tile = findHaTile(haCard.id);
      var step = pick.getAttribute('data-hcstep');
      if (step && row && row.slider && tile) {
        if (row.at === HA_TALL) haTenStep(tile, row, Number(step));
        else haSliderMove(tile, row, Number(step));
        return true;
      }
      if (row && row.slider && tile) {
        var rect = pick.getBoundingClientRect(), sl = row.slider;
        var frac = Math.max(0, Math.min(1, row.at === HA_TALL
          ? (rect.bottom - clientY) / (rect.height || 1)
          : (clientX - rect.left) / (rect.width || 1)));
        var want = Math.round(Math.round((sl.min + frac * (sl.max - sl.min)) / sl.step) * sl.step * 100) / 100;
        haSliderMove(tile, row, (want - haSliderValue(tile, row)) / sl.step);
        return true;
      }
      renderHaCard();
      haCardKey(KEY.ok);
      return true;
    }
    return {
      isOpen: function () { return haCard.open; },
      openFor: openHaCard,
      close: closeHaCard,
      render: function () { if (haCard.open) renderHaCard(); },
      key: haCardKey,
      wheel: haCardWheel,
      hover: hover,
      click: click,
      canOpen: haHasCard,
      hasHistory: haHasHistory
    };
  }
  // A tile's value, with the humidity beside a temperature: the same words on
  // Glasshouse Home's row, the bar and the card.
  function valueText(h) {
    return (h.valueText || '') + (h.also ? ' \u00b7 ' + h.also.valueText : '');
  }
  window.HaCard = { create: create, valueText: valueText };
})();
