/**
 * test/test-ha.js - Unit tests for Home Assistant MQTT discovery payloads and filtering
 */

var assert = require('assert');
var ha = require('../server/lib/ha');

console.log('Running test-ha.js ...');

(function testTvActivity() {
  var tv = { powerState: { raw: 'Active', systemOn: true, onReason: 'remoteKey' } };
  var channel = { name: 'BBC ONE East', programme: { title: 'BBC News' } };
  var activity = ha.tvActivityState(tv, channel);
  assert.strictEqual(activity.display_state, 'On');
  assert.strictEqual(activity.wake_reason, 'Remote key');
  assert.strictEqual(activity.iptv_channel, 'BBC ONE East');
  assert.strictEqual(activity.iptv_programme, 'BBC News');
  assert.strictEqual(ha.tvActivityState(tv, { name: 'BBC ONE East' }).iptv_programme, null);
  assert.strictEqual(ha.tvActivityState(tv, null).iptv_channel, null);
  assert.strictEqual(ha.tvActivityState(tv, null).iptv_programme, null);
  assert.strictEqual(ha.tvActivityState({}, null).wake_reason, null);
  assert.strictEqual(ha.tvActivityState({}, null).display_state, null);
  tv.screenSaver = true;
  assert.strictEqual(ha.tvActivityState(tv, null).display_state, 'Screen Saver');
  tv.screenSaver = false;
  tv.powerState.raw = 'Screen Off';
  assert.strictEqual(ha.tvActivityState(tv, null).display_state, 'Screen off');
  tv.tvOff = true;
  assert.strictEqual(ha.tvActivityState(tv, channel).display_state, 'Standby');
  assert.strictEqual(ha.tvActivityState(tv, channel).iptv_channel, null);
  tv.powerState = { raw: 'Always Ready', systemOn: false, onReason: 'hdmiCec' };
  assert.strictEqual(ha.tvActivityState(tv, channel).display_state, 'Always Ready');
  assert.strictEqual(ha.tvActivityState(tv, channel).wake_reason, 'HDMI CEC');

  var entities = ha.buildEntities({ pfx: 'lgtv' });
  ['display_state', 'last_wake_reason', 'iptv_channel', 'iptv_programme'].forEach(function (id) {
    var item = entities.filter(function (ent) { return ent.type === 'sensor' && ent.id === id; })[0];
    assert.strictEqual(item.payload.state_topic, 'lgtv/telemetry');
    assert.ok(item.payload.value_template.indexOf('tvActivity') !== -1);
  });
  var display = entities.filter(function (e) { return e.id === 'display_state'; })[0].payload;
  assert.strictEqual(display.device_class, 'enum');
  assert.deepEqual(display.options, ['On', 'Screen off', 'Screen Saver', 'Always Ready', 'Standby', 'Off', 'Starting up']);
  var states = require('../server/lib/names').POWER_STATES;
  Object.keys(states).forEach(function (raw) {
    var value = ha.tvActivityState({ powerState: { raw: raw } }, null).display_state;
    assert.strictEqual(value, states[raw].display);
    assert.ok(display.options.indexOf(value) !== -1);
  });
  assert.strictEqual(ha.tvActivityState({ powerState: { raw: 'FutureState' } }, null).display_state, null);

  var cleared = [];
  function published(player, disabled) {
    return ha.filterWithholds(ha.buildEntities({ pfx: 'lgtv', universalMediaPlayer: player }), {
      capabilities: { userEntities: { disabled: disabled } },
      publishFn: function (topic, value, retained) {
        if (value === '' && retained) cleared.push(topic);
      }
    }).map(function (e) { return e.id; });
  }
  var withPlayer = published(true, []);
  assert.ok(withPlayer.indexOf('media_player') !== -1);
  var withoutPlayer = published(false, []);
  var hiddenPlayer = published(true, ['media_player']);
  ['iptv_channel', 'iptv_programme'].forEach(function (id) {
    assert.strictEqual(withPlayer.indexOf(id), -1);
    assert.ok(cleared.indexOf('homeassistant/sensor/lg_tv/' + id + '/config') !== -1);
    assert.ok(withoutPlayer.indexOf(id) !== -1);
    assert.ok(hiddenPlayer.indexOf(id) !== -1);
  });
  assert.strictEqual(published(false, ['iptv_channel']).indexOf('iptv_channel'), -1);
})();

(function testTvChannels() {
  function ids(channels) {
    return ha.buildEntities({ pfx: 'lgtv', tvChannels: channels }).filter(function (e) { return /^channel(_|$)/.test(e.id); });
  }
  assert.strictEqual(ids().length, 0);
  assert.strictEqual(ids([]).length, 0, 'a TV without channels of its own gets none');
  var got = ids(['1 BBC One', '2 BBC Two']);
  assert.deepEqual(got.map(function (e) { return e.type + '.' + e.id; }), ['select.channel', 'button.channel_up', 'button.channel_down']);
  assert.deepEqual(got[0].payload.options, ['1 BBC One', '2 BBC Two']);
  assert.strictEqual(got[0].payload.command_topic, 'lgtv/command/tvChannel');
  assert.strictEqual(got[0].payload.value_template, undefined, 'the list is not in a template too');
  assert.deepEqual(got.slice(1).map(function (e) { return e.payload.command_topic + ' ' + e.payload.payload_press; }), ['lgtv/command/channel up', 'lgtv/command/channel down']);
})();

(function testUsbPower() {
  function got(on) { return ha.buildEntities({ pfx: 'lgtv', usbPower: on }).filter(function (e) { return e.id === 'usb_power'; }); }
  assert.strictEqual(got(false).length, 0, 'only where the TV has the switches');
  assert.strictEqual(got(true)[0].type, 'switch');
  assert.strictEqual(got(true)[0].payload.command_topic, 'lgtv/command/usbPower');
})();

