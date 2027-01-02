/*
 * test/test-habar.js - Home Assistant control bar (lib/habar), service calls
 * (lib/haentity.callService), backup parts, and Quick Access integration.
 */
var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var haEntity = require('../server/lib/haentity');
var haBar = require('../server/lib/habar');
var backupParts = require('../server/lib/backup-parts');
var quickAccess = require('../server/lib/quickaccess');
var waitFor = require('./wait-for').waitFor;

console.log('Running test-habar.js ...');

// The Home Assistant bar loads no translation file: its words come from the
// server in the TV's menu language, English where there is no translation.
(function () {
  var say = require('../server/lib/say');
  say.init(path.join(__dirname, '..', 'server', 'assets', 'i18n'));
  var en = haBar.barText('');
  assert.strictEqual(Object.keys(en).length, 59);
  // The bar shows the entity card Glasshouse Home does: every word the card
  // asks for comes with the bar's, in the English it asks with.
  var cardSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ha-card.js'), 'utf8');
  var asked = /\bt\('([\w.]+)', '((?:[^'\\]|\\.)*)'/g, ask;
  while ((ask = asked.exec(cardSrc))) {
    assert.strictEqual(en[ask[1]], JSON.parse('"' + ask[2] + '"'), 'the bar has the card\'s ' + ask[1]);
  }
  assert.strictEqual(en['habar.hint.watch'], 'OK to watch');
  assert.strictEqual(en['habar.hint.close'], 'Back to close');
  assert.strictEqual(en['habar.light.colour'], 'Colour');
  assert.strictEqual(haBar.barText('en-GB')['habar.empty'], 'No entities on bar yet');
  var ru = haBar.barText('ru-RU');
  assert.ok(ru['habar.hint.close'] && ru['habar.hint.close'] !== 'Back to close', 'Russian: ' + ru['habar.hint.close']);
  var cs = haBar.barText('cs-CZ');
  assert.ok(cs['habar.hint.close'] && cs['habar.hint.close'] !== 'Back to close', 'Czech: ' + cs['habar.hint.close']);
  assert.strictEqual(JSON.stringify(haBar.barText('cs_CZ')), JSON.stringify(cs), 'the TV may write the locale with an underscore');
  // "h" and "min" are the same in Czech.
  Object.keys(en).forEach(function (key) { assert.ok(cs[key] && (cs[key] !== en[key] || /^home\.search\.(hours|minutes|hoursMinutes)$/.test(key)), 'Czech has ' + key); });
  console.log('  \u2713 the bar\'s words come in the TV\'s menu language, English where there is none');
})();

// Light capability formatting: brightness, colour temp (Kelvin + mireds), RGB, and view-only.
(function () {
  var full = haBar.formatTile({ id: 'light.sofa' }, {
    state: 'on',
    attributes: {
      friendly_name: 'Sofa',
      brightness: 191,
      supported_color_modes: ['color_temp', 'rgb'],
      color_mode: 'color_temp',
      color_temp_kelvin: 2700,
      min_color_temp_kelvin: 2200,
      max_color_temp_kelvin: 6500,
      rgb_color: [255, 190, 115]
    }
  }, '');
  assert.strictEqual(full.adjustable, true);
  assert.strictEqual(full.hasTemp, true);
  assert.strictEqual(full.hasColor, true);
  assert.strictEqual(full.minKelvin, 2200);
  assert.strictEqual(full.maxKelvin, 6500);
  assert.strictEqual(full.kelvin, 2700);
  assert.strictEqual(full.colorMode, 'color_temp');
  assert.deepEqual(full.rgb, [255, 190, 115]);

  var mired = haBar.formatTile({ id: 'light.hall' }, {
    state: 'on',
    attributes: {
      supported_color_modes: ['color_temp'],
      color_mode: 'color_temp',
      color_temp: 250,
      min_mireds: 153,
      max_mireds: 500
    }
  }, '');
  assert.strictEqual(mired.hasTemp, true);
  assert.strictEqual(mired.hasColor, false);
  assert.strictEqual(mired.kelvin, 4000);
  assert.strictEqual(mired.minKelvin, 2000);
  assert.strictEqual(mired.maxKelvin, 6536);

  var onOff = haBar.formatTile({ id: 'light.porch' }, {
    state: 'on',
    attributes: { supported_color_modes: ['onoff'] }
  }, '');
  assert.strictEqual(onOff.adjustable, false);
  assert.strictEqual(onOff.hasTemp, false);
  assert.strictEqual(onOff.hasColor, false);

  var viewOnly = haBar.formatTile({ id: 'light.sofa', control: false }, {
    state: 'on',
    attributes: { supported_color_modes: ['color_temp', 'rgb'], brightness: 200 }
  }, '');
  assert.strictEqual(viewOnly.readOnly, true);
  assert.strictEqual(viewOnly.adjustable, false);
  assert.strictEqual(viewOnly.hasTemp, false);
  assert.strictEqual(viewOnly.hasColor, false);
  console.log('  \u2713 light tile capabilities (brightness, colour temp, RGB, view-only)');
})();

var dir = path.join(os.tmpdir(), 'habar-' + process.pid);
fs.mkdirSync(dir);

function cleanup() {
  try {
    fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
    fs.rmdirSync(dir);
  } catch (e) {}
}

var states = {
  'light.desk': {
    state: 'on',
    attributes: { friendly_name: 'Desk Lamp', brightness: 128, supported_color_modes: ['brightness'] }
  },
  'switch.kettle': {
    state: 'off',
    attributes: { friendly_name: 'Kettle' }
  },
  'climate.living': {
    state: 'off',
    attributes: {
      friendly_name: 'Thermostat',
      current_temperature: 20.1,
      temperature: 21.5,
      min_temp: 15,
      max_temp: 28,
      target_temp_step: 0.5,
      unit_of_measurement: '°C',
      hvac_modes: ['off', 'heat', 'cool']
    }
  },
  'fan.bedroom': {
    state: 'on',
    attributes: { friendly_name: 'Bedroom Fan', percentage: 50, percentage_step: 25 }
  },
  'cover.blinds': {
    state: 'open',
    attributes: { friendly_name: 'Blinds', current_position: 100 }
  },
  'camera.door': {
    entity_id: 'camera.door',
    state: 'idle',
    attributes: { friendly_name: 'Door camera', supported_features: 2 }
  },
  'lock.front': {
    state: 'locked',
    attributes: { friendly_name: 'Front Door' }
  },
  'scene.movie': {
    state: 'scening',
    attributes: { friendly_name: 'Movie Time' }
  },
  'media_player.avr': {
    state: 'off',
    attributes: { friendly_name: 'Receiver', supported_features: 384 }
  },
  // A light whose integration confirms a toggle only after a short real
  // delay, as an MQTT round trip or a HomeKit bridge poll would (#1795).
  'light.slow': {
    state: 'on',
    attributes: { friendly_name: 'Slow Lamp' }
  },
  // A light whose toggle is accepted but never confirmed: the retry must
  // give up rather than wait forever.
  'light.stuck': {
    state: 'on',
    attributes: { friendly_name: 'Stuck Lamp' }
  }
};

