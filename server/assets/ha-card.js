/*
 * The entity card of a Home Assistant tile, opened by holding OK on it: its
 * state, its day from Home Assistant's history, and every
 * choice the entity offers. Shared by Glasshouse Home (home.html) and the
 * Home Assistant bar (habar.html), each giving it its own actions and clock
 * through create(), and its words through the page's global t(): Home's
 * from i18n.js, the bar's from the server. Styled by ha-card.css.
 *
 *   var card = HaCard.create({ el, keys, esc, hm, iconSvg, tint, findTile,
 *     act, isBusy, getJson, tick, onChange, showHints, skin });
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
    var HA_BRI_PRESETS = [10, 25, 50, 75, 100];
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
    // The rows of choices an entity card offers, by what the entity is.
    function buildHaCardRows(h) {
      var rows = [];
      if (h.readOnly || h.error) return rows;
      var d = h.domain;
      var onOff = function () {
        // What the buttons do, where the day's bands name the state.
        return { kind: 'power', label: t('home.ha.card.control', 'Control'), items: ['on', 'off'], names: [t('home.ha.card.turnOn', 'Turn on'), t('home.ha.card.turnOff', 'Turn off')] };
      };
      if (d === 'light') {
        // As a climate device's card: brightness tall on the left with - and
        // + under it; the day, the colour, saturation and white, each with its
        // presets, and on and off to its right.
        if (h.adjustable) {
          var briRow = haSlider('brightness', t('habar.light.brightness', 'Brightness'), 0, 100, 1);
          briRow.vertical = true;
          briRow.steps = true;
          briRow.items = [0, -1, 1];
          rows.push(briRow);
        }
        // Beside each slider its presets, one press each, as a remote suits.
        if (h.adjustable) rows.push({ kind: 'preset_bri', action: 'brightness', label: t('habar.light.brightness', 'Brightness'), items: HA_BRI_PRESETS });
        if (h.hasColor) {
          rows.push(haSlider('hue', t('habar.light.colour', 'Colour'), 0, 359, 2));
          rows.push({ kind: 'preset_col', action: 'color', label: '', items: HA_COLOR_PRESETS });
          rows.push(haSlider('saturation', t('home.ha.card.saturation', 'Saturation'), 0, 100, 1));
          rows.push({ kind: 'preset_sat', action: 'hs', label: '', items: [0, 25, 50, 75, 100] });
        }
        if (h.hasTemp) {
          rows.push(haSlider('color_temp', t('habar.light.white', 'White'),
            typeof h.minKelvin === 'number' && h.minKelvin > 0 ? h.minKelvin : 2000,
            typeof h.maxKelvin === 'number' && h.maxKelvin > 0 ? h.maxKelvin : 6500, 50));
          rows.push({ kind: 'preset_ct', action: 'color_temp', label: '', items: haKelvinChoices(h) });
        }
        rows.push(onOff());
      } else if (d === 'switch' || d === 'input_boolean' || d === 'media_player') {
        rows.push(onOff());
      } else if (d === 'fan') {
        rows.push(onOff());
        if (h.adjustable) rows.push(haSlider('percentage', t('home.ha.card.speed', 'Speed'), 0, 100, 1));
      } else if (d === 'climate') {
        // The target in the entity's own steps and range, or two for a range:
        // its value between - and +, which Left and Right also step.
        var tMin = typeof h.minTemp === 'number' ? h.minTemp : 15, tMax = typeof h.maxTemp === 'number' ? h.maxTemp : 30;
        var tStep = h.step > 0 ? h.step : 0.5;
        var tall = function (kind, label) {
          var row = haSlider(kind, label, tMin, tMax, tStep);
          row.stepper = true;
          row.unit = h.tempUnit || '\u00b0';
          rows.push(row);
        };
        if (h.adjustable && typeof h.targetLow === 'number' && typeof h.targetHigh === 'number') {
          tall('temp_low', t('home.ha.card.heatTo', 'Heat to'));
          tall('temp_high', t('home.ha.card.coolTo', 'Cool to'));
        } else if (h.adjustable && typeof h.targetTemp === 'number') {
          tall('temperature', t('home.ha.card.targetLabel', 'Target'));
        }
        if (h.hvacModes && h.hvacModes.length) {
          rows.push({ kind: 'hvac_mode', label: t('home.ha.card.mode', 'Mode'), items: h.hvacModes, names: h.hvacModeLabels || h.hvacModes });
        } else {
          rows.push(onOff());
        }
        var modeRow = function (kind, label, modes) {
          if (modes && modes.values && modes.values.length) rows.push({ kind: kind, label: label, items: modes.values, names: modes.labels, current: modes.current });
        };
        modeRow('fan_mode', t('home.ha.card.fanMode', 'Fan'), h.fanModes);
        modeRow('swing_mode', t('home.ha.card.swing', 'Vertical swing'), h.swingModes);
        modeRow('swing_horizontal_mode', t('home.ha.card.swingH', 'Horizontal swing'), h.swingHModes);
        if (h.adjustable && typeof h.targetHumidity === 'number') {
          rows.push(haSlider('humidity', t('home.ha.card.humidity', 'Humidity'),
            typeof h.minHumidity === 'number' ? h.minHumidity : 30, typeof h.maxHumidity === 'number' ? h.maxHumidity : 99, 1));
        }
        // Last, as it applies only in some modes: i-See's air direction needs the vanes on auto.
        modeRow('preset_mode', h.presetModes && h.presetModes.airDirection
          ? t('home.ha.card.airDirection', 'Air direction') : t('home.ha.card.preset', 'Preset'), h.presetModes);
        if (h.adjustable && typeof h.targetTemp !== 'number' && typeof h.targetLow !== 'number') {
          rows.push({
            kind: 'step',
            label: '',
            items: [-1, 1], names: ['\u2212', '+']
          });
        }
      } else if (d === 'cover') {
        var acts = ['open'], names = ['▲  ' + t('home.ha.card.open', 'Open')];
        if (h.canStop) { acts.push('stop'); names.push('■  ' + t('home.ha.card.stop', 'Stop')); }
        acts.push('close'); names.push('▼  ' + t('home.ha.card.close', 'Close'));
        // With a position to set, as Home Assistant's card has it: a tall
        // slider, moved with Up and Down, beside the day and the buttons.
        if (h.canPosition) {
          var posRow = haSlider('position', t('home.ha.card.position', 'Position'), 0, 100, 1);
          posRow.vertical = true;
          posRow.steps = true;
          posRow.items = [0, -1, 1];
          rows.push(posRow);
          rows.push({ kind: 'preset_pos', action: 'position', label: t('home.ha.card.position', 'Position'), items: [0, 25, 50, 75, 100] });
        }
        rows.push({ kind: 'cover', label: t('home.ha.card.control', 'Control'), items: acts, names: names });
      } else if (d === 'lock') {
        rows.push({ kind: 'power', label: t('home.ha.card.control', 'Control'), items: ['on', 'off'], names: [t('home.ha.card.lock', 'Lock'), t('home.ha.card.unlock', 'Unlock')] });
      } else if (haIsOneShot(d)) {
        rows.push({ kind: 'toggle', label: t('home.ha.card.control', 'Control'), items: [null], names: [d === 'scene' ? t('home.ha.card.activate', 'Activate') : t('home.ha.card.run', 'Run')] });
      }
      return rows;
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
      if (row.kind === 'power') return h.active ? 0 : 1;
      if (row.kind === 'hvac_mode') return row.items.indexOf(h.state);
      if (row.current !== undefined) return row.items.indexOf(row.current);
      if (row.kind === 'cover') return h.state === 'opening' ? 0 : h.state === 'closing' ? row.items.length - 1 : -1;
      if (!h.active) return -1;
      if (row.kind === 'preset_pos') return typeof h.pct === 'number' ? row.items.indexOf(h.pct) : -1;
      if (row.kind === 'preset_sat') return h.colorMode !== 'color_temp' && h.hs ? haClosestIdx(row.items, h.hs[1]) : -1;
      if (row.kind === 'preset_bri') return typeof h.pct === 'number' ? haClosestIdx(row.items, h.pct) : -1;
      if (row.kind === 'preset_ct') return h.colorMode === 'color_temp' && h.kelvin ? haClosestIdx(row.items, h.kelvin) : -1;
      if (row.kind === 'preset_col') return h.colorMode !== 'color_temp' && h.rgb ? haClosestRgbIdx(h.rgb) : -1;
      return -1;
    }
    // A camera's card is its picture, which OK opens.
    function haHasCard(h) { return !!(h && h.id && h.domain && h.domain !== 'camera'); }
    function haHasHistory(h) { return !!(h && !h.error && !haIsOneShot(h.domain) && h.domain !== 'camera'); }
    // A state in words where the card knows it, for the day's bands.
    function haStateWord(h, st) {
      if (st === 'on') return t('home.ha.card.on', 'On');
      if (st === 'off') return t('home.ha.card.off', 'Off');
      if (st === 'open') return t('home.ha.card.stateOpen', 'Open');
      if (st === 'closed') return t('home.ha.card.stateClosed', 'Closed');
      var i = h.hvacModes ? h.hvacModes.indexOf(st) : -1;
      return i !== -1 && h.hvacModeLabels ? h.hvacModeLabels[i] : '';
    }
    var HA_GRAPH_W = 980, HA_GRAPH_H = 84, HA_GRAPH_TALL = 260, HA_BAND_H = 36;
    // A day of states is one band, which needs less height than a line with its scale.
    var HA_BANDS_H = 60;
    // How far the scale's labels keep from the graph's top and bottom edges.
    var HA_SCALE_INSET = 16;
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
    /*
     * The graph's legend, from the tile, not the history: there as the card
     * opens, so that the card keeps its width when the history comes.
     */
    function haLegend(h) {
      var unit = haUnit(h), out = '';
      var num = function (val) { return haIsTemp(h) ? haTemp(val, unit) : String(Math.round(val * 10) / 10) + unit; };
      var nowVal = h.domain === 'climate' ? (typeof h.currentTemp === 'number' ? h.currentTemp : null)
        : (h.domain === 'sensor' && isFinite(parseFloat(h.state)) ? parseFloat(h.state) : null);
      if (nowVal !== null) out += '<span class="hc-key"><i class="hc-solid"></i>' + esc(t('home.ha.card.now', 'Now')) + ' ' + esc(num(nowVal)) + '</span>';
      if (h.domain !== 'climate') return out;
      var key = function (cls, label, val) {
        if (typeof val === 'number') out += '<span class="hc-key ' + cls + '"><i class="hc-dash"></i>' + esc(label + ' ' + num(val)) + '</span>';
      };
      key('tgt', t('home.ha.card.targetLabel', 'Target'), h.targetTemp);
      key('tgt', t('home.ha.card.heatTo', 'Heat to'), h.targetLow);
      key('tgt hi', t('home.ha.card.coolTo', 'Cool to'), h.targetHigh);
      return out;
    }
    function haGraphHtml(h) {
      var hist = haCard.hist;
      if (!haHasHistory(h)) return '';
      var body, legend = haLegend(h);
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
        var labels = '', scale = '';
        var i;
        if (hist.numeric) {
          var lo = Infinity, hi = -Infinity;
          // The values now, from the tile, which the last average lags behind.
          var nowVal = h.domain === 'climate' ? (typeof h.currentTemp === 'number' ? h.currentTemp : null)
            : (isFinite(parseFloat(h.state)) ? parseFloat(h.state) : null);
          // A climate entity's settings, dashed: one target, or the range's two ends.
          var targets = [];
          var addTarget = function (pts, val, cls, label) {
            if (h.domain === 'climate' && pts && pts.length && typeof val === 'number') targets.push({ pts: pts, val: val, cls: cls, label: label });
          };
          addTarget(hist.target, h.targetTemp, 'tgt', t('home.ha.card.targetLabel', 'Target'));
          addTarget(hist.targetLow, h.targetLow, 'tgt', t('home.ha.card.heatTo', 'Heat to'));
          addTarget(hist.targetHigh, h.targetHigh, 'tgt hi', t('home.ha.card.coolTo', 'Cool to'));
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
          var flat = hi === lo;
          if (flat) { hi += 1; lo -= 1; }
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
          svg += '<path class="hc-area" d="' + area + '"/>';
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
          svg += '<path class="hc-line" d="' + line + '" vector-effect="non-scaling-stroke"/>';
          var unit = haUnit(h);
          var num = function (val) { return haIsTemp(h) ? haTemp(val, unit) : String(Math.round(val * 10) / 10) + unit; };
          var hiVal = flat ? hi - 1 : hi, loVal = flat ? lo + 1 : lo;
          // The scale, left of the graph, level with the highest and lowest values.
          // Held clear of the graph's top and bottom edges, where a label would touch them.
          var inGraph = function (py) { return Math.max(HA_SCALE_INSET, Math.min(graphH - HA_SCALE_INSET, py)); };
          scale = '<span style="top:' + inGraph(y(hiVal)) + 'px">' + esc(num(hiVal)) + '</span>' +
            '<span style="top:' + inGraph(y(loVal)) + 'px">' + esc(num(loVal)) + '</span>';
          // The value now at the end of each line, the upper one's above it and
          // the lower one's below, so the two never cover each other.
          var nowY = nowVal === null ? null : y(nowVal);
          // A dot where each line ends; their values are in the legend above
          // the graph (haLegend), where no line crosses them.
          if (nowY !== null) {
            labels += '<i class="hc-dot" style="top:' + nowY + 'px"></i>';
          }
          for (ti = 0; ti < targets.length; ti++) {
            labels += '<i class="hc-dot ' + targets[ti].cls + '" style="top:' + y(targets[ti].val) + 'px"></i>';
          }
        } else {
          for (i = 0; i < hist.points.length; i++) {
            var st = hist.points[i][1];
            var sx = x(hist.points[i][0]), ex = i + 1 < hist.points.length ? x(hist.points[i + 1][0]) : HA_GRAPH_W;
            var cls = st === 'unavailable' || st === 'unknown' ? 'hc-gone'
              : (st === 'off' || st === 'closed' || st === 'locked' || st === 'idle' || st === 'standby' || st === 'not_home') ? 'hc-off' : 'hc-on';
            svg += '<rect class="' + cls + '" x="' + sx + '" y="' + (HA_BANDS_H - HA_BAND_H) / 2 + '" width="' + Math.max(1, ex - sx) + '" height="' + HA_BAND_H + '"/>';
            var word = haStateWord(h, st);
            if (word && ex - sx > 110) labels += '<span class="hc-band' + (cls === 'hc-on' ? ' on' : '') + '" style="left:' + (sx / HA_GRAPH_W * 100) + '%;width:' + ((ex - sx) / HA_GRAPH_W * 100) + '%">' + esc(word) + '</span>';
          }
        }
        svg += '</svg>';
        var axis = axisHtml(hist.since, span);
        body = '<div class="hc-body' + (scale ? ' scaled' : '') + '">' + (scale ? '<div class="hc-scale">' + scale + '</div>' : '') +
          // The lines start right of the scale, which sits inside the graph at its left.
          '<div class="hc-plot' + (hist.numeric ? '' : ' bands') + '">' + (scale ? '<div class="hc-lines">' + svg + '</div>' : svg) + labels + '</div></div><div class="hc-axis' + (scale ? ' scaled' : '') + '">' + axis + '</div>';
      }
      return '<div class="hc-graph"><div class="hc-slhead"><span class="hl-lbl">' + haGraphTitleHtml(h) + '</span>' +
        (legend ? '<span class="hc-legend">' + legend + '</span>' : '') + '</div>' + body + '</div>';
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
      var tint = haTileTint(h);
      var value = valueText(h), sub = [];
      if (h.domain === 'climate') {
        // A climate device's state now: the room's temperature and what it is
        // doing. Its target is on the slider and beside the graph.
        // State first, as a cover's "Closed · 0%".
        var now = [];
        if (h.actionText || h.modeText) now.push(h.actionText || h.modeText);
        if (typeof h.currentTemp === 'number') now.push(haTemp(h.currentTemp, h.tempUnit || '\u00b0'));
        if (now.length) value = now.join(' \u00b7 ');
        if (typeof h.currentHumidity === 'number') sub.push(Math.round(h.currentHumidity) + '%');
      } else if (h.subText) {
        sub.push(h.subText);
      }
      // The domain's colours, as its tile has them, on the page's own ground
      // (skin), and the tile's own ground and border while it is on or failed.
      var cls = 'open dom-' + h.domain + (o.skin ? ' ' + o.skin : '') + (haCard.wide ? ' wide' : '') +
        (h.error ? ' err' : h.active ? ' is-on' : '') + (haIsTall(h) ? ' hc-tall' : '');
      if (el.className !== cls) el.className = cls;
      var html = '<div class="hc-head"><div class="hc-ico' + (h.active ? ' on' : '') + '"' + (tint ? ' style="color:' + tint + '"' : '') + '>' + haIconSvg(h.domain, h.deviceClass) + '</div>' +
        '<div class="hc-title"><div class="hl-name"><span>' + esc(h.label || h.id) + '</span></div></div>' +
        '<div class="hc-state"><div class="hc-val">' + haParts(value) + '</div>' + (sub.length ? '<div class="hc-sub">' + haParts(sub.join(' \u00b7 ')) + '</div>' : '') + '</div></div>';
      var graph = haGraphHtml(haShown(h)), split = false;
      if (!(haCard.rows[0] && haCard.rows[0].vertical)) html += graph;
      for (var r = 0; r < haCard.rows.length; r++) {
        var row = haCard.rows[r];
        var activeIdx = haCardActive(h, row);
        // A cover's position or a climate's target: sliders the card's full
        // height, left of the rest.
        if (row.vertical) {
          var vv = haSliderValue(h, row), vpos = (vv - row.slider.min) / ((row.slider.max - row.slider.min) || 1) * 100;
          if (!r || !haCard.rows[r - 1].vertical) html += '<div class="hc-split">';
          // A light's brightness fills in its own colour.
          var fill = row.kind === 'brightness' && haTileTint(h) ? ';background:' + haTileTint(h) : '';
          // - and + under a tall slider, one step each.
          var minus = '<button type="button" class="hl-chip hc-step' + (r === haCard.r && haCard.c === 1 ? ' focus' : '') + '" data-hlr="' + r + '" data-hlc="1" data-hcstep="-1">\u2212</button>';
          var plus = '<button type="button" class="hl-chip hc-step' + (r === haCard.r && haCard.c === 2 ? ' focus' : '') + '" data-hlr="' + r + '" data-hlc="2" data-hcstep="1">+</button>';
          var steps = row.steps ? '<div class="hc-vsteps">' + minus + plus + '</div>' : '';
          var sliderFocus = r === haCard.r && (!row.steps || haCard.c === 0);
          html += '<div class="hc-vcol"><div class="hc-vslider ' + row.kind + (sliderFocus ? ' focus' : '') + '" data-hlr="' + r + '" data-hlc="0">' +
            '<i style="height:' + vpos + '%' + fill + '"></i><span class="hc-vtext"><b>' + esc(haSliderText(row, vv)) + '</b>' + esc(row.label) + '</span></div>' + steps + '</div>';
          if (!haCard.rows[r + 1] || !haCard.rows[r + 1].vertical) { html += '<div class="hc-main">' + graph; split = true; }
          continue;
        }
        if (row.stepper) {
          var stv = haSliderValue(h, row), stAt = ' data-hlr="' + r + '" data-hlc="0"';
          html += '<div class="hl-sec"><div class="hl-lbl">' + esc(row.label) + '</div>' +
            '<div class="hc-stepper' + (r === haCard.r ? ' focus' : '') + '"' + stAt + '>' +
            '<button type="button" class="hl-chip hc-step"' + stAt + ' data-hcstep="-1">\u2212</button>' +
            '<span class="hc-stval">' + esc(haSliderText(row, stv)) + '</span>' +
            '<button type="button" class="hl-chip hc-step"' + stAt + ' data-hcstep="1">+</button></div></div>';
          continue;
        }
        if (row.slider) {
          var sv = haSliderValue(h, row), sl = row.slider;
          var pos = (sv - sl.min) / ((sl.max - sl.min) || 1) * 100;
          var track = haSliderTrack(h, row);
          html += '<div class="hl-sec hc-sl"><div class="hc-slhead"><span class="hl-lbl">' + esc(row.label) + '</span><span class="hc-sval">' + esc(haSliderText(row, sv)) + '</span></div>' +
            '<div class="hc-slider' + (r === haCard.r ? ' focus' : '') + (track ? ' grad' : '') + '" data-hlr="' + r + '" data-hlc="0">' +
            '<div class="hc-track"' + (track ? ' style="' + track + '"' : '') + '>' + (track ? '' : '<i style="width:' + pos + '%"></i>') + '</div>' +
            '<b class="hc-knob" style="left:' + pos + '%"></b></div></div>';
          continue;
        }
        html += '<div class="hl-sec">' + (row.label ? '<div class="hl-lbl">' + esc(row.label) + '</div>' : '') + '<div class="hl-row">';
        for (var c = 0; c < row.items.length; c++) {
          var foc = r === haCard.r && c === haCard.c;
          var state = (c === activeIdx ? ' active' : '') + (foc ? ' focus' : '');
          var at = ' data-hlr="' + r + '" data-hlc="' + c + '"';
          if (row.kind === 'preset_ct') {
            html += '<button type="button" class="hl-kelvin' + state + '" style="background:' + haKelvinColor(row.items[c]) + '"' + at + '>' + row.items[c] + 'K</button>';
          } else if (row.kind === 'preset_col') {
            var rgb = row.items[c];
            html += '<button type="button" class="hl-swatch' + state + '" style="background:rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')"' + at + '></button>';
          } else {
            var name = row.kind === 'preset_bri' || row.kind === 'preset_pos' || row.kind === 'preset_sat' ? row.items[c] + '%' : row.names[c];
            html += '<button type="button" class="hl-chip' + (row.kind === 'step' ? ' hc-step' : '') + state + '"' + at + '>' + esc(name) + '</button>';
          }
        }
        html += '</div></div>';
      }
      if (split) html += '</div></div>';
      // The page's Button hints setting holds here too.
      if (!o.showHints || o.showHints()) {
        var hints = [];
        if (haCard.rows.length) hints.push(t('home.ha.card.hintArrows', 'Arrows to choose'), t('home.ha.card.hintOk', 'OK to apply'));
        // A slider moves with the channel keys too, as it does without a pointer.
        for (var hr = 0; hr < haCard.rows.length; hr++) {
          if (haCard.rows[hr].slider) { hints.push(t('home.row.haHintAdjust', 'CH Up/Down to adjust')); break; }
        }
        if (!haCard.rows.length) hints = hints.concat(haReadingHints(h));
        hints.push(t('habar.hint.close', 'Back to close'));
        html += '<div class="hl-hint"><span>' + esc(hints.join('  \u00b7  ')) + '</span></div>';
      }
      if (html === haCardLastHtml) return;
      el.innerHTML = html;
      haCardLastHtml = html;
      // Fitted once as the card opens, then held: a value changing, 24 to
      // 24.5, must not move its edges. Widened only where a row would take
      // another line.
      if (haCard.fitted && !haMoreLines(haCard.lines, haLinesEach(el))) return;
      // Wider where a row of choices would take more than two lines, as an
      // air conditioner's ten vane positions do, once for each opening.
      el.style.width = '';
      if (!haCard.wide && haRowLines(el) > 2) {
        haCard.wide = true;
        el.className = cls + ' wide';
      }
      haFitWidth(el);
      haCard.fitted = true;
      haCard.lines = haLinesEach(el);
      // Measured again once the fonts are in: before, on the TV, a bold font
      // still on its way left the text narrower, and a row then wrapped.
      // A symbol from the system's fonts (the cover's arrows) can come later still.
      var shownId = haCard.id;
      var refit = function () {
        if (!haCard.open || haCard.id !== shownId) return;
        el.style.width = '';
        haFitWidth(el);
        haCard.lines = haLinesEach(el);
      };
      if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(refit);
      setTimeout(refit, HA_REFIT_MS);
    }
    /*
     * The card as wide as what it holds: its right edge as far from the
     * choice that reaches furthest as its left edge is from the start, and
     * no narrower than its heading, the graph's heading and legend, and its
     * hint, each on one line. Only ever narrower than the width set.
     */
    var HA_CARD_MIN_WIDTH = 720, HA_TALL_MIN_WIDTH = 1140, HA_FIT_SLACK = 4, HA_REFIT_MS = 600;
    function haFitWidth(el) {
      if (!window.getComputedStyle) return;
      var cs = window.getComputedStyle(el);
      var padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
      var bordL = parseFloat(cs.borderLeftWidth) || 0, bordR = parseFloat(cs.borderRightWidth) || 0;
      // Where a node ends from the card's padding edge, as laid out: a choice
      // in focus is scaled up, and that must not widen the card.
      var rightOf = function (node) {
        var x = node.offsetWidth;
        while (node && node !== el) { x += node.offsetLeft; node = node.offsetParent; }
        return node === el ? x : 0;
      };
      var need = 0;
      var reach = function (right) { if (right - padL > need) need = right - padL; };
      var rows = el.querySelectorAll('.hl-row');
      for (var i = 0; i < rows.length; i++) {
        for (var j = 0; j < rows[i].children.length; j++) reach(rightOf(rows[i].children[j]));
      }
      var steps = el.querySelectorAll('.hc-vsteps');
      for (i = 0; i < steps.length; i++) reach(rightOf(steps[i]));
      // Text that must stay on one line: its own width from where it starts.
      var gap = 24;
      var name = el.querySelector('.hl-name span'), state = el.querySelector('.hc-state');
      if (name) reach(rightOf(name) + (state ? gap + state.offsetWidth : 0));
      var head = el.querySelector('.hc-graph .hc-slhead');
      if (head && head.children.length) {
        var legend = head.children[1];
        reach(rightOf(head.children[0]) + (legend ? gap + legend.offsetWidth : 0));
      }
      var hint = el.querySelector('.hl-hint span');
      if (hint) reach(rightOf(hint));
      // A few pixels over: offsetWidth rounds a choice's width, which a row of them can outgrow.
      var fit = Math.max(/\bhc-tall\b/.test(el.className) ? HA_TALL_MIN_WIDTH : HA_CARD_MIN_WIDTH, Math.ceil(need + padL + padR + bordL + bordR) + HA_FIT_SLACK);
      var full = el.offsetWidth;
      if (fit >= full) return;
      // Never at the cost of a row's line: widened back until each row has the lines it had.
      var before = haLinesEach(el);
      el.style.width = fit + 'px';
      while (fit < full && haMoreLines(before, haLinesEach(el))) {
        fit = Math.min(full, fit + 16);
        el.style.width = fit + 'px';
      }
    }
    function haLinesEach(el) {
      var out = [], rows = el.querySelectorAll('.hl-row');
      for (var i = 0; i < rows.length; i++) {
        var tops = [], kids = rows[i].children;
        for (var j = 0; j < kids.length; j++) if (tops.indexOf(kids[j].offsetTop) === -1) tops.push(kids[j].offsetTop);
        out.push(tops.length);
      }
      return out;
    }
    function haMoreLines(before, after) {
      for (var i = 0; i < before.length; i++) if (after[i] > before[i]) return true;
      return false;
    }
    function haRowLines(el) {
      var most = 1, rows = el.querySelectorAll('.hl-row');
      for (var i = 0; i < rows.length; i++) {
        var tops = [], kids = rows[i].children;
        for (var j = 0; j < kids.length; j++) {
          if (tops.indexOf(kids[j].offsetTop) === -1) tops.push(kids[j].offsetTop);
        }
        if (tops.length > most) most = tops.length;
      }
      return most;
    }
    function loadHaHistory(id) {
      clearTimeout(haCard.histTimer);
      if (!haCard.open || haShownId() !== id) return;
      if (!haCard.hist || haCard.hist.id !== id) haCard.hist = { id: id, loading: true };
      haCard.fetching = true;
      renderHaCard();
      var shown = findHaTile(haCard.id);
      var hours = shown ? haRangeHours(haShown(shown)) : HA_RANGES[HA_DAY];
      getJson('/api/ha/bar/history?id=' + encodeURIComponent(id) + '&hours=' + hours, function (r) {
        // Dropped where the graph or its span changed while it was on its way.
        if (!haCard.open || haShownId() !== id || (shown && hours !== haRangeHours(haShown(shown)))) return;
        haCard.fetching = false;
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
      haCard.r = 0;
      haCard.c = haCard.rows.length ? Math.max(0, haCardActive(h, haCard.rows[0])) : 0;
      haCard.hist = null;
      haCard.live = {};
      haCard.wide = false;
      haCard.fitted = false;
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
      haCard.fetching = false;
      haCardLastHtml = '';
      o.el.innerHTML = '';
      o.el.className = '';
      o.el.style.width = '';
      stageClass();
    }
    function haCardKey(k) {
      var row = haCard.rows[haCard.r];
      if (k === KEY.ok && !row) return closeHaCard();
      if (!row) return haReadingKey(k);
      // On a slider, or its - and +, the channel keys move it: a remote
      // without a pointer or a wheel has no other way to set it finely.
      if (row.slider && (k === KEY.chUp || k === KEY.chDown) && KEY.chUp) {
        var chTile = findHaTile(haCard.id);
        if (!chTile) return;
        var chAt = Date.now();
        haCard.held = chAt - haCard.lastMove < 250 ? haCard.held + 1 : 0;
        haCard.lastMove = chAt;
        return haSliderMove(chTile, row, (k === KEY.chUp ? 1 : -1) * (haCard.held > 10 ? 5 : 1));
      }
      // The tall slider on the left: Right leaves it for the buttons, Left
      // from the first button comes back.
      /*
       * A tall slider with - and + under it: three places, and the arrows
       * only move between them, Down from the slider to -, Up from either
       * back to it, Left and Right between - and +. - and + change it with
       * OK, the slider with the wheel or the pointer.
       */
      if (row.vertical && row.steps) {
        var moveTo = -1;
        if (k === KEY.down && haCard.c === 0) moveTo = 1;
        else if (k === KEY.up && haCard.c > 0) moveTo = 0;
        else if (k === KEY.right && haCard.c === 1) moveTo = 2;
        else if (k === KEY.left && haCard.c === 2) moveTo = 1;
        if (moveTo >= 0) { haCard.c = moveTo; navTick(); return renderHaCard(); }
        if (k === KEY.up || k === KEY.down) return;
        if (k === KEY.ok) {
          var stepTile = findHaTile(haCard.id);
          if (stepTile && haCard.c > 0) haSliderMove(stepTile, row, row.items[haCard.c]);
          return;
        }
      }
      var tall = 0;
      while (haCard.rows[tall] && haCard.rows[tall].vertical) tall++;
      /*
       * Across, as the card lies: from - and + at the foot of a tall slider
       * to the bottom row on the right and back, from the slider to the rows
       * above it and back.
       */
      var last = haCard.rows.length - 1, sideTo = -1, sideC = 0;
      var atFoot = row.vertical && row.steps && haCard.c > 0;
      if (row.vertical && k === KEY.right && haCard.rows[haCard.r + 1]) {
        sideTo = atFoot && haCard.r + 1 === tall ? last : haCard.r + 1;
      } else if (row.vertical && k === KEY.left && haCard.r > 0) {
        sideTo = haCard.r - 1;
      } else if (!row.vertical && !row.slider && k === KEY.left && haCard.c === 0 && tall) {
        sideTo = tall - 1;
        if (haCard.r === last && haCard.rows[sideTo].steps) sideC = 2;
      }
      if (sideTo >= 0) {
        haCard.r = sideTo;
        haCard.c = sideC;
        navTick();
        return renderHaCard();
      }
      if (row.vertical && k === KEY.left) return;
      var sliderKeys = row.vertical ? (k === KEY.up || k === KEY.down) : (k === KEY.left || k === KEY.right);
      if (row.slider && sliderKeys) {
        var slTile = findHaTile(haCard.id);
        if (!slTile) return;
        // Held, a key repeats about ten times a second: after a second of it the steps grow.
        var nowMs = Date.now();
        haCard.held = nowMs - haCard.lastMove < 250 ? haCard.held + 1 : 0;
        haCard.lastMove = nowMs;
        return haSliderMove(slTile, row, (k === KEY.left || k === KEY.down ? -1 : 1) * (haCard.held > 10 ? 5 : 1));
      }
      if (k === KEY.left && haCard.c > 0) { haCard.c--; navTick(); renderHaCard(); }
      else if (k === KEY.right && haCard.c < row.items.length - 1) { haCard.c++; navTick(); renderHaCard(); }
      // The tall sliders on the left are reached across, with Left, never up from a row beside them.
      else if (k === KEY.up && haCard.r > 0 && !haCard.rows[haCard.r - 1].vertical) {
        var fracU = row.items.length > 1 ? haCard.c / (row.items.length - 1) : 0;
        haCard.r--;
        haCard.c = Math.round(fracU * (haCard.rows[haCard.r].items.length - 1));
        navTick();
        renderHaCard();
      } else if (k === KEY.down && haCard.r < haCard.rows.length - 1) {
        var fracD = row.items.length > 1 ? haCard.c / (row.items.length - 1) : 0;
        haCard.r++;
        haCard.c = Math.round(fracD * (haCard.rows[haCard.r].items.length - 1));
        navTick();
        renderHaCard();
      } else if (k === KEY.ok) {
        var tile = findHaTile(haCard.id);
        if (!tile || row.slider) return;
        // Choosing the state it is in already would wait for a change that never comes.
        if ((row.kind === 'power' || row.kind === 'hvac_mode' || row.current !== undefined) && haCardActive(tile, row) === haCard.c) return;
        // A saturation preset keeps the colour chosen.
      if (row.kind === 'preset_sat') return actHa(tile, 'hs', [haSliderValue(tile, haCard.rows[haCardRowOf('hue')]), row.items[haCard.c]]);
      actHa(tile, row.action || row.kind, row.items[haCard.c]);
      }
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
        haSliderMove(tile, row, Number(step));
        return true;
      }
      if (row && row.slider && tile) {
        var rect = pick.getBoundingClientRect(), sl = row.slider;
        var frac = Math.max(0, Math.min(1, row.vertical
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