// 1. Categories and catalog integrity
(function testCategoriesIntegrity() {
  assert.strictEqual(Array.isArray(ha.HA_CATEGORIES), true);
  assert.strictEqual(ha.HA_CATEGORIES.length >= 4, true);

  var catMap = {};
  ha.HA_CATEGORIES.forEach(function (c) {
    assert.strictEqual(typeof c.id, 'string');
    assert.strictEqual(typeof c.name, 'string');
    assert.strictEqual(typeof c.desc, 'string');
    catMap[c.id] = true;
  });

  // Core categories exist
  assert.strictEqual(catMap.controls, true);
  assert.strictEqual(catMap.system, true);
  assert.strictEqual(catMap.oled, true);
  assert.strictEqual(catMap.video, true);
  assert.strictEqual(catMap.diagnostics, true);

  // Every entity in HA_ENTITIES maps to a valid category
  ha.HA_ENTITIES.forEach(function (ent) {
    assert.strictEqual(!!catMap[ent.cat], true, 'Entity ' + ent.id + ' maps to unknown category: ' + ent.cat);
  });

  // ENTITY_CATEGORIES index matches known categories
  for (var key in ha.ENTITY_CATEGORIES) {
    var cat = ha.ENTITY_CATEGORIES[key];
    assert.strictEqual(!!catMap[cat], true, 'Category mapping ' + key + ' maps to unknown category: ' + cat);
  }

  // The extra LG settings categories start off, and their rows enable once on.
  var entryById = {};
  ha.LG_SETTING_ENTITIES.forEach(function (e) { entryById[e.id] = e; });
  ['picture_settings', 'sound_settings', 'input_settings', 'other_settings'].forEach(function (id) {
    var def = ha.HA_CATEGORIES.filter(function (c) { return c.id === id; })[0];
    assert.strictEqual(def && def.offByDefault, true, id + ' starts off');
    assert.ok(ha.HA_ENTITIES.some(function (e) { return e.cat === id; }), id + ' has entities');
  });
  ['contrast', 'support_atmos', 'deep_color', 'pointer_speed'].forEach(function (id) {
    assert.strictEqual(entryById[id] && entryById[id].enabled, true, id + ' is enabled when its category is on');
  });

  console.log('  ✓ Category definitions and entity catalogue are valid');
})();

// 2. buildEntities schema and structure
(function testBuildEntities() {
  var baseEntities = ha.buildEntities({
    pfx: 'home/tv',
    allowPower: false,
    installedApps: [
      { id: 'youtube', title: 'YouTube' },
      { id: 'netflix', title: 'Netflix' }
    ],
    pictureModes: [
      { value: 'cinema', label: 'Cinema' },
      { value: 'game', label: 'Game' }
    ]
  });

  assert.strictEqual(Array.isArray(baseEntities), true);
  assert.strictEqual(baseEntities.length > 50, true, 'Should build over 50 entities');

  var seenIds = {};
  baseEntities.forEach(function (e) {
    assert.strictEqual(typeof e.type, 'string', 'Entity type must be string: ' + JSON.stringify(e));
    assert.strictEqual(typeof e.id, 'string', 'Entity id must be string: ' + JSON.stringify(e));
    assert.strictEqual(typeof e.payload, 'object', 'Entity payload must be object: ' + e.id);
    assert.strictEqual(typeof e.payload.name, 'string', 'Entity name must be string: ' + e.id);

    var fullKey = e.type + '.' + e.id;
    assert.strictEqual(!seenIds[fullKey], true, 'Duplicate entity type.id: ' + fullKey);
    seenIds[fullKey] = true;

    // Verify entity category resolves
    var cat = ha.entityCategory(e);
    assert.strictEqual(typeof cat, 'string');
  });

  // Without allowPower, power control buttons must NOT be present
  assert.strictEqual(!seenIds['button.restart'], true);
  assert.strictEqual(!seenIds['button.power_off'], true);
  assert.strictEqual(!seenIds['button.power_on'], true);

  // With allowPower, power control buttons MUST be present
  var powerEntities = ha.buildEntities({
    pfx: 'home/tv',
    allowPower: true
  });
  var powerSeen = {};
  powerEntities.forEach(function (e) { powerSeen[e.type + '.' + e.id] = true; });
  assert.strictEqual(powerSeen['button.restart'], true);
  assert.strictEqual(powerSeen['button.power_off'], true);
  assert.strictEqual(powerSeen['button.power_on'], true);

  // Dynamic app select options
  var appEntity = null;
  baseEntities.forEach(function (e) { if (e.id === 'app') appEntity = e; });
  assert.strictEqual(!!appEntity, true);
  assert.strictEqual(Array.isArray(appEntity.payload.options), true);
  assert.strictEqual(appEntity.payload.options.indexOf('YouTube') !== -1, true);
  assert.strictEqual(appEntity.payload.options.indexOf('Netflix') !== -1, true);

  // Dynamic picture mode select options
  var picEntity = null;
  baseEntities.forEach(function (e) { if (e.id === 'picture_mode') picEntity = e; });
  assert.strictEqual(!!picEntity, true);
  assert.strictEqual(Array.isArray(picEntity.payload.options), true);
  assert.strictEqual(picEntity.payload.options.indexOf('Cinema') !== -1, true);
  assert.strictEqual(picEntity.payload.options.indexOf('Game') !== -1, true);

  // Volume service aliases must leave a single choice that sends LG's setting key.
  var outEntity = null;
  baseEntities.forEach(function (e) { if (e.id === 'sound_output') outEntity = e; });
  assert.strictEqual(outEntity.payload.options.filter(function (o) { return o === 'Bluetooth'; }).length, 1);
  assert.ok(outEntity.payload.command_template.indexOf('"Bluetooth":"bt_soundbar"') !== -1);
  var btOptions = outEntity.payload.options.filter(function (o) { return o === 'TV Speaker + Bluetooth'; });
  assert.strictEqual(btOptions.length, 1);
  assert.ok(outEntity.payload.command_template.indexOf('"TV Speaker + Bluetooth":"tv_speaker_bluetooth"') !== -1);

  console.log('  ✓ buildEntities generates unique, valid Home Assistant entities and dynamic options');
})();