var serviceCalls = [];
var histories = {};
var historyAsks = [];
var reads = {};
var server = http.createServer(function (req, res) {
  var chunks = [];
  req.on('data', function (c) { chunks.push(c); });
  req.on('end', function () {
    assert.strictEqual(req.headers.authorization, 'Bearer test-token');
    if (req.method === 'GET' && req.url.indexOf('/api/states/') === 0) {
      var id = decodeURIComponent(req.url.slice('/api/states/'.length));
      reads[id] = (reads[id] || 0) + 1;
      var ent = states[id];
      if (!ent) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: 'Entity not found.' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        entity_id: id,
        state: ent.state,
        attributes: ent.attributes,
        last_updated: '2026-11-26T17:00:00Z',
        last_changed: '2026-11-26T16:00:00Z'
      }));
    }
    if (req.method === 'GET' && req.url.indexOf('/api/history/period/') === 0) {
      historyAsks.push(req.url);
      var histId = decodeURIComponent(/filter_entity_id=([^&]*)/.exec(req.url)[1]);
      // As Home Assistant answers a period: the state at its start, then each change in it.
      var from = Date.parse(decodeURIComponent(req.url.slice('/api/history/period/'.length).split('?')[0]));
      var endMatch = /end_time=([^&]*)/.exec(req.url), to = endMatch ? Date.parse(decodeURIComponent(endMatch[1])) : Infinity;
      var when = function (e) { return Date.parse(e.last_updated || e.last_changed); };
      var inPeriod = (histories[histId] || []).filter(function (e) { return when(e) < to; });
      var before = inPeriod.filter(function (e) { return when(e) <= from; });
      var answer = (before.length ? [before[before.length - 1]] : []).concat(inPeriod.filter(function (e) { return when(e) > from; }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(answer.length ? [answer] : []));
    }
    if (req.method === 'POST' && req.url.indexOf('/api/services/') === 0) {
      var parts = req.url.slice('/api/services/'.length).split('/');
      var body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      serviceCalls.push({ domain: parts[0], service: parts[1], data: body });
      if (body.entity_id === 'light.desk') {
        if (parts[1] === 'toggle') states['light.desk'].state = states['light.desk'].state === 'on' ? 'off' : 'on';
        else if (parts[1] === 'turn_off') { states['light.desk'].state = 'off'; states['light.desk'].attributes.brightness = 0; }
        else if (parts[1] === 'turn_on') {
          states['light.desk'].state = 'on';
          if (typeof body.brightness_pct === 'number') {
            states['light.desk'].attributes.brightness = Math.round(body.brightness_pct * 255 / 100);
          }
          if (typeof body.color_temp_kelvin === 'number') {
            states['light.desk'].attributes.color_mode = 'color_temp';
            states['light.desk'].attributes.color_temp_kelvin = body.color_temp_kelvin;
          }
          if (Array.isArray(body.rgb_color)) {
            states['light.desk'].attributes.color_mode = 'rgb';
            states['light.desk'].attributes.rgb_color = body.rgb_color;
          }
        }
      } else if (body.entity_id === 'climate.living') {
        if (parts[1] === 'set_hvac_mode') states['climate.living'].state = body.hvac_mode;
        else if (parts[1] === 'turn_off') states['climate.living'].state = 'off';
        else if (parts[1] === 'turn_on') states['climate.living'].state = 'cool';
        else if (parts[1] === 'set_temperature') states['climate.living'].attributes.temperature = body.temperature;
      } else if (body.entity_id === 'lock.front') {
        states['lock.front'].state = parts[1] === 'unlock' ? 'unlocked' : 'locked';
      } else if (body.entity_id === 'cover.blinds') {
        states['cover.blinds'].state = parts[1] === 'close_cover' ? 'closed' : 'open';
      } else if (body.entity_id === 'media_player.avr' && parts[1] === 'toggle') {
        states['media_player.avr'].state = states['media_player.avr'].state === 'off' ? 'on' : 'off';
      } else if (body.entity_id === 'light.slow' && parts[1] === 'toggle') {
        var slowTarget = states['light.slow'].state === 'on' ? 'off' : 'on';
        setTimeout(function () { states['light.slow'].state = slowTarget; }, 25);
      }
      // light.stuck: the call is accepted but the state never moves.
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify([]));
    }
    res.writeHead(404);
    res.end('{}');
  });
});

