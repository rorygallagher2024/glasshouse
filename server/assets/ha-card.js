/*
 * The entity card of a Home Assistant tile, opened by holding OK on it: its
 * state and since when, its day from Home Assistant's history, and every
 * choice the entity offers. Shared by Glasshouse Home (home.html) and the
 * Home Assistant bar (habar.html), each giving it its own actions and clock
 * through create(), and its words through the page's global t(): Home's
 * from i18n.js, the bar's from the server. Styled by ha-card.css.
 *
 *   var card = HaCard.create({ el, keys, esc, hm, dateText, iconSvg, tint,
 *     findTile, act, isBusy, getJson, tick, onChange });
 *
 * Strict ES5: the TV's own browser runs it.
 */
(function () {
  function create(o) {
    var KEY = o.keys;
    var esc = o.esc, hm = o.hm;
    function dateText(d) { return o.dateText ? o.dateText(d) : d.toLocaleDateString(); }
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
    var haCard = { open: false, id: '', rows: [], r: 0, c: 0, hist: null, histTimer: null, live: {}, sendTimer: null, held: 0, lastMove: 0 };
    var HA_HISTORY_REFRESH_MS = 60000;
    var haCardLastHtml = '';
    // The rows of choices an entity card offers, by what the entity is.
    function buildHaCardRows(h) {
      var rows = [];
      if (h.readOnly || h.error) return rows;
      var d = h.domain;
      var onOff = function () {
        // What the buttons do, where the day's bands name the state.
        return { kind: 'power', label: '', items: ['on', 'off'], names: [t('home.ha.card.turnOn', 'Turn on'), t('home.ha.card.turnOff', 'Turn off')] };
      };
      if (d === 'light') {
        // As a climate device's card: brightness and saturation tall on the
        // left; the day, the colour and on and off to their right.
        var tallLight = function (row) { row.vertical = true; rows.push(row); };
        if (h.adjustable) tallLight(haSlider('brightness', t('habar.light.brightness', 'Brightness'), 0, 100, 1));
        if (h.hasColor) tallLight(haSlider('saturation', t('home.ha.card.saturation', 'Saturation'), 0, 100, 1));
        if (h.hasColor) rows.push(haSlider('hue', t('habar.light.colour', 'Colour'), 0, 359, 2));
        if (h.hasTemp) {
          rows.push(haSlider('color_temp', t('habar.light.white', 'White'),
            typeof h.minKelvin === 'number' && h.minKelvin > 0 ? h.minKelvin : 2000,
            typeof h.maxKelvin === 'number' && h.maxKelvin > 0 ? h.maxKelvin : 6500, 50));
        }
        rows.push(onOff());
      } else if (d === 'switch' || d === 'input_boolean' || d === 'media_player') {
        rows.push(onOff());
      } else if (d === 'fan') {
        rows.push(onOff());
        if (h.adjustable) rows.push(haSlider('percentage', t('home.ha.card.speed', 'Speed'), 0, 100, 1));
      } else if (d === 'climate') {
        // The target as Home Assistant's card sets it: a tall slider on the
        // left, in the entity's own steps and range, or two for a range.
        var tMin = typeof h.minTemp === 'number' ? h.minTemp : 15, tMax = typeof h.maxTemp === 'number' ? h.maxTemp : 30;
        var tStep = h.step > 0 ? h.step : 0.5;
        var tall = function (kind, label) {
          var row = haSlider(kind, label, tMin, tMax, tStep);
          row.vertical = true;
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
          rows.push(posRow);
        }
        rows.push({ kind: 'cover', label: '', items: acts, names: names });
      } else if (d === 'lock') {
        rows.push({ kind: 'power', label: '', items: ['on', 'off'], names: [t('home.ha.card.lock', 'Lock'), t('home.ha.card.unlock', 'Unlock')] });
      } else if (haIsOneShot(d)) {
        rows.push({ kind: 'toggle', label: '', items: [null], names: [d === 'scene' ? t('home.ha.card.activate', 'Activate') : t('home.ha.card.run', 'Run')] });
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
      if (row.unit) return v + row.unit;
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
      return -1;
    }
    // A camera's card is its picture, which OK opens.
    function haHasCard(h) { return !!(h && h.id && h.domain && h.domain !== 'camera'); }
    function haHasHistory(h) { return !!(h && !h.error && !haIsOneShot(h.domain) && h.domain !== 'camera'); }
    function haSinceText(iso) {
      var d = iso ? new Date(iso) : null;
      if (!d || !isFinite(d.getTime())) return '';
      var today = new Date();
      var when = d.toDateString() === today.toDateString() ? hm(d) : dateText(d) + ' ' + hm(d);
      return t('home.ha.card.since', 'Since {time}', { time: when });
    }
    // A state in words where the card knows it, for the day's bands.
    function haStateWord(h, st) {
      if (st === 'on') return t('home.ha.card.on', 'On');
      if (st === 'off') return t('home.ha.card.off', 'Off');
      if (st === 'open') return t('home.ha.card.stateOpen', 'Open');
      if (st === 'closed') return t('home.ha.card.stateClosed', 'Closed');
      var i = h.hvacModes ? h.hvacModes.indexOf(st) : -1;
      return i !== -1 && h.hvacModeLabels ? h.hvacModeLabels[i] : '';
    }
    var HA_GRAPH_W = 980, HA_GRAPH_H = 75, HA_BAND_H = 36;
    // The day before the card opened: a line for a reading in numbers, bands of
    // state for anything else.
    function haGraphHtml(h) {
      var hist = haCard.hist;
      if (!haHasHistory(h)) return '';
      var body;
      // The hours under the graph, there from the start, so that the card
      // keeps its size when the history comes.
      var axisHtml = function (since, span) {
        var out = '';
        for (var a = 0; a <= 4; a++) out += '<span>' + esc(a === 4 ? t('home.ha.card.now', 'Now') : hm(new Date(since + span * a / 4))) + '</span>';
        return out;
      };
      var waiting = !hist || hist.id !== h.id || hist.loading;
      if (waiting || !hist.ok || !hist.points || !hist.points.length) {
        body = '<div class="hc-none">' + (waiting ? '' : esc(t('home.ha.card.noHistory', 'No history'))) + '</div>' +
          '<div class="hc-axis">' + axisHtml(Date.now() - 24 * 3600 * 1000, 24 * 3600 * 1000) + '</div>';
      } else {
        var span = hist.until - hist.since;
        var x = function (ms) { return Math.round((ms - hist.since) / span * HA_GRAPH_W * 10) / 10; };
        var svg = '<svg viewBox="0 0 ' + HA_GRAPH_W + ' ' + HA_GRAPH_H + '" preserveAspectRatio="none" aria-hidden="true">';
        var labels = '', legend = '', scale = '';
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
          if (hi === lo) { hi += 1; lo -= 1; }
          var pad = (hi - lo) * 0.14;
          var top = hi + pad, bottom = lo - pad;
          var y = function (val) { return Math.round((top - val) / (top - bottom) * HA_GRAPH_H * 10) / 10; };
          var line = '', area = '', runStart = -1, lastX = 0;
          var closeRun = function () {
            if (runStart < 0) return;
            area += 'L' + lastX + ' ' + HA_GRAPH_H + 'L' + runStart + ' ' + HA_GRAPH_H + 'Z';
            runStart = -1;
          };
          for (i = 0; i < series.length; i++) {
            var p = series[i];
            if (p[1] === null) { closeRun(); continue; }
            // Held until the next point, or until now for the last.
            var x0 = x(p[0]), x1 = i + 1 < series.length ? x(series[i + 1][0]) : HA_GRAPH_W, yy = y(p[1]);
            if (runStart < 0) { runStart = x0; line += 'M' + x0 + ' ' + yy; area += 'M' + x0 + ' ' + HA_GRAPH_H + 'L' + x0 + ' ' + yy; }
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
          var unit = h.domain === 'climate' ? (h.tempUnit || '\u00b0')
            : h.state && h.valueText && h.valueText.indexOf(h.state) === 0 ? h.valueText.slice(h.state.length) : '';
          var num = function (val) { return String(Math.round(val * 10) / 10) + unit; };
          var hiVal = hi === lo + 2 ? hi - 1 : hi, loVal = hi === lo + 2 ? lo + 1 : lo;
          // The scale, left of the graph, level with the highest and lowest values.
          scale = '<span style="top:' + y(hiVal) + 'px">' + esc(num(hiVal)) + '</span>' +
            '<span style="top:' + y(loVal) + 'px">' + esc(num(loVal)) + '</span>';
          // The value now at the end of each line, the upper one's above it and
          // the lower one's below, so the two never cover each other.
          var nowY = nowVal === null ? null : y(nowVal);
          // A dot where each line ends; their values go in the legend above
          // the graph, where no line crosses them.
          if (nowY !== null) {
            labels += '<i class="hc-dot" style="top:' + nowY + 'px"></i>';
            legend += '<span class="hc-key"><i class="hc-dot"></i>' + esc(t('home.ha.card.now', 'Now')) + ' ' + esc(num(nowVal)) + '</span>';
          }
          for (ti = 0; ti < targets.length; ti++) {
            labels += '<i class="hc-dot ' + targets[ti].cls + '" style="top:' + y(targets[ti].val) + 'px"></i>';
            legend += '<span class="hc-key ' + targets[ti].cls + '"><i class="hc-dash"></i>' + esc(targets[ti].label + ' ' + num(targets[ti].val)) + '</span>';
          }
        } else {
          for (i = 0; i < hist.points.length; i++) {
            var st = hist.points[i][1];
            var sx = x(hist.points[i][0]), ex = i + 1 < hist.points.length ? x(hist.points[i + 1][0]) : HA_GRAPH_W;
            var cls = st === 'unavailable' || st === 'unknown' ? 'hc-gone'
              : (st === 'off' || st === 'closed' || st === 'locked' || st === 'idle' || st === 'standby' || st === 'not_home') ? 'hc-off' : 'hc-on';
            svg += '<rect class="' + cls + '" x="' + sx + '" y="' + (HA_GRAPH_H - HA_BAND_H) / 2 + '" width="' + Math.max(1, ex - sx) + '" height="' + HA_BAND_H + '"/>';
            var word = haStateWord(h, st);
            if (word && ex - sx > 110) labels += '<span class="hc-band' + (cls === 'hc-on' ? ' on' : '') + '" style="left:' + (sx / HA_GRAPH_W * 100) + '%;width:' + ((ex - sx) / HA_GRAPH_W * 100) + '%">' + esc(word) + '</span>';
          }
        }
        svg += '</svg>';
        var axis = axisHtml(hist.since, span);
        body = '<div class="hc-body' + (scale ? ' scaled' : '') + '">' + (scale ? '<div class="hc-scale">' + scale + '</div>' : '') +
          '<div class="hc-plot">' + svg + labels + '</div></div><div class="hc-axis' + (scale ? ' scaled' : '') + '">' + axis + '</div>';
      }
      return '<div class="hc-graph"><div class="hc-slhead"><span class="hl-lbl">' + esc(t('home.ha.card.history', 'Last 24 hours')) + '</span>' +
        (legend ? '<span class="hc-legend">' + legend + '</span>' : '') + '</div>' + body + '</div>';
    }
    function renderHaCard() {
      var el = o.el;
      if (!haCard.open) { el.innerHTML = ''; return; }
      var h = findHaTile(haCard.id);
      if (!h || !haHasCard(h)) return closeHaCard();
      haCard.rows = buildHaCardRows(h);
      if (haCard.r >= haCard.rows.length) haCard.r = Math.max(0, haCard.rows.length - 1);
      if (haCard.rows.length && haCard.c >= haCard.rows[haCard.r].items.length) haCard.c = haCard.rows[haCard.r].items.length - 1;
      var tint = haTileTint(h);
      var since = haSinceText(h.changed);
      // What a climate device is doing, and the room's humidity, beside its reading.
      var sub = [];
      if (h.actionText) sub.push(h.actionText);
      if (h.subText) sub.push(h.subText);
      if (typeof h.currentHumidity === 'number') sub.push(Math.round(h.currentHumidity) + '%');
      // The domain's colours, as its tile has them: Home's accent is the owner's to set.
      if (el.className !== 'open dom-' + h.domain) el.className = 'open dom-' + h.domain;
      var html = '<div class="hc-head"><div class="hc-ico' + (h.active ? ' on' : '') + '"' + (tint ? ' style="color:' + tint + '"' : '') + '>' + haIconSvg(h.domain, h.deviceClass) + '</div>' +
        '<div class="hc-title"><div class="hl-name">' + esc(h.label || h.id) + '</div>' + (since ? '<div class="hc-since">' + esc(since) + '</div>' : '') + '</div>' +
        '<div class="hc-state"><div class="hc-val">' + esc(h.valueText || '') + '</div>' + (sub.length ? '<div class="hc-sub">' + esc(sub.join('  \u00b7  ')) + '</div>' : '') + '</div></div>';
      var graph = haGraphHtml(h), split = false;
      if (!(haCard.rows[0] && haCard.rows[0].vertical)) html += graph;
      for (var r = 0; r < haCard.rows.length; r++) {
        var row = haCard.rows[r];
        var activeIdx = haCardActive(h, row);
        // A cover's position or a climate's target: sliders the card's full
        // height, left of the rest.
        if (row.vertical) {
          var vv = haSliderValue(h, row), vpos = (vv - row.slider.min) / ((row.slider.max - row.slider.min) || 1) * 100;
          if (!r || !haCard.rows[r - 1].vertical) html += '<div class="hc-split">';
          // A light's sliders fill in its own colour: its tint, and the hue chosen.
          var fill = row.kind === 'brightness' && haTileTint(h) ? ';background:' + haTileTint(h)
            : row.kind === 'saturation' ? ';background:hsl(' + haSliderValue(h, haCard.rows[haCardRowOf('hue')] || row) + ',100%,50%)' : '';
          html += '<div class="hc-vslider ' + row.kind + (r === haCard.r ? ' focus' : '') + '" data-hlr="' + r + '" data-hlc="0">' +
            '<i style="height:' + vpos + '%' + fill + '"></i><span class="hc-vtext"><b>' + esc(haSliderText(row, vv)) + '</b>' + esc(row.label) + '</span></div>';
          if (!haCard.rows[r + 1] || !haCard.rows[r + 1].vertical) { html += '<div class="hc-main">' + graph; split = true; }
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
          html += '<button type="button" class="hl-chip' + (row.kind === 'step' ? ' hc-step' : '') + state + '"' + at + '>' + esc(row.names[c]) + '</button>';
        }
        html += '</div></div>';
      }
      if (split) html += '</div></div>';
      html += '<div class="hl-hint">' + esc(haCard.rows.length
        ? t('habar.light.hint', 'Arrows to choose  ·  OK to apply  ·  Back to close')
        : t('habar.hint.close', 'Back to close')) + '</div>';
      if (html !== haCardLastHtml) {
        el.innerHTML = html;
        haCardLastHtml = html;
      }
    }
    function loadHaHistory(id) {
      clearTimeout(haCard.histTimer);
      if (!haCard.open || haCard.id !== id) return;
      if (!haCard.hist || haCard.hist.id !== id) haCard.hist = { id: id, loading: true };
      getJson('/api/ha/bar/history?id=' + encodeURIComponent(id), function (r) {
        if (!haCard.open || haCard.id !== id) return;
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
      haCard.rows = buildHaCardRows(h);
      haCard.r = 0;
      haCard.c = haCard.rows.length ? Math.max(0, haCardActive(h, haCard.rows[0])) : 0;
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
    function haCardKey(k) {
      var row = haCard.rows[haCard.r];
      if (k === KEY.ok && !row) return closeHaCard();
      if (!row) return;
      // The tall slider on the left: Right leaves it for the buttons, Left
      // from the first button comes back.
      var tall = 0;
      while (haCard.rows[tall] && haCard.rows[tall].vertical) tall++;
      var sideTo = -1;
      if (row.vertical && k === KEY.right && haCard.rows[haCard.r + 1]) sideTo = haCard.r + 1;
      else if (row.vertical && k === KEY.left && haCard.r > 0) sideTo = haCard.r - 1;
      else if (!row.vertical && !row.slider && k === KEY.left && haCard.c === 0 && tall) sideTo = tall - 1;
      if (sideTo >= 0) {
        haCard.r = sideTo;
        haCard.c = 0;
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
      else if (k === KEY.up && haCard.r > 0) {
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
        actHa(tile, row.kind, row.items[haCard.c]);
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
    function haCardAt(target) {
      while (target && target !== document.body) {
        if (target.hasAttribute && target.hasAttribute('data-hlr')) return target;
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
    // A click on a choice picks it, and on a slider sets it where it was
    // clicked. False where it was not on one, for the page to decide.
    function click(target, clientX, clientY) {
      var pick = haCardAt(target);
      if (!pick) return false;
      haCard.r = +pick.getAttribute('data-hlr');
      haCard.c = +pick.getAttribute('data-hlc');
      var row = haCard.rows[haCard.r], tile = findHaTile(haCard.id);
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
      canOpen: haHasCard
    };
  }
  window.HaCard = { create: create };
})();