// 3. filterWithholds capability filtering (OLED vs LCD, sensors, user configs)
(function testFilterWithholds() {
  function getEntities() {
    return ha.buildEntities({ pfx: 'test/tv', allowPower: true });
  }

  // OLED set
  var oledList = ha.filterWithholds(getEntities(), {
    capabilities: {
      isOled: true,
      hasMediaState: true,
      hasHdrStatus: true,
      socArch: 'aarch64',
      thermalPresent: true,
      emmcWearPresent: true,
      hasLightSensor: true,
      updateCheck: true,
      hasGpuClock: true,
      hasSoundFormat: true
    }
  });
  var oledIds = {};
  oledList.forEach(function (e) { oledIds[e.id] = true; });
  assert.strictEqual(oledIds.sound_format, true, 'a TV that reports its sound format gets the sensor');
  assert.strictEqual(oledIds.oled_screen_shift, true, 'OLED must retain oled_screen_shift');
  assert.strictEqual(oledIds.oled_logo_dimming, true, 'OLED must retain oled_logo_dimming');
  assert.strictEqual(oledIds.pixel_refresher_schedule, true, 'OLED must retain pixel_refresher_schedule');
  assert.strictEqual(oledIds.oled_gsr_stress_count, true, 'OLED must retain oled_gsr_stress_count');
  assert.strictEqual(!oledIds.panel_dimming, true, 'OLED must withhold panel_dimming');

  // LCD set (non-OLED)
  var lcdList = ha.filterWithholds(getEntities(), {
    capabilities: {
      isOled: false,
      hasMediaState: true,
      hasHdrStatus: true,
      socArch: 'armv7l',
      thermalPresent: true,
      emmcWearPresent: true,
      hasLightSensor: true,
      updateCheck: true,
      hasGpuClock: true
    }
  });
  var lcdIds = {};
  lcdList.forEach(function (e) { lcdIds[e.id] = true; });
  assert.strictEqual(!lcdIds.sound_format, true, 'a TV that has not reported its sound format (webOS 4) does not');
  assert.strictEqual(!lcdIds.oled_screen_shift, true, 'LCD must withhold oled_screen_shift');
  assert.strictEqual(!lcdIds.oled_logo_dimming, true, 'LCD must withhold oled_logo_dimming');
  assert.strictEqual(!lcdIds.pixel_refresher_schedule, true, 'LCD must withhold pixel_refresher_schedule');
  assert.strictEqual(!lcdIds.oled_gsr_stress_count, true, 'LCD must withhold oled_gsr_stress_count');
  assert.strictEqual(lcdIds.panel_dimming, true, 'LCD must retain panel_dimming');

  // Missing sensors
  var missingSensorsList = ha.filterWithholds(getEntities(), {
    capabilities: {
      isOled: true,
      thermalPresent: false,
      hasLightSensor: false,
      hasGpuClock: false
    }
  });
  var msIds = {};
  missingSensorsList.forEach(function (e) { msIds[e.id] = true; });
  assert.strictEqual(!msIds.soc_temperature, true, 'thermalPresent:false withholds soc_temperature');
  assert.strictEqual(!msIds.ambient_light, true, 'hasLightSensor:false withholds ambient_light');
  assert.strictEqual(!msIds.gpu_clock, true, 'hasGpuClock:false withholds gpu_clock');
  assert.strictEqual(msIds.on_timer && msIds.off_timer, true, 'timers not yet read keeps both timer switches');

  // Home Assistant warns about a sensor with a device class and no unit (#2342).
  getEntities().forEach(function (e) {
    if (e.type !== 'sensor' || !e.payload.device_class || /^(timestamp|enum|date)$/.test(e.payload.device_class)) return;
    assert.ok(e.payload.unit_of_measurement, e.id + ' has device class ' + e.payload.device_class + ' and needs a unit');
  });
  assert.strictEqual(getEntities().filter(function (e) { return e.id === 'ambient_light'; })[0].payload.unit_of_measurement, 'lx');

  // A TV with an On Timer and no Off Timer, once its settings have been read
  var timerIds = {};
  ha.filterWithholds(getEntities(), { capabilities: { isOled: true, hasOnTimer: true, hasOffTimer: false } })
    .forEach(function (e) { timerIds[e.id] = true; });
  assert.strictEqual(timerIds.on_timer, true, 'hasOnTimer:true keeps on_timer');
  assert.strictEqual(!timerIds.off_timer, true, 'hasOffTimer:false withholds off_timer');

  // An OLED without the GSR stress count service withholds the sensor once checked
  var gsrOffIds = {};
  ha.filterWithholds(getEntities(), { capabilities: { isOled: true, hasGsrStressCount: false } })
    .forEach(function (e) { gsrOffIds[e.id] = true; });
  assert.strictEqual(!gsrOffIds.oled_gsr_stress_count, true, 'hasGsrStressCount:false withholds oled_gsr_stress_count');
  var gsrOnIds = {};
  ha.filterWithholds(getEntities(), { capabilities: { isOled: true, hasGsrStressCount: true } })
    .forEach(function (e) { gsrOnIds[e.id] = true; });
  assert.strictEqual(gsrOnIds.oled_gsr_stress_count, true, 'hasGsrStressCount:true retains oled_gsr_stress_count');

  // User configuration withholding category or specific entity
  var userFiltered = ha.filterWithholds(getEntities(), {
    capabilities: {
      isOled: true,
      userEntities: {
        controls: false,
        disabled: ['cpu_load']
      }
    }
  });
  var ufIds = {};
  userFiltered.forEach(function (e) { ufIds[e.id] = true; });
  assert.strictEqual(!ufIds.volume, true, 'controls:false withholds volume');
  assert.strictEqual(!ufIds.mute, true, 'controls:false withholds mute');
  assert.strictEqual(!ufIds.cpu_load, true, 'disabled cpu_load withholds cpu_load');
  assert.strictEqual(ufIds.memory_usage, true, 'other categories remain untouched');

  // The additional LG settings categories stay off until turned on, and their
  // entities are not born disabled.
  var extraRows = [
    { id: 'contrast', type: 'number', value: 50, min: 0, max: 100 },
    { id: 'soundMode', type: 'choice', value: 'standard', choices: [{ value: 'standard', label: 'Standard' }] },
    { id: 'deepColor', type: 'choice', value: 'off', choices: [{ value: 'off', label: 'Off' }] },
    { id: 'pointerSpeed', type: 'choice', value: 'slow', choices: [{ value: 'slow', label: 'Slow' }] }
  ];
  var extra = ha.buildEntities({ pfx: 'lgtv', lgRows: extraRows });
  var extraPayload = {};
  extra.forEach(function (e) { extraPayload[e.id] = e.payload; });
  assert.strictEqual(extraPayload.contrast.enabled_by_default, undefined, 'a new settings entity is enabled once published');
  var offIds = ha.filterWithholds(extra, { capabilities: { userEntities: {} } }).map(function (e) { return e.id; });
  assert.strictEqual(offIds.indexOf('contrast'), -1, 'picture_settings off withholds contrast');
  assert.strictEqual(offIds.indexOf('deep_color'), -1, 'input_settings off withholds deep_color');
  assert.ok(offIds.indexOf('sound_mode') !== -1, 'an existing category stays on');
  var onIds = ha.filterWithholds(extra, { capabilities: { userEntities: { picture_settings: true } } }).map(function (e) { return e.id; });
  assert.ok(onIds.indexOf('contrast') !== -1, 'picture_settings on publishes contrast');
  assert.strictEqual(onIds.indexOf('deep_color'), -1, 'input_settings still off withholds deep_color');

  console.log('  ✓ filterWithholds properly respects panel capabilities, hardware sensors, and user preferences');
})();