// The entity card's choices: one state each, and the day behind it.
function testCard(done) {
  var cover = haBar.formatTile({ id: 'cover.blinds' }, { state: 'open', attributes: { current_position: 40, supported_features: 15 } }, '');
  assert.strictEqual(cover.canPosition, true);
  assert.strictEqual(cover.canStop, true);
  assert.strictEqual(haBar.formatTile({ id: 'cover.blinds' }, { state: 'open', attributes: { supported_features: 3 } }, '').canStop, false);
  var clim = haBar.formatTile({ id: 'climate.living' }, { state: 'heat', attributes: { hvac_modes: ['off', 'heat', 'fan_only'] } }, '');
  assert.deepEqual(clim.hvacModeLabels, ['Turn off', 'Heat', 'Ventilate'], 'the buttons say what choosing a mode does');
  // Everything else Home Assistant's card offers, each where the entity has it.
  var ac = haBar.formatTile({ id: 'climate.living' }, { state: 'heat_cool', attributes: {
    supported_features: 2 + 4 + 8 + 16 + 32 + 512, hvac_modes: ['off', 'heat_cool'], hvac_action: 'heating',
    target_temp_low: 20, target_temp_high: 24, current_temperature: 21, current_humidity: 44.6,
    humidity: 50, min_humidity: 30, max_humidity: 70,
    fan_modes: ['auto', 'low', 'Turbo'], fan_mode: 'low', swing_modes: ['off', 'vertical'], swing_mode: 'off',
    swing_horizontal_modes: ['off', 'on'], swing_horizontal_mode: 'on', preset_modes: ['none', 'eco'], preset_mode: 'eco'
  } }, '');
  assert.deepEqual(ac.fanModes, { values: ['auto', 'low', 'Turbo'], labels: ['Auto', 'Low', 'Turbo'], current: 'low' },
    'a mode Home Assistant names is in words, one an integration chose as given');
  assert.deepEqual(ac.swingModes.labels, ['Turn off', 'Vertical'], 'off on a button says what it does');
  assert.strictEqual(ac.swingHModes.current, 'on');
  assert.deepEqual(ac.presetModes.labels, ['None', 'Eco']);
  assert.strictEqual(ac.presetModes.airDirection, false);
  var isee = haBar.formatTile({ id: 'climate.living' }, { state: 'cool', attributes: {
    supported_features: 16, preset_modes: ['none', 'Even', 'Direct', 'Indirect', 'Off'], preset_mode: 'Off' } }, '');
  assert.strictEqual(isee.presetModes.airDirection, true, 'i-See\'s presets are its air direction');
  var onoff = haBar.formatTile({ id: 'light.hall' }, { state: 'on', attributes: { supported_color_modes: ['onoff'], color_mode: 'onoff' } }, '');
  assert.strictEqual(onoff.pct, null, 'a light that only switches has no level for a bar');
  assert.strictEqual(onoff.valueText, 'On', 'and shows its state alone');
  assert.strictEqual(ac.targetLow, 20);
  assert.strictEqual(ac.targetHigh, 24);
  assert.strictEqual(ac.valueText, 'Heating/Cooling \u00b7 21.0\u00b0');
  assert.strictEqual(ac.subText, 'Target 20.0\u00b0\u201324.0\u00b0', 'a range is the target under the room\'s temperature');
  assert.strictEqual(ac.targetHumidity, 50);
  assert.strictEqual(ac.maxHumidity, 70);
  assert.strictEqual(ac.currentHumidity, 44.6);
  assert.strictEqual(ac.actionText, 'Heating');
  var plain = haBar.formatTile({ id: 'climate.living' }, { state: 'heat', attributes: { supported_features: 1, fan_modes: ['low'], humidity: 50 } }, '');
  assert.strictEqual(plain.fanModes, undefined, 'only what supported_features offers');
  assert.strictEqual(plain.targetHumidity, undefined);
  assert.strictEqual(haBar.formatTile({ id: 'light.desk' }, { state: 'on', attributes: {}, changed: '2026-12-11T10:00:00Z' }, '').changed,
    '2026-12-11T10:00:00Z');
  haBar.saveConfig([{ id: 'cover.blinds', label: '' }, { id: 'fan.bedroom', label: '' }, { id: 'climate.living', label: '' },
    { id: 'lock.front', label: '' }, { id: 'sensor.temp', label: '' }, { id: 'binary_sensor.door', label: '' }]);
  var last = function () { return serviceCalls[serviceCalls.length - 1]; };
  states['climate.living'].attributes.hvac_modes = ['off', 'cool', 'heat', 'dry'];
  states['climate.living'].state = 'heat';
  haBar.act('cover.blinds', 'cover', 'stop', 'open', function (rStop) {
    assert.strictEqual(rStop.ok, true, rStop.error);
    assert.strictEqual(last().service, 'stop_cover');
    haBar.act('cover.blinds', 'position', 30, '', function (rPos) {
      assert.strictEqual(rPos.ok, true, rPos.error);
      assert.strictEqual(last().service, 'set_cover_position');
      assert.strictEqual(last().data.position, 30);
      haBar.act('cover.blinds', 'cover', 'up', '', function (rBad) {
        assert.strictEqual(rBad.ok, false);
        haBar.act('fan.bedroom', 'percentage', 50, '', function (rFan) {
          assert.strictEqual(last().service, 'set_percentage');
          assert.strictEqual(last().data.percentage, 50);
          haBar.act('climate.living', 'hvac_mode', 'dry', 'heat', function (rMode) {
            assert.strictEqual(rMode.ok, true, rMode.error);
            assert.strictEqual(last().service, 'set_hvac_mode');
            assert.strictEqual(last().data.hvac_mode, 'dry');
            haBar.act('climate.living', 'fan_mode', 'Turbo', '', function (rFanMode) {
              assert.strictEqual(rFanMode.ok, true, rFanMode.error);
              assert.strictEqual(last().service, 'set_fan_mode');
              assert.strictEqual(last().data.fan_mode, 'Turbo');
            haBar.act('climate.living', 'swing_horizontal_mode', 'on', '', function () {
              assert.strictEqual(last().service, 'set_swing_horizontal_mode');
              assert.strictEqual(last().data.swing_horizontal_mode, 'on');
            haBar.act('climate.living', 'preset_mode', 'eco', '', function () {
              assert.strictEqual(last().service, 'set_preset_mode');
            haBar.act('climate.living', 'humidity', 55.4, '', function () {
              assert.strictEqual(last().service, 'set_humidity');
              assert.strictEqual(last().data.humidity, 55);
            haBar.act('climate.living', 'temp_range', [19.5, 23], '', function () {
              assert.strictEqual(last().service, 'set_temperature');
              assert.deepEqual([last().data.target_temp_low, last().data.target_temp_high], [19.5, 23]);
            haBar.act('climate.living', 'temp_range', [24, 20], '', function (rCrossed) {
              assert.strictEqual(rCrossed.ok, false, 'a range whose ends cross is refused');
            haBar.act('climate.living', 'temperature', 21.5, '', function (rTemp) {
              assert.strictEqual(rTemp.ok, true, rTemp.error);
              assert.strictEqual(last().service, 'set_temperature');
              assert.strictEqual(last().data.temperature, 21.5);
            haBar.act('climate.living', 'power', 'off', 'dry', function () {
              assert.strictEqual(last().service, 'turn_off');
              haBar.act('climate.living', 'power', 'on', 'off', function () {
                assert.strictEqual(last().data.hvac_mode, 'dry', 'on from the card resumes the mode too');
                haBar.act('lock.front', 'power', 'off', 'locked', function () {
                  assert.strictEqual(last().service, 'unlock');
                  haBar.saveConfig([{ id: 'light.desk', label: 'Desk' }, { id: 'sensor.temp', label: '' }, { id: 'binary_sensor.door', label: '' },
                    { id: 'climate.living', label: '' }]);
                  haBar.act('light.desk', 'hs', [365, 140], '', function (rHs) {
                    assert.strictEqual(rHs.ok, true, rHs.error);
                    assert.deepEqual(last().data.hs_color, [5, 100], 'hue wraps and saturation is capped');
                    assert.deepEqual(haBar.formatTile({ id: 'light.desk' }, { state: 'on', attributes: { hs_color: [30.4, 80.6] } }, '').hs, [30, 81]);
                    testHistory(done);
                  });
                });
            });
            });
            });
            });
            });
            });
            });
              });
            });
          });
        });
      });
    });
  });
}

