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
  assert.strictEqual(Object.keys(en).length, 24);
  assert.strictEqual(en['habar.hint.watch'], 'OK to watch');
  assert.strictEqual(en['habar.hint.close'], 'Back to close');
  assert.strictEqual(en['habar.light.colour'], 'Colour');
  assert.strictEqual(haBar.barText('en-GB')['habar.empty'], 'No entities on bar yet');
  var ru = haBar.barText('ru-RU');
  assert.ok(ru['habar.hint.close'] && ru['habar.hint.close'] !== 'Back to close', 'Russian: ' + ru['habar.hint.close']);
  var cs = haBar.barText('cs-CZ');
  assert.ok(cs['habar.hint.close'] && cs['habar.hint.close'] !== 'Back to close', 'Czech: ' + cs['habar.hint.close']);
  assert.strictEqual(JSON.stringify(haBar.barText('cs_CZ')), JSON.stringify(cs), 'the TV may write the locale with an underscore');
  Object.keys(en).forEach(function (key) { assert.ok(cs[key] && cs[key] !== en[key], 'Czech has ' + key); });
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
        last_updated: '2026-11-26T17:00:00Z'
      }));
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
    assert.strictEqual(text('dry'), '22\u00b0 \u00b7 Dry');
    assert.strictEqual(text('heat_cool'), '22\u00b0 \u00b7 Heat/Cool');
    assert.strictEqual(text('fan_only'), '22\u00b0 \u00b7 Fan');
    assert.strictEqual(text('off'), '22\u00b0 \u00b7 Off');
    assert.strictEqual(text('eco'), '22\u00b0 \u00b7 eco', 'a mode Home Assistant does not name shows as given');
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
        assert.strictEqual(rOn.tile.valueText.indexOf('Dry') !== -1, true);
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
  assert.strictEqual(heldTile.valueText, '21\u00b0 \u00b7 Heat', 'its state still shows');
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
        var served = require('crypto').createHash('sha1')
          .update(fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'habar.html'))).digest('hex').slice(0, 12);
        assert.strictEqual(st.page, served, 'the state names the page served, for an older copy to notice');
        assert.strictEqual(haBar.pageVersion(), served);
        assert.strictEqual(st.tiles.length, 10);
        assert.strictEqual(st.tiles[0].label, 'Desk');
        assert.strictEqual(st.tiles[0].pct, 50);
        assert.strictEqual(st.tiles[0].adjustable, true);
        assert.strictEqual(st.tiles[1].active, false);
        assert.strictEqual(st.tiles[1].valueText, 'Off');
        assert.strictEqual(st.tiles[2].active, false);
        assert.strictEqual(st.tiles[2].adjustable, true);
        assert.strictEqual(st.tiles[2].subText, 'Now 20.1°C');
        assert.strictEqual(st.tiles[3].valueText, '50%');
        assert.strictEqual(st.tiles[4].valueText, 'open (100%)');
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
  }, 'haBar preloads once running=[] is reported');
});