// 4. Select state mapping and appNames
(function testMappingsAndAppNames() {
  // selectState template generation
  var tmpl = ha.selectState('value_json.sound.output', ['TV Speaker', 'HDMI ARC']);
  assert.strictEqual(tmpl, "{{ (value_json.sound.output) if (value_json.sound.output) in ['TV Speaker', 'HDMI ARC'] else 'None' }}");

  // Output mappings
  // appNames deduplication and collision resolution
  var apps = [
    { id: 'app.one', title: 'Media Player' },
    { id: 'app.two', title: 'Media Player' },
    { id: 'app.three', title: 'Browser' }
  ];
  var mapped = ha.appNames(apps);
  assert.strictEqual(mapped['app.three'], 'Browser');
  assert.notStrictEqual(mapped['app.one'], mapped['app.two'], 'Duplicate titles must be disambiguated');
  assert.strictEqual(mapped['app.one'].indexOf('Media Player') !== -1, true);
  assert.strictEqual(mapped['app.two'].indexOf('Media Player') !== -1, true);

  console.log('  ✓ selectState mappings and appNames collision handling function correctly');
})();

// LG's own settings: only the ones the TV has, niche ones disabled, selects
// with the TV's own options
(function testLgSettingEntities() {
  var ents = ha.buildEntities({ pfx: 'test/tv', lgRows: [
    { id: 'soundMode', type: 'choice', value: 'standard',
      choices: [{ value: 'standard', label: 'Standard' }, { value: 'movie', label: 'Cinema' }] },
    { id: 'audioBalance', type: 'number', value: 0, min: -50, max: 50 },
    { id: 'btSpeakerMode', type: 'switch', on: true },
    { id: 'eyeComfortMode', type: 'switch', on: false }
  ] });
  var by = {};
  ents.forEach(function (e) { by[e.id] = e; });
  assert.ok(by.sound_mode && by.balance && by.bluetooth_speaker_mode && by.reduce_blue_light);
  assert.strictEqual(by.game_genre, undefined, 'a setting the TV lacks is not published');
  assert.deepEqual(by.sound_mode.payload.options, ['Standard', 'Cinema']);
  assert.strictEqual(by.sound_mode.payload.command_topic, 'test/tv/command/lgs/soundMode');
  assert.strictEqual(by.sound_mode.payload.enabled_by_default, undefined);
  assert.strictEqual(by.reduce_blue_light.payload.enabled_by_default, undefined);
  assert.strictEqual(by.reduce_blue_light.payload.command_topic, 'test/tv/command/lgs/eyeComfortMode');
  assert.strictEqual(by.reduce_blue_light.payload.icon, 'mdi:eye-outline');
  assert.strictEqual(by.balance.payload.enabled_by_default, false);
  assert.strictEqual(by.balance.payload.entity_category, 'config');
  assert.strictEqual(by.balance.payload.min, -50);
  // A retained message from before the settings were published has no lgs.
  assert.ok(by.bluetooth_speaker_mode.payload.value_template.indexOf("(value_json.get('lgs') or {})") !== -1);
  assert.ok(by.reduce_blue_light.payload.value_template.indexOf("(value_json.get('lgs') or {})") !== -1);
  var none = ha.buildEntities({ pfx: 'test/tv' }).filter(function (e) { return e.id === 'sound_mode'; });
  assert.strictEqual(none.length, 0);
  console.log('  ✓ LG settings become entities only where the TV has them');
})();

// The blocker's switch turns on the tier that leaves the app store and
// updates working, and reads on for either tier
(function testAdBlocker() {
  var ab = ha.buildEntities({ pfx: 'test/tv' }).filter(function (e) { return e.id === 'ad_blocker'; })[0];
  assert.strictEqual(ab.payload.command_topic, 'test/tv/command/adblock');
  assert.strictEqual(ab.payload.payload_on, 'ads');
  assert.strictEqual(ab.payload.payload_off, 'off');
  assert.strictEqual(ab.payload.state_on, 'ON', 'the state is compared with ON, not with what is sent');
  console.log('  ✓ the ad blocker switch turns on Ads & telemetry, not Everything');
})();

// Power reads the status topic, so the "asleep" the will sets reads off, and a
// server that is gone ("offline") makes it unavailable. Settings and facts stay
// available while the TV sleeps, as they always did, and controls and live
// readings do not
(function testPowerFromStatus() {
  var all = ha.buildEntities({ pfx: 'test/tv', allowPower: true, isOled: true });
  all.forEach(function (e) { ha.withAvailability(e, 'test/tv/status'); });
  var byId = {};
  all.forEach(function (e) { byId[e.id] = e.payload; });
  assert.strictEqual(byId.power.state_topic, 'test/tv/status');
  assert.ok(byId.power.value_template.indexOf('"ON" if value == "online"') !== -1, 'off and asleep both read off');
  assert.ok(byId.power.availability_template.indexOf("value == 'offline'") !== -1, 'unavailable only for a server that is gone');
  assert.ok(byId.oled_panel_hours.availability_template.indexOf("value == 'offline'") !== -1, 'a fact stays available asleep');
  ['power_off', 'soc_temperature'].forEach(function (id) {
    assert.ok(byId[id].availability_template.indexOf("['online', 'off']") !== -1, id + ' is unavailable asleep');
  });
  console.log('  \u2713 Power reads the status topic, and the other entities keep their availability');
})();

// Every discovery config has one form of availability: Home Assistant
// rejects a config with an availability list and availability_topic together,
// which left volume, mute and the volume buttons uncreated (#437)
(function testAvailabilityOneForm() {
  var all = ha.buildEntities({ pfx: 'test/tv', allowPower: true, isOled: true });
  all.forEach(function (e) { ha.withAvailability(e, 'test/tv/status'); });
  all.forEach(function (e) {
    var c = e.payload;
    assert.ok(!(c.availability && c.availability_topic), e.id + ' has both forms of availability');
  });
  var byId = {};
  all.forEach(function (e) { byId[e.id] = e.payload; });
  ['volume', 'mute', 'volume_up', 'volume_down'].forEach(function (id) {
    var a = byId[id].availability;
    assert.strictEqual(a.length, 2, id + ': the status check and its own, once each');
    assert.strictEqual(a[0].topic, 'test/tv/status');
    assert.strictEqual(a[1].topic, 'test/tv/telemetry');
    assert.strictEqual(byId[id].availability_mode, 'all');
  });
  assert.strictEqual(byId.volume.json_attributes_topic, 'test/tv/telemetry');
  assert.strictEqual(byId.volume.json_attributes_template, '{{ {"volume_level": value_json.get(\'volume\') / 100 if value_json.get(\'volume\') is number else none} | tojson }}');
  assert.strictEqual(byId.input_source.availability_topic, 'test/tv/status', 'the rest keep the flat form');
  assert.strictEqual(byId.input_source.payload_available, 'online');
  console.log('  ✓ no discovery config has both forms of availability, and volume needs both checks');
})();