function testHistory(done) {
  var now = Date.now();
  var iso = function (agoMin) { return new Date(now - agoMin * 60000).toISOString(); };
  histories['sensor.temp'] = [
    { entity_id: 'sensor.temp', state: '20.5', last_changed: iso(25 * 60) },
    { state: '21', last_changed: iso(602.5) },
    { state: '21.4', last_changed: iso(602.2) },
    { state: 'unavailable', last_changed: iso(300) },
    { state: '22', last_changed: iso(120) }
  ];
  histories['binary_sensor.door'] = [
    { entity_id: 'binary_sensor.door', state: 'off', last_changed: iso(25 * 60) },
    { state: 'on', last_changed: iso(60) },
    { state: 'on', last_changed: iso(50) },
    { state: 'unavailable', last_changed: iso(45) },
    { state: 'off', last_changed: iso(44.9) },
    { state: 'on', last_changed: iso(44.8) },
    { state: 'off', last_changed: iso(40) }
  ];
  // The room's temperature moves without the state: only last_updated says when.
  histories['climate.living'] = [
    { entity_id: 'climate.living', state: 'heat', last_changed: iso(25 * 60), last_updated: iso(25 * 60), attributes: { current_temperature: 21, temperature: 22 } },
    { state: 'heat', last_changed: iso(25 * 60), last_updated: iso(200), attributes: { current_temperature: 21.5, temperature: 22 } },
    { state: 'off', last_changed: iso(100), last_updated: iso(100), attributes: { current_temperature: 22.5, temperature: 20 } }
  ];
  haBar.history('sensor.temp', function (r) {
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.numeric, true);
    assert.ok(/no_attributes/.test(historyAsks[historyAsks.length - 1]), 'asked without attributes');
    assert.deepEqual(r.points.map(function (p) { return p[1]; }), [20.5, 21.2, null, 22],
      'a reading from before the day starts it, changes close together are averaged, and unavailable is a gap');
    assert.strictEqual(r.points[0][0], r.since);
    haBar.history('binary_sensor.door', function (rDoor) {
      assert.strictEqual(rDoor.numeric, false);
      assert.deepEqual(rDoor.points.map(function (p) { return p[1]; }), ['off', 'on', 'off'],
        'a repeated state is merged, and so are a few moments unavailable and off as an integration reconnects');
      haBar.history('climate.living', function (rClim) {
        assert.ok(!/no_attributes/.test(historyAsks[historyAsks.length - 1]), 'a climate entity is asked with its attributes');
        var pieces = historyAsks.filter(function (u) { return /climate\.living/.test(u); });
        assert.strictEqual(pieces.length, 4, 'its day read in four six-hour pieces, each a small answer');
        assert.ok(pieces.every(function (u) { return /end_time=/.test(u); }));
        assert.strictEqual(rClim.numeric, true);
        assert.deepEqual(rClim.points.map(function (p) { return p[1]; }), [21, 21.5, 22.5], 'its room temperature');
        assert.ok(Math.abs(rClim.points[1][0] - (Date.now() - 200 * 60000)) < 6 * 60000, 'when it moved, not when the state last changed');
        assert.deepEqual(rClim.target.map(function (p) { return p[1]; }), [22, 20], 'and the target set');
      var asksBefore = historyAsks.length;
      haBar.history('sensor.temp', function (rAgain) {
        assert.strictEqual(historyAsks.length, asksBefore, 'a day read in the last five minutes is not read again');
        assert.deepEqual(rAgain.points, r.points);
      haBar.history('light.not_listed', function (rNo) {
        assert.strictEqual(rNo.ok, false, 'only an entity on the bar');
        console.log('  \u2713 the entity card sets one state, a cover\'s position, a fan\'s speed and a climate mode, and reads the day behind it');
        done();
      });
      });
      });
    });
  });
}

function testReadings(done) {
  // A temperature sensor brings the humidity named beside it, and its graph
  // covers the hours asked for.
  var reading = function (value, unit, deviceClass) {
    return { state: value, attributes: { unit_of_measurement: unit, device_class: deviceClass, state_class: 'measurement' } };
  };
  states['sensor.hall_temperature'] = reading('21.3', '\u00b0C', 'temperature');
  states['sensor.hall_humidity'] = reading('45', '%', 'humidity');
  states['sensor.attic_temperature'] = reading('17', '\u00b0C', 'temperature');
  // A meter's statistics are its sums, and a sensor without a state class has none.
  states['sensor.meter'] = { state: '812', attributes: { unit_of_measurement: 'kWh', state_class: 'total_increasing' } };
  states['sensor.uptime'] = { state: '5', attributes: { unit_of_measurement: 'd' } };
  histories['sensor.hall_humidity'] = [{ entity_id: 'sensor.hall_humidity', state: '45', last_changed: new Date(Date.now() - 3600000).toISOString() }];
  haBar.saveConfig([{ id: 'sensor.hall_temperature', label: 'Hall' }, { id: 'sensor.attic_temperature', label: '' },
    { id: 'sensor.meter', label: '' }, { id: 'sensor.uptime', label: '' }]);
  var spanHours = function (r) { return (r.until - r.since) / 3600000; };
  // The server under test polls. The means come over the WebSocket only.
  var status = haEntity.status;
  haEntity.status = function () { return { updateMode: 'websocket' }; };
  // Past three days the hourly means are asked for.
  var statistics = haEntity.statistics, periods = [];
  haEntity.statistics = function (id, since, cb, period) {
    periods.push(period);
    cb(id === 'sensor.hall_humidity' ? { ok: true, changes: [[since, '45']] } : { ok: false });
  };
  // What makes a humidity one, and what makes one missing.
  var humidity = require('../server/lib/hahumidity');
  var beside = function (ent, errs) {
    return humidity.beside('sensor.loft_temperature', ['sensor.loft_humidity'], ent ? { 'sensor.loft_humidity': ent } : {}, errs || {});
  };
  assert.ok(beside(reading('45', '%', 'humidity')));
  assert.strictEqual(beside(reading('45', '%', 'moisture')), null, 'named as one but measuring something else');
  assert.strictEqual(beside(reading('45', '%', 'humidity'), { 'sensor.loft_temperature': 'timeout' }), null, 'nothing beside a temperature that was not read');
  beside(null, { 'sensor.loft_humidity': 'timeout' });
  assert.deepEqual(humidity.wanted(['sensor.loft_temperature']), ['sensor.loft_humidity'], 'a failed read is asked for again');
  beside(null, { 'sensor.loft_humidity': 'no entity sensor.loft_humidity' });
  assert.deepEqual(humidity.wanted(['sensor.loft_temperature']), [], 'one that is not there is not');
  haBar.state(function (r) {
    assert.strictEqual(r.tiles[0].also.id, 'sensor.hall_humidity');
    assert.strictEqual(r.tiles[0].also.valueText, '45 %');
    assert.strictEqual(r.tiles[0].also.label, 'Hall');
    assert.strictEqual(r.tiles[1].also, undefined, 'no humidity by that name');
    assert.deepEqual([r.tiles[0], r.tiles[0].also, r.tiles[2], r.tiles[3]].map(function (tile) { return tile.hasMeans; }), [true, true, false, false],
      'the tile says whether Home Assistant keeps its means');
    var asked = reads['sensor.attic_humidity'];
    haBar.state(function () {
      assert.strictEqual(reads['sensor.attic_humidity'], asked, 'one that is not there is not asked for each time');
      haBar.history('sensor.hall_humidity', function (rWeek) {
        assert.strictEqual(rWeek.ok, true, rWeek.error);
        assert.strictEqual(spanHours(rWeek), 168);
        haBar.history('sensor.hall_humidity', function (rOdd) {
          assert.strictEqual(spanHours(rOdd), 24, 'only the spans the card offers');
          assert.deepEqual(periods, ['hour', '5minute']);
          var readingsAsked = historyAsks.length;
          haBar.history('sensor.meter', function (rMeter) {
            assert.strictEqual(rMeter.ok, false, 'a week without statistics is refused, not a day and a flat line');
            assert.strictEqual(historyAsks.length, readingsAsked, 'and its every reading is not asked for');
            haEntity.statistics = statistics;
            haEntity.status = status;
            haBar.history('sensor.attic_temperature_x', function (rNo) {
              assert.strictEqual(rNo.ok, false);
              haBar.saveConfig([{ id: 'sensor.hall_temperature', label: '' }, { id: 'sensor.hall_humidity', label: '' }]);
              haBar.state(function (rBoth) {
                assert.strictEqual(rBoth.tiles[0].also, undefined, 'a listed humidity keeps its own tile');
                assert.strictEqual(rBoth.tiles[0].hasMeans, false, 'no means to a server that polls');
                haBar.saveConfig([{ id: 'climate.living', label: '' }]);
                haBar.history('climate.living', function (rClim) {
                  assert.strictEqual(spanHours(rClim), 24, 'a climate device keeps its day');
                  haBar.history('sensor.hall_humidity', function (rGone) {
                    assert.strictEqual(rGone.ok, false, 'no history for a humidity whose temperature is not listed');
                    console.log('  \u2713 a temperature shows its humidity, and history covers the hours asked for');
                    done();
                  });
                }, 720);
              });
            });
          }, 168);
        }, 5);
      }, 168);
    });
  });
}