// PicCap's switch, only while PicCap answers
(function testPiccap() {
  var on = ha.buildEntities({ pfx: 'test/tv', piccap: true }).filter(function (e) { return e.id === 'piccap'; });
  assert.strictEqual(on.length, 1);
  assert.strictEqual(on[0].type, 'switch');
  assert.strictEqual(on[0].payload.command_topic, 'test/tv/command/piccap/power');
  assert.strictEqual(on[0].payload.state_topic, 'test/tv/state/piccap/power');
  assert.strictEqual(on[0].payload.payload_on, 'ON');
  assert.ok(ha.HA_ENTITIES.some(function (e) { return e.id === 'piccap' && e.cat === 'controls'; }), 'listed under Controls & Media, so it can be switched off');
  var kept = ha.filterWithholds(on, { capabilities: { hasRemoteInfo: true, hasPnwash: true, hasCell: true, hasHdmiProc: true, userEntities: { diagnostics: false } } });
  assert.strictEqual(kept.length, 1, 'filed under Controls, not Diagnostics');
  assert.strictEqual(ha.buildEntities({ pfx: 'test/tv' }).filter(function (e) { return e.id === 'piccap'; }).length, 0);
  console.log('  ✓ PicCap Capture is a switch only while PicCap answers');
})();

// Picture profiles by name, only while there are any
(function testPictureProfiles() {
  function select(profiles) {
    return ha.buildEntities({ pfx: 'test/tv', pictureProfiles: profiles }).filter(function (e) { return e.id === 'picture_profile'; });
  }
  var on = select([{ id: 'p1', called: 'Day' }, { id: 'p3', called: 'Late "film"' }]);
  assert.strictEqual(on.length, 1);
  assert.deepEqual(on[0].payload.options, ['Day', 'Late "film"']);
  assert.strictEqual(on[0].payload.command_topic, 'test/tv/command/picture_profile');
  assert.ok(on[0].payload.command_template.indexOf(JSON.stringify({ 'Day': 'p1', 'Late "film"': 'p3' })) !== -1, 'a name is sent as its id');
  assert.ok(on[0].payload.value_template.indexOf('value_json.get("picture_profile")') !== -1);
  assert.strictEqual(select([]).length, 0);
  assert.strictEqual(select(undefined).length, 0);
  assert.ok(ha.HA_ENTITIES.some(function (e) { return e.id === 'picture_profile' && e.cat === 'controls'; }));
  console.log('  ✓ Picture Profile lists the saved profiles, and is there only with one');
})();

// OLED Light as a slider, and the remote's D-pad as buttons
(function testBacklightAndRemote() {
  var by = {};
  ha.buildEntities({ pfx: 'test/tv', isOled: true }).forEach(function (e) { by[e.type + '.' + e.id] = e; });
  var light = by['number.oled_light'];
  assert.ok(light && !by['sensor.oled_light'], 'a number, no longer a sensor');
  assert.strictEqual(light.payload.name, 'OLED Light');
  assert.strictEqual(light.payload.command_topic, 'test/tv/command/backlight');
  assert.strictEqual(light.payload.state_topic, 'test/tv/state/picture/backlight', 'the live topic, not telemetry');
  assert.strictEqual(light.payload.min, 0);
  assert.strictEqual(light.payload.max, 100);
  assert.ok(ha.RETIRED_ENTITIES.some(function (r) { return r.type === 'sensor' && r.id === 'oled_light'; }), 'the old sensor is cleared');
  var lcd = ha.buildEntities({ pfx: 'test/tv', isOled: false }).filter(function (e) { return e.id === 'oled_light'; })[0];
  assert.strictEqual(lcd.payload.name, 'Backlight', 'named as LG names it on an LCD');
  ['up', 'down', 'left', 'right', 'ok', 'back', 'home'].forEach(function (k) {
    var b = by['button.remote_' + k];
    assert.ok(b, k);
    assert.strictEqual(b.payload.command_topic, 'test/tv/command/rcu');
    assert.strictEqual(b.payload.payload_press, k);
    assert.ok(ha.HA_ENTITIES.some(function (e) { return e.id === 'remote_' + k && e.cat === 'controls'; }));
  });
  [['rewind', 'rewind', 'mdi:rewind'], ['fast_forward', 'fastForward', 'mdi:fast-forward']].forEach(function (m) {
    var b = by['button.' + m[0]];
    assert.ok(b, m[0]);
    assert.strictEqual(b.payload.command_topic, 'test/tv/command/playback');
    assert.strictEqual(b.payload.payload_press, m[1]);
    assert.strictEqual(b.payload.icon, m[2]);
    assert.ok(require('../server/lib/controls').RCU_KEY_CODES[m[1]], 'controls knows ' + m[1]);
    assert.ok(ha.HA_ENTITIES.some(function (e) { return e.id === m[0] && e.type === 'button' && e.cat === 'controls'; }));
  });
  var text = by['text.keyboard_text'];
  assert.ok(text, 'Keyboard Text');
  assert.strictEqual(text.payload.command_topic, 'test/tv/command/keyboardText');
  assert.strictEqual(text.payload.mode, 'text');
  assert.ok(text.payload.state_topic, 'a state topic, so Home Assistant never keeps the typed text as the state');
  assert.strictEqual(text.payload.value_template, "{{ '' }}", 'the state is always empty');
  assert.strictEqual(text.payload.max, require('../server/lib/controls').KEYBOARD_TEXT_MAX, 'the length controls keeps');
  [['keyboard_enter', 'enter'], ['keyboard_backspace', 'backspace']].forEach(function (m) {
    var b = by['button.' + m[0]];
    assert.ok(b, m[0]);
    assert.strictEqual(b.payload.command_topic, 'test/tv/command/keyboardKey');
    assert.strictEqual(b.payload.payload_press, m[1]);
  });
  ['keyboard_text', 'keyboard_enter', 'keyboard_backspace'].forEach(function (id) {
    assert.ok(ha.HA_ENTITIES.some(function (e) { return e.id === id && e.cat === 'controls'; }), id);
  });
  console.log('  ✓ OLED Light is a slider on the live topic, and the D-pad, Back, Home, Rewind, Fast Forward and keyboard are controls');
})();