function testCamera(done) {
  // A camera opens the camera card to watch, in a window or full screen, and
  // whether or not control is withheld, as watching changes nothing.
  var watched = [];
  var videoOn = true;
  haBar.init({ camera: {
    videoOnTv: function () { return videoOn; },
    watch: function (camera, title, full, cb) { watched.push([camera, title, full]); cb({ ok: true }); }
  } });
  var camSaved = haBar.saveConfig([{ id: 'camera.door', label: '', control: false, open: 'full' }, { id: 'light.desk', label: 'Desk', open: 'full' }]);
  assert.strictEqual(camSaved.ok, true);
  assert.deepEqual(haBar.listConfig().entities, [{ id: 'camera.door', label: '', control: false, open: 'full' }, { id: 'light.desk', label: 'Desk' }],
    'open is kept for a camera only');
  var camTile = haBar.formatTile(haBar.listConfig().entities[0], states['camera.door'], '');
  assert.strictEqual(camTile.camera, true);
  assert.strictEqual(camTile.readOnly, false, 'a camera opens with control withheld');
  assert.strictEqual(camTile.video, true);
  assert.strictEqual(camTile.full, true);
  assert.strictEqual(camTile.valueText, 'Watch live');
  videoOn = false;
  assert.strictEqual(haBar.formatTile({ id: 'camera.door', label: '' }, states['camera.door'], '').video, false, 'no video on a TV without it');
  assert.strictEqual(haBar.formatTile({ id: 'camera.door', label: '' }, { state: 'idle', attributes: { supported_features: 0 } }, '').video, false,
    'no video from a camera without a stream');
  videoOn = true;
  var servicesBefore = serviceCalls.length;
  haBar.act('camera.door', 'toggle', null, '', function (r) {
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.camera, true);
    assert.deepEqual(watched, [['camera.door', 'Door camera', true]]);
    assert.strictEqual(serviceCalls.length, servicesBefore, 'Home Assistant is not asked to change anything');
    haBar.act('camera.door', 'step', 1, '', function (r2) {
      assert.strictEqual(r2.ok, false, 'a camera does not step');
      console.log('  \u2713 a camera opens its card to watch, full screen where set, with control withheld or not');
      done();
    });
  });
}

var preloads = 0;
var sub = null;
function FakeSub() { this.handlers = {}; }
FakeSub.prototype.start = function () { sub = this; };