// LG's PHY error count is no longer published, and Home Assistant is told to
// drop the entity it had
(function testNoHdmiErrorCount() {
  var ents = ha.buildEntities({ pfx: 'test/tv' });
  assert.ok(!ents.some(function (e) { return e.id === 'hdmi_cable_errors'; }));
  assert.ok(ha.RETIRED_ENTITIES.some(function (r) { return r.type === 'sensor' && r.id === 'hdmi_cable_errors'; }));
  console.log('  ✓ the HDMI error count is retired');
})();

// defaultEntityId provides valid Home Assistant entity IDs, slugifying device IDs
(function testDefaultEntityId() {
  assert.strictEqual(ha.defaultEntityId('switch', 'lg_c9', 'mute'), 'switch.lg_c9_mute');
  assert.strictEqual(ha.defaultEntityId('sensor', 'lg_b8_tv', 'soc_temperature'), 'sensor.lg_b8_tv_soc_temperature');
  // Hyphens, uppercase, and spaces are sanitized to underscores
  assert.strictEqual(ha.defaultEntityId('switch', 'LG-C9', 'on_timer'), 'switch.lg_c9_on_timer');
  assert.strictEqual(ha.defaultEntityId('sensor', 'Living Room TV', 'active_app'), 'sensor.living_room_tv_active_app');
  var activeApp = ha.buildEntities({ pfx: 'test/tv' }).filter(function (e) { return e.id === 'active_app'; })[0];
  assert.strictEqual(activeApp.payload.json_attributes_topic, 'test/tv/state/application/remote', 'routing arrives without waiting for telemetry');
  assert.strictEqual(activeApp.payload.json_attributes_template, '{{ value_json | tojson }}');
  var launch = ha.buildEntities({ pfx: 'test/tv', installedApps: [{ id: 'netflix', title: 'Netflix' }, { id: 'com.example.player', title: 'Example Player' }] })
    .filter(function (e) { return e.id === 'app'; })[0];
  var ids = JSON.parse(launch.payload.json_attributes_template.replace(/^\{\{ | \| tojson \}\}$/g, '')).app_ids;
  assert.strictEqual(ids['Example Player'], 'com.example.player', 'each launchable title carries its app id');
  assert.strictEqual(ids.Netflix, 'netflix');
  assert.strictEqual(ids.Settings, 'com.palm.app.settings', 'LG Settings is launchable from the select');
  assert.ok(launch.payload.options.indexOf('Settings') >= 0);
  assert.strictEqual(ha.defaultEntityId('button', '__LG_TV__', 'restart'), 'button.lg_tv_restart');
  // Empty or missing device id produces domain.item_id
  assert.strictEqual(ha.defaultEntityId('number', '', 'volume'), 'number.volume');
  assert.strictEqual(ha.defaultEntityId('select', null, 'sound_output'), 'select.sound_output');
  console.log('  ✓ defaultEntityId generates valid, sanitized Home Assistant entity IDs');
})();

// The Launch App select's icons and colours, for a launcher showing tiles
(function testLaunchAppIconsAndColors() {
  function launchAttrs(opts) {
    opts.pfx = 'test/tv';
    var launch = ha.buildEntities(opts).filter(function (e) { return e.id === 'app'; })[0];
    var tpl = launch.payload.json_attributes_template;
    assert.ok(/^\{\{ \{.*\} \| tojson \}\}$/.test(tpl), 'a dict literal piped through tojson');
    return JSON.parse(tpl.replace(/^\{\{ | \| tojson \}\}$/g, ''));
  }
  var apps = [
    { id: 'netflix', title: 'Netflix', iconColor: '#E50914' },
    { id: 'youtube.leanback.v4', title: 'YouTube', iconColor: '#fff' },
    { id: 'bad.colour', title: 'Bad', iconColor: 'red' },
    { id: 'no.colour', title: 'None' }
  ];

  var off = launchAttrs({ installedApps: apps });
  assert.strictEqual('app_icons' in off, false, 'no icons while the icon server is off or the address unknown');
  assert.ok(off.app_ids.Netflix, 'app_ids stays');

  var on = launchAttrs({ installedApps: apps, iconBaseUrl: 'http://192.168.1.131:8082/icons/' });
  assert.strictEqual(on.app_icons.netflix, 'http://192.168.1.131:8082/icons/netflix.png');
  assert.strictEqual(on.app_icons['youtube.leanback.v4'], 'http://192.168.1.131:8082/icons/youtube.leanback.v4.png');
  assert.strictEqual(on.app_icons['com.palm.app.settings'], 'http://192.168.1.131:8082/icons/com.palm.app.settings.png');
  console.log('  ✓ app_icons is published only with the icon server listening and the TV\'s address known');

  assert.deepEqual(on.app_colors, { netflix: '#e50914', 'youtube.leanback.v4': '#ffffff' });
  var plain = launchAttrs({ installedApps: [{ id: 'no.colour', title: 'None' }] });
  assert.strictEqual('app_colors' in plain, false, 'no app_colors when no app has a valid colour');
  console.log('  ✓ app_colors carries only valid hex colours, as #rrggbb');
})();

// A field missing from the telemetry is logged by Home Assistant each time a
// template reads it (#761), so every read goes through get().
(function testTemplatesReadSafely() {
  var ents = ha.buildEntities({ allowControl: true, allowPower: true, isOled: true,
    installedApps: [{ id: 'netflix', title: 'Netflix' }] });
  var unsafe = [];
  JSON.stringify(ents, function (k, v) {
    if (typeof v === 'string' && /template$/.test(k) && /value_json\.(?!get\()/.test(v)) unsafe.push(k + ': ' + v);
    return v;
  });
  assert.deepEqual(unsafe, [], 'a template reads value_json.<field> directly');
  assert.strictEqual(ha.safeFields('{{ value_json.a.b }}'), "{{ (value_json.get('a') or {}).get('b') }}");
  assert.strictEqual(ha.safeFields('{{ value_json.get("x") }}'), '{{ value_json.get("x") }}', 'get() is left');
  assert.strictEqual(ha.safeFields('{{ value_json.a.get("b") }}'), "{{ (value_json.get('a') or {}).get(\"b\") }}");
  var retired = ha.RETIRED_ENTITIES.map(function (e) { return e.type + '.' + e.id; });
  assert.ok(retired.indexOf('sensor.soc_current') !== -1 && retired.indexOf('binary_sensor.standby_stuck') !== -1);
  console.log('  ✓ every template reads telemetry fields with get(), and the removed SoC current and standby sensors are cleared');
})();

// Input Source names its HDMI inputs as the TV's settings do, as the Active
// App sensor shows them, and still sends the port's key
(function testInputSourceNames() {
  function inputSource(opts) {
    opts.pfx = 'test/tv';
    return ha.buildEntities(opts).filter(function (e) { return e.id === 'input_source'; })[0];
  }

  var plain = inputSource({});
  assert.deepEqual(plain.payload.options, ['HDMI 1', 'HDMI 2', 'HDMI 3', 'HDMI 4', 'Live TV']);
  assert.ok(plain.payload.command_template.indexOf('"HDMI 2":"hdmi2"') !== -1);

  var named = inputSource({ inputNames: {
    hdmi1: 'HDMI 1',              // the built-in name, not repeated as a title
    hdmi2: 'Apple TV',            // a name the TV's settings give it
    hdmi3: 'Apple TV',            // two inputs sharing one name stay distinct
    hdmi4: 'hdmi4'                // an id rather than a name is no name
  } });
  assert.deepEqual(named.payload.options, ['HDMI 1', 'Apple TV (HDMI2)', 'Apple TV (HDMI3)', 'HDMI 4', 'Live TV']);
  assert.ok(named.payload.command_template.indexOf('"Apple TV (HDMI2)":"hdmi2"') !== -1);
  assert.ok(named.payload.value_template.indexOf('"hdmi3":"Apple TV (HDMI3)"') !== -1);
  assert.deepEqual(ha.inputSourceNames({ hdmi2: 'Apple TV' }).hdmi2, 'Apple TV (HDMI2)');
  assert.deepEqual(ha.inputSourceNames({}).hdmi2, 'HDMI 2');
  // input_ids: each option's input, the same whatever the TV calls it.
  var attrs = named.payload.json_attributes_template;
  assert.strictEqual(named.payload.json_attributes_topic, 'test/tv/telemetry');
  assert.ok(attrs.indexOf('"input_ids":{"HDMI 1":"hdmi1","Apple TV (HDMI2)":"hdmi2","Apple TV (HDMI3)":"hdmi3","HDMI 4":"hdmi4","Live TV":"livetv"}') !== -1, attrs);
  assert.ok(plain.payload.json_attributes_template.indexOf('"HDMI 2":"hdmi2"') !== -1);
  // The state is the input just chosen while the TV switches, else what it reports.
  assert.ok(named.payload.value_template.indexOf("(value_json.get('input_source') or value_json.get('app'))") !== -1, named.payload.value_template);
  console.log('  ✓ Input Source shows the names the TV gives its inputs, sends the port key, lists input_ids, and holds a chosen input');
})();

(function () {
  var pub = { app: 'home', app_id: 'com.webos.app.home', app_name: 'Home', media: { state: 'playing' }, lgs: { soundMode: 'standard' } };
  var idle = ha.mediaPlayerState(pub, '');
  assert.strictEqual(idle.media_title, null);
  assert.strictEqual(idle.media_channel, null);
  var live = ha.mediaPlayerState(pub, 'http://tv:8082/icons/', { id: 'p1:ab', name: 'TVP 1', logoUrl: 'http://tv:8082/logos/p1/0123456789abcdef' });
  assert.strictEqual(live.media_title, 'TVP 1');
  assert.strictEqual(live.media_channel, 'TVP 1');
  assert.strictEqual(live.state, 'playing');
  assert.strictEqual(live.source, 'IPTV');
  assert.strictEqual(live.sound_mode_list, 'channels');
  assert.strictEqual(live.sound_mode, 'p1:ab', 'the current channel, for the selector');
  assert.strictEqual(idle.sound_mode_list, null);
  assert.strictEqual(live.sound_mode_current, 'standard', 'the sound mode in use, for the second line');
  assert.strictEqual(idle.sound_mode, 'standard');
  assert.strictEqual(live.pausable, false, 'no pausing without the live TV pause setting');
  assert.strictEqual(ha.mediaPlayerState(pub, '', { name: 'TVP 1', pausable: true }).pausable, true);
  assert.strictEqual(idle.pausable, null, 'nothing to say without a channel');
  assert.strictEqual(live.stoppable, false, 'IPTV has no stop');
  assert.strictEqual(idle.stoppable, null);
  assert.strictEqual(live.app_name, 'IPTV');
  assert.strictEqual(idle.source, 'home', 'the app, when no channel plays');
  assert.strictEqual(live.media_image_url, 'http://tv:8082/logos/p1/0123456789abcdef');
  ['media_content_type', 'media_series_title', 'media_duration', 'media_position', 'media_position_updated_at'].forEach(function (k) {
    assert.ok(Object.prototype.hasOwnProperty.call(live, k) && live[k] === null, k + ' is sent as null without a programme, so none is left from the last channel');
  });
  var start = new Date(2026, 10, 13, 20, 15).getTime(), end = new Date(2026, 10, 13, 21, 5).getTime();
  var show = ha.mediaPlayerState(pub, '', { name: 'TVP 1', logoUrl: null, at: start + 600000, programme: { title: 'Wiadomosci', start: start, end: end } });
  assert.strictEqual(show.media_content_type, 'tvshow');
  assert.strictEqual(show.media_series_title, 'Wiadomosci (20:15-21:05)');
  assert.strictEqual(show.media_duration, 3000);
  assert.strictEqual(show.media_position, 600);
  assert.strictEqual(show.media_position_updated_at, Math.round((start + 600000) / 1000));
  assert.strictEqual(ha.mediaPlayerState(pub, 'http://tv:8082/icons/', { name: 'TVP 1', logoUrl: null }).media_image_url, 'http://tv:8082/icons/com.webos.app.home.png');
  console.log('  ✓ The media player state carries the IPTV channel as its title, and none without one');
})();

(function () {
  function player(channels) {
    var list = ha.buildEntities({ pfx: 'test/tv', universalMediaPlayer: true, channels: channels });
    return list.filter(function (e) { return e.type === 'media_player'; })[0].payload;
  }
  var without = player([]);
  assert.strictEqual(without.commands.play_media, undefined, 'no play_media without channels');
  assert.deepEqual(without.browse.map(function (f) { return f.type; }), ['source', 'app']);
  assert.deepEqual([without.commands.next, without.commands.previous], [{ key: 'channel', value: 'up' }, { key: 'channel', value: 'down' }]);
  var withList = player([{ id: 'p1:ab', name: 'TVP 1', image: 'http://tv:8082/logos/p1/0123456789abcdef' }]);
  assert.deepEqual(withList.commands.play_media, { key: 'playMedia' });
  var folder = withList.browse[withList.browse.length - 1];
  assert.strictEqual(folder.type, 'channel');
  assert.strictEqual(folder.name, 'Channels');
  assert.strictEqual(folder.items[0].id, 'p1:ab');
  console.log('  ✓ the media browser lists the channels, picked through play_media, and next and previous change the channel');
})();

(function () {
  var withRow = ha.buildEntities({
    pfx: 'test/tv', universalMediaPlayer: true,
    lgRows: [{ id: 'soundMode', type: 'choice', choices: [
      { value: 'standard', label: 'Standard' },
      { value: 'movie', label: 'Cinema' }
    ] }]
  }).filter(function (e) { return e.type === 'media_player'; })[0].payload;
  assert.deepEqual(withRow.commands.sound_mode, { key: 'soundMode' });
  assert.deepEqual(withRow.sound_modes, [{ id: 'standard', name: 'Standard' }, { id: 'movie', name: 'Cinema' }]);
  var withoutRow = ha.buildEntities({ pfx: 'test/tv', universalMediaPlayer: true }).filter(function (e) { return e.type === 'media_player'; })[0].payload;
  assert.deepEqual(withoutRow.sound_modes, [], 'no Sound Mode row on the TV means no list to offer');
  console.log('  ✓ the Sound Mode selector lists the TV\'s own sound mode row');
})();

// IPTV is one more source of the card where there is a lineup, and opens
// its guide on Glasshouse Home through its own key, as a channel opens through play_media
(function () {
  function sources(channels) {
    return ha.buildEntities({ pfx: 'test/tv', universalMediaPlayer: true, channels: channels })
      .filter(function (e) { return e.type === 'media_player'; })[0].payload.sources;
  }
  assert.ok(!sources([]).some(function (s) { return s.name === 'IPTV'; }), 'no IPTV source without a lineup');
  var iptv = sources([{ id: 'p1:ab', name: 'TVP 1' }]).filter(function (s) { return s.name === 'IPTV'; });
  assert.deepEqual(iptv, [{ id: 'iptv', name: 'IPTV', key: 'openInternetTv' }]);
  var withApp = ha.buildEntities({ pfx: 'test/tv', universalMediaPlayer: true, channels: [{ id: 'p1:ab', name: 'TVP 1' }],
    installedApps: [{ id: 'netflix', title: 'Netflix' }, { id: 'com.tvweb.iptv', title: 'Glasshouse IPTV' }] })
    .filter(function (e) { return e.type === 'media_player'; })[0].payload.sources;
  assert.ok(withApp.some(function (s) { return s.name === 'Netflix'; }));
  assert.ok(!withApp.some(function (s) { return s.id === 'com.tvweb.iptv' || s.name === 'Glasshouse IPTV'; }),
    'Glasshouse IPTV is the IPTV source, not a second one');
  console.log('  ✓ IPTV is a source of the media player where there is an IPTV lineup');
})();

// IPTV in front with no channel on, its guide open: the source is IPTV and
// the selector lists the channels, with none picked
(function () {
  var pub = { app: 'com.webos.app.home', lgs: { soundMode: 'standard' } };
  var guideOpen = ha.mediaPlayerState(pub, '', { id: null, name: null, logoUrl: null, programme: null, at: 0, pausable: false });
  assert.strictEqual(guideOpen.source, 'IPTV');
  assert.strictEqual(guideOpen.sound_mode_list, 'channels');
  assert.strictEqual(guideOpen.sound_mode, null, 'no channel is picked');
  assert.strictEqual(guideOpen.sound_mode_current, 'standard');
  assert.strictEqual(guideOpen.media_title, null);
  assert.strictEqual(ha.mediaPlayerState(pub, '', null).sound_mode_list, null);
  console.log('  \u2713 with the guide open, IPTV is the source and the selector lists the channels');
})();

// The integration reads availability payloads literally: off and asleep must
// both be readings it takes as unreachable, so the card shows off at once
(function () {
  var item = ha.buildEntities({ pfx: 'test/tv', universalMediaPlayer: true })
    .filter(function (e) { return e.type === 'media_player'; })[0];
  var conf = ha.withAvailability(item, 'test/tv/status');
  assert.strictEqual(conf.availability_topic, 'test/tv/status');
  assert.strictEqual(conf.payload_available, 'online');
  assert.deepEqual(conf.payload_not_available, ['off', 'asleep', 'offline']);
  assert.strictEqual(conf.availability_template, undefined, 'the integration has no template support');
  assert.strictEqual(conf.availability, undefined);
  console.log('  ✓ the media player reads off and asleep as not available, and online as available');
})();

// Building discovery entities reads the screen saver catalog once rather than
// rescanning per RENAMED entry.
(function testSingleScreensaverCatalogRead() {
  var screensavers = require('../server/lib/screensavers');
  var origCatalog = screensavers.catalog;
  var calls = 0;
  screensavers.catalog = function () {
    calls++;
    return origCatalog.apply(screensavers, arguments);
  };
  try {
    ha.buildEntities({ pfx: 'test/tv', allowControl: true });
    assert.strictEqual(calls, 1, 'buildEntities reads screensavers.catalog() once');
  } finally {
    screensavers.catalog = origCatalog;
  }
  console.log('  ✓ buildEntities scans the screen saver catalog only once');
})();

// Volume up, Volume down and Mute key presses are named in the Remote Button
// event entity's discovery, so Home Assistant accepts them as event types.
(function testRemoteButtonVolumeEvents() {
  var item = ha.buildEntities({ pfx: 'lgtv' }).filter(function (e) {
    return e.type === 'event' && e.id === 'remote_button';
  })[0];
  assert.ok(item, 'the Remote Button event entity exists');
  assert.strictEqual(item.payload.state_topic, 'lgtv/events/button');
  ['volume_up', 'volume_down', 'mute'].forEach(function (name) {
    assert.ok(item.payload.event_types.indexOf(name) !== -1, name + ' is in event_types');
  });
  console.log('  ✓ Volume up, Volume down and Mute are Remote Button event types');
})();

console.log('ALL test-ha.js assertions passed!\n');