server.listen(0, '127.0.0.1', function () {
  var port = server.address().port;
  haEntity.init({
    config: {
      homeAssistant: { enabled: true, url: 'http://127.0.0.1:' + port, token: 'test-token', updateMode: 'polling' }
    }
  });
  haBar.init({
    stateDir: dir,
    haEntity: haEntity,
    hour12: function () { return true; },
    showClock: function () { return false; },
    Subscription: FakeSub,
    delaysMs: 10,
    byKey: function () { return true; },
    on: function () { return true; },
    luna: function (uri, params, cb) {
      if (uri === 'com.webos.applicationManager/launch' && params.preload === 'full') preloads++;
      setImmediate(function () { cb({ returnValue: true }); });
    }
  });


  // Climate tiles name the mode in words, and switching one on again from the
  // bar goes back to the mode the bar switched it off from.
  function climateModeChecks(done) {
    var living = states['climate.living'];
    var item = { id: 'climate.living', label: '' };
    var text = function (mode) { return haBar.formatTile(item, { state: mode, attributes: { temperature: 22 } }, '').valueText; };
    assert.strictEqual(text('dry'), 'Drying \u00b7 22.0\u00b0');
    assert.strictEqual(text('heat_cool'), 'Heating/Cooling \u00b7 22.0\u00b0');
    assert.strictEqual(text('fan_only'), 'Ventilating \u00b7 22.0\u00b0');
    assert.strictEqual(text('off'), 'Switched off \u00b7 22.0\u00b0');
    assert.strictEqual(text('eco'), 'eco \u00b7 22.0\u00b0', 'a mode Home Assistant does not name shows as given');
    haBar.saveConfig([item]);
    living.attributes.hvac_modes = ['off', 'cool', 'heat', 'dry'];
    living.state = 'dry';
    haBar.act('climate.living', 'toggle', null, function (rOff) {
      assert.strictEqual(rOff.ok, true);
      assert.strictEqual(serviceCalls[serviceCalls.length - 1].service, 'turn_off');
      haBar.act('climate.living', 'toggle', null, function (rOn) {
        assert.strictEqual(rOn.ok, true);
        var on = serviceCalls[serviceCalls.length - 1];
        assert.strictEqual(on.service, 'set_hvac_mode');
        assert.strictEqual(on.data.hvac_mode, 'dry', 'back to the mode it was switched off from');
        assert.strictEqual(rOn.tile.valueText.indexOf('Drying') !== -1, true);
        // Switched off elsewhere: an entity that can be turned on is, so Home
        // Assistant restores its own last mode.
        haBar.saveConfig([]);
        haBar.saveConfig([{ id: 'climate.other', label: '' }]);
        states['climate.other'] = { state: 'off', attributes: { hvac_modes: ['off', 'cool', 'dry'], supported_features: 256 + 128 } };
        haBar.act('climate.other', 'toggle', null, function (rTurnOn) {
          assert.strictEqual(serviceCalls[serviceCalls.length - 1].service, 'turn_on');
          assert.strictEqual(serviceCalls[serviceCalls.length - 1].data.entity_id, 'climate.other');
          // One that cannot is set to the first mode it lists, as before.
          states['climate.other'] = { state: 'off', attributes: { hvac_modes: ['off', 'cool', 'dry'], supported_features: 1 } };
          haBar.act('climate.other', 'toggle', null, function () {
            var call = serviceCalls[serviceCalls.length - 1];
            assert.strictEqual(call.service, 'set_hvac_mode');
            assert.strictEqual(call.data.hvac_mode, 'cool');
            console.log('  \u2713 climate modes in words, and switching on resumes the mode switched off from');
            done();
          });
        });
      });
    });
  }

  // 1. Validation & config persistence
  assert.strictEqual(haBar.saveConfig([{ id: 'bad_id' }]).ok, false);
  var tooMany = [];
  for (var i = 0; i < 17; i++) tooMany.push({ id: 'light.l' + i });
  assert.strictEqual(haBar.saveConfig(tooMany).ok, false);

  var saved = haBar.saveConfig([
    { id: 'light.desk', label: 'Desk' },
    { id: 'light.desk', label: 'Duplicate ignored' },
    { id: 'switch.kettle', label: '' },
    { id: 'climate.living', label: '' },
    { id: 'fan.bedroom', label: '' },
    { id: 'cover.blinds', label: '' },
    { id: 'lock.front', label: '' },
    { id: 'scene.movie', label: '' },
    { id: 'media_player.avr', label: '' },
    { id: 'light.slow', label: '' },
    { id: 'light.stuck', label: '' }
  ]);
  assert.strictEqual(saved.ok, true);
  assert.strictEqual(saved.showHints, true);
  assert.strictEqual(saved.entities.length, 10);
  assert.strictEqual(haBar.listConfig().entities[0].label, 'Desk');
  assert.strictEqual(haBar.listConfig().showHints, true);
  assert.strictEqual(haBar.setOptions({ bad: true }).ok, false);
  var hintsOff = haBar.setOptions({ showHints: false });
  assert.strictEqual(hintsOff.ok, true);
  assert.strictEqual(hintsOff.showHints, false);
  assert.strictEqual(haBar.listConfig().showHints, false);
  var reSaved = haBar.saveConfig(saved.entities);
  assert.strictEqual(reSaved.ok, true);
  assert.strictEqual(reSaved.showHints, false);
  var hintsOn = haBar.setOptions({ showHints: true });
  assert.strictEqual(hintsOn.ok, true);
  assert.strictEqual(hintsOn.showHints, true);
  console.log('  \u2713 saveConfig validates, deduplicates, persists entities, and preserves showHints');

  assert.strictEqual(haBar.listConfig().closeAfter, 0, 'off unless set');
  assert.strictEqual(haBar.setOptions({ closeAfter: 7 }).ok, false);
  assert.strictEqual(haBar.setOptions({ closeAfter: '10' }).ok, false);
  assert.strictEqual(haBar.setOptions({ closeAfter: 10 }).closeAfter, 10);
  haBar.setOptions({ showHints: false });
  haBar.saveConfig(saved.entities);
  assert.strictEqual(haBar.listConfig().closeAfter, 10, 'kept by other saves');
  assert.strictEqual(haBar.listConfig().showHints, false);
  haBar.setOptions({ showHints: true, closeAfter: 0 });
  assert.strictEqual(haBar.listConfig().closeAfter, 0);
  console.log('  \u2713 close automatically is kept, and only the offered times are taken');

  // Control withheld for an entity (a child's TV): kept as control: false and
  // only then, shown as a reading, and refused before Home Assistant is asked.
  var withheld = haBar.saveConfig([{ id: 'climate.living', label: '', control: false }, { id: 'light.desk', label: 'Desk', control: true }]);
  assert.strictEqual(withheld.ok, true);
  assert.deepEqual(haBar.listConfig().entities, [{ id: 'climate.living', label: '', control: false }, { id: 'light.desk', label: 'Desk' }],
    'control is written only where it is withheld');
  var heldTile = haBar.formatTile(haBar.listConfig().entities[0], { state: 'heat', attributes: { temperature: 21, hvac_modes: ['off', 'heat'] } }, '');
  assert.strictEqual(heldTile.readOnly, true, 'a withheld entity is a reading');
  assert.strictEqual(heldTile.adjustable, false, 'and has no steps');
  assert.strictEqual(heldTile.viewOnly, true);
  assert.strictEqual(heldTile.valueText, 'Heating \u00b7 21.0\u00b0', 'its state still shows');
  assert.strictEqual(haBar.formatTile(haBar.listConfig().entities[1], { state: 'on', attributes: { brightness: 128 } }, '').readOnly, false);
  var callsBefore = serviceCalls.length, refused = null;
  ['toggle', 'step'].forEach(function (action) {
    haBar.act('climate.living', action, 1, function (r) { refused = r; });
    assert.strictEqual(refused.ok, false, action + ' is refused');
    assert.ok(/only be viewed/.test(refused.error), refused.error);
  });
  assert.strictEqual(serviceCalls.length, callsBefore, 'Home Assistant was not asked');
  assert.strictEqual(haBar.saveConfig(saved.entities).ok, true);
  console.log('  \u2713 an entity with control withheld shows as a reading and its changes are refused');

  // The dashboard offers Control only where the bar can act: its list of
  // domains has to match what formatTile treats as a reading.
  var uiSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ui', 'habar.js'), 'utf8');
  var controlled = JSON.parse(/HA_BAR_CONTROLLED = (\[[^\]]*\])/.exec(uiSrc)[1].replace(/'/g, '"'));
  ['light', 'switch', 'input_boolean', 'fan', 'climate', 'cover', 'lock', 'scene', 'script', 'button', 'input_button',
    'sensor', 'binary_sensor', 'weather', 'person', 'number', 'select', 'media_player'].forEach(function (domain) {
    var readOnly = haBar.formatTile({ id: domain + '.x', label: '' }, { state: 'on', attributes: {} }, '').readOnly;
    assert.strictEqual(readOnly, controlled.indexOf(domain) === -1, domain + ': the dashboard and formatTile agree on control');
  });
  console.log('  \u2713 the dashboard offers Control only for the domains the bar acts on');


  // 2. Preload lifecycle
  haBar.start();
  haBar.runningChanged({ running: [] });
  waitFor(function () { return preloads === 1 && !!sub; }, function () {
    console.log('  \u2713 preloads when key-mapped and configured');

    // 3. callService validation & state formatting
    haEntity.callService('bad domain', 'turn_on', {}, function (rBad) {
      assert.strictEqual(rBad.ok, false);

      haBar.state(function (st) {
        assert.strictEqual(st.ok, true);
        assert.strictEqual(st.configured, true);
        assert.strictEqual(st.hour12, true);
        assert.strictEqual(st.showClock, false);
        assert.strictEqual(st.showHints, true);
        assert.strictEqual(st.refreshMs, 5000, 'every ask reaches Home Assistant without a cache, so the bar keeps to 5 s');
        assert.strictEqual(st.cached, false, 'Glasshouse Home\'s row keeps its own pace without a cache');
        var assetsDir = path.join(__dirname, '..', 'server', 'assets');
        var served = require('crypto').createHash('sha1')
          .update(fs.readFileSync(path.join(assetsDir, 'habar.html')))
          .update(fs.readFileSync(path.join(assetsDir, 'ha-card.js')))
          .update(fs.readFileSync(path.join(assetsDir, 'ha-card.css'))).digest('hex').slice(0, 12);
        assert.strictEqual(st.page, served, 'the state names the page served, and the card it loads, for an older copy to notice');
        assert.strictEqual(haBar.pageVersion(), served);
        assert.strictEqual(st.tiles.length, 10);
        assert.strictEqual(st.tiles[0].label, 'Desk');
        assert.strictEqual(st.tiles[0].pct, 50);
        assert.strictEqual(st.tiles[0].adjustable, true);
        assert.strictEqual(st.tiles[1].active, false);
        assert.strictEqual(st.tiles[1].valueText, 'Off');
        assert.strictEqual(st.tiles[2].active, false);
        assert.strictEqual(st.tiles[2].adjustable, true);
        assert.strictEqual(st.tiles[2].subText, 'Target 21.5\u00b0C', 'the target under the room\'s temperature');
        assert.strictEqual(st.tiles[2].valueText, 'Switched off \u00b7 20.1\u00b0C');
        assert.strictEqual(st.tiles[3].valueText, 'On \u00b7 50%', 'on or off and how far, as a cover');
        assert.strictEqual(st.tiles[4].valueText, 'Open \u00b7 100%');
        assert.strictEqual(st.tiles[5].valueText, 'Locked');
        assert.strictEqual(st.tiles[6].valueText, 'Activate');
        assert.strictEqual(st.tiles[7].valueText, 'Off');
        console.log('  \u2713 state formats all supported entity domains and hour12');
        // Media player state mapping and supported_features gating.
        var mpItem = { id: 'media_player.avr', label: '' };
        var mpOn = haBar.formatTile(mpItem, { state: 'on', attributes: { supported_features: 384 } }, '');
        assert.strictEqual(mpOn.active, true);
        assert.strictEqual(mpOn.valueText, 'On');
        assert.strictEqual(mpOn.readOnly, false);
        var mpOff = haBar.formatTile(mpItem, { state: 'off', attributes: { supported_features: 384 } }, '');
        assert.strictEqual(mpOff.active, false);
        assert.strictEqual(mpOff.valueText, 'Off');
        var mpStandby = haBar.formatTile(mpItem, { state: 'standby', attributes: { supported_features: 384 } }, '');
        assert.strictEqual(mpStandby.active, false);
        assert.strictEqual(mpStandby.valueText, 'standby');
        ['playing', 'paused'].forEach(function (mpState) {
          var t = haBar.formatTile(mpItem, { state: mpState, attributes: { supported_features: 384 } }, '');
          assert.strictEqual(t.active, true);
          assert.strictEqual(t.valueText, mpState);
          assert.strictEqual(t.readOnly, false);
        });
        var mpUnavail = haBar.formatTile(mpItem, { state: 'unavailable', attributes: { supported_features: 384 } }, '');
        assert.strictEqual(mpUnavail.active, false);
        assert.strictEqual(mpUnavail.valueText, 'unavailable');
        var mpNoPower = haBar.formatTile(mpItem, { state: 'playing', attributes: { supported_features: 16 } }, '');
        assert.strictEqual(mpNoPower.active, true);
        assert.strictEqual(mpNoPower.valueText, 'playing');
        assert.strictEqual(mpNoPower.readOnly, true);
        // A reading is shown, not acted on, with what it measures for its icon.
        var temp = haBar.formatTile({ id: 'sensor.lounge_temperature', label: '' },
          { state: '21.4', attributes: { device_class: 'temperature', unit_of_measurement: '°C', friendly_name: 'Lounge' } }, '');
        assert.strictEqual(temp.readOnly, true);
        assert.strictEqual(temp.deviceClass, 'temperature');
        assert.strictEqual(temp.valueText, '21.4 °C');
        assert.strictEqual(temp.adjustable, false);
        assert.strictEqual(haBar.formatTile({ id: 'binary_sensor.door', label: '' }, { state: 'on', attributes: { device_class: 'door' } }, '').readOnly, true);
        assert.strictEqual(st.tiles[1].readOnly, false, 'a switch can be toggled');
        console.log('  \u2713 sensors are readings: read-only, with their device class');

        // 4. Reject action for entity not on the bar
        haBar.act('switch.not_listed', 'toggle', null, function (rReject) {
          assert.strictEqual(rReject.ok, false);

          // 5. Light brightness step up (+10% from 50% -> 60%) & step down from 5% -> turn_off
          haBar.act('light.desk', 'step', 1, function (rStepUp) {
            assert.strictEqual(rStepUp.ok, true);
            assert.strictEqual(rStepUp.tile.pct, 60);
            states['light.desk'].attributes.brightness = 13; // ~5%
            haBar.act('light.desk', 'step', -1, function (rStepOff) {
              assert.strictEqual(rStepOff.ok, true);
              assert.strictEqual(rStepOff.tile.active, false);

              // 6. Climate toggle & step
              haBar.act('climate.living', 'toggle', null, function (rClimOn) {
                assert.strictEqual(rClimOn.ok, true);
                assert.strictEqual(rClimOn.tile.active, true);
                assert.strictEqual(rClimOn.tile.state, 'heat');
                haBar.act('climate.living', 'step', 1, function (rClimUp) {
                  assert.strictEqual(rClimUp.ok, true);
                  assert.strictEqual(rClimUp.tile.targetTemp, 22);

                  // 7. Lock, cover, scene
                  haBar.act('lock.front', 'toggle', null, function (rLock) {
                    assert.strictEqual(rLock.ok, true);
                    assert.strictEqual(rLock.tile.valueText, 'Unlocked');
                    haBar.act('cover.blinds', 'toggle', null, function (rCover) {
                      assert.strictEqual(rCover.ok, true);
                      assert.strictEqual(rCover.tile.active, false);
                      haBar.act('scene.movie', 'toggle', null, function (rScene) {
                        assert.strictEqual(rScene.ok, true);
                        assert.strictEqual(serviceCalls.some(function (c) { return c.domain === 'scene' && c.service === 'turn_on'; }), true);
                        haBar.act('media_player.avr', 'toggle', null, 'off', function (rAvr) {
                          assert.strictEqual(rAvr.ok, true);
                          assert.strictEqual(rAvr.tile.active, true);
                          assert.strictEqual(rAvr.tile.valueText, 'On');
                          assert.strictEqual(serviceCalls.some(function (c) {
                            return c.domain === 'media_player' && c.service === 'toggle' && c.data.entity_id === 'media_player.avr';
                          }), true);
                          console.log('  \u2713 act executes toggle and step safely across domains');

                        // 7b. A toggle confirmed late (#1795): the tile waits for the state to
                        // actually move away from what it was, not just one quick read.
                        haBar.act('light.slow', 'toggle', null, 'on', function (rSlow) {
                          assert.strictEqual(rSlow.ok, true);
                          assert.strictEqual(rSlow.tile.active, false, 'the confirmed state is off, not the stale read');
                          assert.ok(reads['light.slow'] > 1, 'more than one read was needed to see the change');

                          // A toggle that never confirms still returns the service result,
                          // bounded, rather than waiting forever.
                          var stuckReadsBefore = reads['light.stuck'] || 0;
                          haBar.act('light.stuck', 'toggle', null, 'on', function (rStuck) {
                            assert.strictEqual(rStuck.ok, true);
                            assert.strictEqual(rStuck.tile.active, true, 'still the last known state once retries are exhausted');
                            assert.strictEqual(reads['light.stuck'] - stuckReadsBefore, 6, 'gave up after the initial read plus 5 retries');
                            console.log('  \u2713 a late or missing state confirmation is retried, then bounded');

                        // 8. Backup part round-trip
                        backupParts.init({ habar: haBar });
                        var part = backupParts.PARTS.filter(function (p) { return p.id === 'haBar'; })[0];
                        assert.ok(part);
                        assert.strictEqual(part.valid([{ id: 'light.desk', label: 'Desk' }]), true);
                        assert.strictEqual(part.valid([{ id: 'bad' }]), false);
                        assert.strictEqual(part.valid([{ id: 'light.desk', label: '', control: false }]), true, 'a backup keeps control withheld');
                        assert.strictEqual(part.valid([{ id: 'light.desk', control: 'no' }]), false);
                        part.read(function (readEnts) {
                          assert.strictEqual(readEnts.length, 10);
                          part.write([{ id: 'switch.kettle', label: 'Tea' }], function (wr) {
                            assert.strictEqual(wr.ok, true);
                            assert.deepEqual(haBar.listConfig().entities, [{ id: 'switch.kettle', label: 'Tea' }]);
                            console.log('  \u2713 backup part reads and restores haBar entities');

                            // 9. Quick Access integration
                            var haAppInfo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'habar-app', 'appinfo.json'), 'utf8'));
                            assert.notStrictEqual(haAppInfo.visible, false, 'habar-app stays visible so Quick Access resolves its launch point (#1786)');
                            var qaMagic = {};
                            for (var n = 1; n <= 9; n++) qaMagic['magicNum' + n] = { id: '', params: {} };
                            var qaInstalled = 0, qaKeySet = 0;
                            quickAccess.init({
                              stateDir: dir,
                              clearFirstMs: 0,
                              inputNames: { hdmi1: 'Apple TV' },
                              haBarAllowed: function () { return true; },
                              haBarApp: function (action, cb) {
                                if (action === 'install') qaInstalled++;
                                setImmediate(function () { cb({ ok: true }); });
                              },
                              onHaBarKey: function () { qaKeySet++; },
                              luna: function (uri, p, cb) {
                                if (uri === 'com.webos.settingsservice/getSystemSettings') {
                                  return setImmediate(function () { cb({ returnValue: true, settings: qaMagic }); });
                                }
                                if (uri === 'com.webos.settingsservice/setSystemSettings') {
                                  Object.keys(p.settings).forEach(function (k) { qaMagic[k] = p.settings[k]; });
                                  return setImmediate(function () { cb({ returnValue: true }); });
                                }
                                if (uri === 'com.webos.applicationManager/listApps') {
                                  return setImmediate(function () {
                                    cb({ apps: [{ id: 'netflix', title: 'Netflix' }, { id: 'com.tvweb.habar', title: 'Home Assistant Bar' }] });
                                  });
                                }
                                setImmediate(function () { cb({ returnValue: true }); });
                              }
                            });
                            quickAccess.getQuickAccess(function (qa) {
                              assert.strictEqual(qa.choices.filter(function (c) { return c.id === 'com.tvweb.habar'; }).length, 1,
                                'Home Assistant bar is offered once in Quick Access choices');
                              quickAccess.setQuickAccess(1, 'com.tvweb.habar', function (rQa) {
                                assert.strictEqual(rQa.ok, true);
                                assert.strictEqual(qaInstalled, 1);
                                assert.strictEqual(qaKeySet, 1);
                                assert.strictEqual(quickAccess.opensHaBar(), true);
                                quickAccess.setQuickAccess(1, '', function (rClear) {
                                  assert.strictEqual(rClear.ok, true);
                                  assert.strictEqual(quickAccess.opensHaBar(), false, 'clearing the key clears opensHaBar()');
                                  console.log('  \u2713 Quick Access offers and installs Home Assistant bar');

                                  // Direct light brightness, colour temperature and RGB actions
                                  haBar.saveConfig(['light.desk', 'switch.kettle']);
                                  states['light.desk'].attributes.supported_color_modes = ['color_temp', 'rgb'];
                                  haBar.act('light.desk', 'brightness', 75, function (rBri) {
                                    assert.strictEqual(rBri.ok, true);
                                    assert.strictEqual(serviceCalls[serviceCalls.length - 1].data.brightness_pct, 75);
                                    assert.strictEqual(rBri.tile.pct, 75);
                                    haBar.act('light.desk', 'color_temp', 2700, function (rCt) {
                                      assert.strictEqual(rCt.ok, true);
                                      assert.strictEqual(serviceCalls[serviceCalls.length - 1].data.color_temp_kelvin, 2700);
                                      assert.strictEqual(rCt.tile.kelvin, 2700);
                                      haBar.act('light.desk', 'color', [45, 125, 255], function (rCol) {
                                        assert.strictEqual(rCol.ok, true);
                                        assert.deepEqual(serviceCalls[serviceCalls.length - 1].data.rgb_color, [45, 125, 255]);
                                        assert.deepEqual(rCol.tile.rgb, [45, 125, 255]);
                                        haBar.act('light.desk', 'brightness', 0, function (rOff) {
                                          assert.strictEqual(rOff.ok, true);
                                          assert.strictEqual(serviceCalls[serviceCalls.length - 1].service, 'turn_off');
                                          haBar.act('switch.kettle', 'color', [255, 0, 0], function (rBadDom) {
                                            assert.strictEqual(rBadDom.ok, false);
                                            haBar.act('light.desk', 'color', [1, 2], function (rBadRgb) {
                                              assert.strictEqual(rBadRgb.ok, false);
                                              console.log('  \u2713 light brightness, colour temperature and RGB actions');

                                              climateModeChecks(function () {
                                                // Clearing entities removes habar.json
                                                testCamera(function () {
                                                testCard(function () {
                                                testReadings(function () {
                                                var cleared = haBar.saveConfig([]);
                                                assert.strictEqual(cleared.ok, true);
                                                assert.strictEqual(fs.existsSync(path.join(dir, 'habar.json')), false);
                                                server.close(function () {
                                                  cleanup();
                                                  console.log('ALL test-habar.js assertions passed!');
                                                });
                                                });
                                                });
                                                });
                                              });
                                            });
                                          });
                                        });
                                      });
                                    });
                                  });
                                });
                              });
                            });
                          });
                        });
                      });
                      });
                    });
                    });
                  });
                  });
                });
              });
            });
          });
        });
      });
    });
  }, 'haBar preloads once running=[] is reported');
});
