/*
 * Home Assistant discovery entities, catalogue, category grouping,
 * and discovery filtering for Node 0.12+ (strict ES5).
 */

var msg = require('./say').msg;

// Screen saver names come from the registry, so a new one reaches Home
// Assistant without a second list to keep in step (Bokeh was missed once).
var screensavers = require('./screensavers');
var remotebuttons = require('./remotebuttons');
var remoteKeys = require('./remotekeys');
var askQuestion = require('./ask');
var haCamera = require('./hacamera');
var topics = require('./topics');
var names = require('./names');
var hexColor = require('./util').hexColor;
var APP_ID_RE = require('./iconserver').APP_ID_RE;
// The screen savers that can be picked, as Home Assistant's select names them:
// [id, name] pairs, a name made unique with its id where two are the same.
function ssChoices() {
  var seen = {};
  var all = screensavers.catalog();
  var list = all.filter(function (e) { return !e.problem; });
  if (screensavers.RANDOM) list.splice(1, 0, screensavers.RANDOM);
  return list.map(function (e) {
    var name = seen[e.label] ? e.label + ' (' + e.id + ')' : e.label;
    seen[name] = true;
    return [e.id, name];
  }).concat(renamedChoices(all));
}
/*
 * A screen saver now one of another's options stays in the list under its old
 * name, so an automation that picks it still works. It is sent by its old id,
 * which the server takes as the other with that option, and is shown while
 * that option is in use.
 */
function renamedChoices(all) {
  var out = [];
  var list = all || screensavers.catalog();
  Object.keys(screensavers.RENAMED).forEach(function (id) {
    var r = screensavers.RENAMED[id], to = list.filter(function (e) { return e.id === r.mode && !e.problem; })[0];
    if (to) out.push([id, r.label, r.mode + '/' + r.choice]);
  });
  return out;
}
// The name to show for what the TV reports: the mode, or the mode and option.
function ssStateTemplate(choices) {
  var m = {};
  choices.forEach(function (c) { m[c[2] || c[0]] = c[1]; });
  return '{% set m = ' + JSON.stringify(m) + ' %}' +
    '{{ m.get(value_json.screensaverMode ~ "/" ~ (value_json.screensaverChoice or ""), m.get(value_json.screensaverMode, "LG default")) }}';
}
function ssMap(choices, byLabel) {
  var m = {};
  choices.forEach(function (c) { if (byLabel) m[c[1]] = c[0]; else m[c[0]] = c[1]; });
  return m;
}

// Logo dimming's names both ways, for a select that shows names and sends ids.
var logoDimmingIds = {};
var logoDimmingNames = Object.keys(names.LOGO_DIMMING).map(function (id) {
  logoDimmingIds[names.LOGO_DIMMING[id]] = id;
  return names.LOGO_DIMMING[id];
});

function picModeNames(ids) {
  var byId = {};
  for (var i = 0; i < ids.length; i++) byId[ids[i]] = names.pictureMode(ids[i]).display;
  return byId;
}

var HA_CATEGORIES = [
  { id: 'controls', name: msg('srv.ha.cat.controls', 'Controls & Media'), desc: msg('srv.ha.cat.controls.desc', 'Power, volume, mute, playback buttons, apps, and input sources.') },
  { id: 'oled', name: msg('srv.ha.cat.oled', 'OLED Care'), desc: msg('srv.ha.cat.oled.desc', 'Panel on-time, pixel refresher countdowns, and burn-in protections.') },
  { id: 'video', name: msg('srv.ha.cat.video', 'Video & HDMI Signal'), desc: msg('srv.ha.cat.video.desc', 'Active picture mode, dynamic range, refresh rate, VRR, ALLM, and link mode.') },
  { id: 'system', name: msg('srv.ha.cat.system', 'System & Telemetry'), desc: msg('srv.ha.cat.system.desc', 'CPU, RAM, swap, SoC temperature, network rates, and storage health.') },
  { id: 'diagnostics', name: msg('srv.ha.cat.diagnostics', 'Diagnostics & Settings'), desc: msg('srv.ha.cat.diagnostics.desc', 'Remote battery, audio format, standby LED, sleep timer, and ad blocker.') },
  // The TV's other settings, off unless switched on under What Home Assistant gets:
  // each would add dozens of entities to the device. offByDefault keeps them out
  // until the owner turns the category on.
  { id: 'picture_settings', offByDefault: true, name: msg('srv.ha.cat.pictureSettings', 'Picture settings'), desc: msg('srv.ha.cat.pictureSettings.desc', 'Advanced picture controls: brightness, colour, clarity, motion, white balance and colour management. Off by default.') },
  { id: 'sound_settings', offByDefault: true, name: msg('srv.ha.cat.soundSettings', 'Sound settings'), desc: msg('srv.ha.cat.soundSettings.desc', 'Advanced sound controls: installation type, audio priority, AV sync and sound sharing options. Off by default.') },
  { id: 'input_settings', offByDefault: true, name: msg('srv.ha.cat.inputSettings', 'Input settings'), desc: msg('srv.ha.cat.inputSettings.desc', 'Each HDMI input\'s audio format, and HDMI Deep Colour for the input on screen. Off by default.') },
  { id: 'other_settings', offByDefault: true, name: msg('srv.ha.cat.otherSettings', 'Other settings'), desc: msg('srv.ha.cat.otherSettings.desc', 'Magic Remote pointer speed and size, and the TV\'s debug and fault log uploads. Off by default.') }
];

var HA_ENTITIES = [
  // Controls & Media
  { id: 'display_panel', type: 'switch', name: 'Display Panel', cat: 'controls' },
  { id: 'mute', type: 'switch', name: 'Mute', cat: 'controls' },
  { id: 'volume', type: 'number', name: 'Volume', cat: 'controls' },
  { id: 'input_source', type: 'select', name: 'Input Source', cat: 'controls' },
  { id: 'channel', type: 'select', name: 'Channel', cat: 'controls' },
  { id: 'channel_up', type: 'button', name: 'Channel Up', cat: 'controls' },
  { id: 'channel_down', type: 'button', name: 'Channel Down', cat: 'controls' },
  { id: 'usb_power', type: 'switch', name: 'USB Power', cat: 'controls' },
  { id: 'piccap', type: 'switch', name: 'PicCap Capture', cat: 'controls' },
  { id: 'huesync', type: 'switch', name: 'Hue Sync', cat: 'controls' },
  { id: 'huesync_brightness', type: 'number', name: 'Hue Sync Brightness', cat: 'controls' },
  { id: 'huesync_intensity', type: 'select', name: 'Hue Sync Intensity', cat: 'controls' },
  { id: 'huesync_sync_mode', type: 'select', name: 'Hue Sync Synchronization mode', cat: 'controls' },
  { id: 'huesync_current_ec', type: 'select', name: 'Hue Sync Entertainment area', cat: 'controls' },
  { id: 'huesync_background_lightning_video', type: 'switch', name: 'Hue Sync Background light (video)', cat: 'controls' },
  { id: 'huesync_background_lightning_games', type: 'switch', name: 'Hue Sync Background light (game)', cat: 'controls' },
  { id: 'huesync_auto_start', type: 'switch', name: 'Hue Sync Automatic start', cat: 'controls' },
  { id: 'huesync_auto_start_notification', type: 'switch', name: 'Hue Sync Automatic start notification', cat: 'controls' },
  { id: 'screen_notification', type: 'text', name: 'Screen Notification', cat: 'controls' },
  // Written to, never read back: an automation pushes a JSON string
  // ({"condition":"partlycloudy","temp":14.2}) and Glasshouse Home shows it
  // as the weather badge next to the clock. See docs/dashboard/home.md.
  { id: 'weather', type: 'text', name: 'Weather Push', cat: 'controls' },
  { id: 'home_info', type: 'text', name: 'Home Info Push', cat: 'controls' },
  { id: 'home_board', type: 'text', name: 'Home Board Push', cat: 'controls' },
  { id: 'picture_mode', type: 'select', name: 'Picture Mode (Select)', cat: 'controls' },
  { id: 'picture_profile', type: 'select', name: 'Picture Profile', cat: 'controls' },
  { id: 'energy_saving', type: 'select', name: 'Energy Saving Step', cat: 'controls' },
  { id: 'sound_output', type: 'select', name: 'Sound Output', cat: 'controls' },
  { id: 'app', type: 'select', name: 'Application', cat: 'controls' },
  { id: 'active_app', type: 'sensor', name: 'Active App', cat: 'controls' },
  { id: 'display_state', type: 'sensor', name: 'TV Display State', cat: 'controls' },
  { id: 'last_wake_reason', type: 'sensor', name: 'Last TV Wake Reason', cat: 'diagnostics' },
  { id: 'iptv_channel', type: 'sensor', name: 'IPTV Channel', cat: 'controls' },
  { id: 'iptv_programme', type: 'sensor', name: 'IPTV Programme', cat: 'controls' },
  { id: 'play_state', type: 'sensor', name: 'Player State', cat: 'controls' },
  { id: 'sound_format', type: 'sensor', name: 'Sound Format', cat: 'controls' },
  { id: 'volume_up', type: 'button', name: 'Volume Up', cat: 'controls' },
  { id: 'volume_down', type: 'button', name: 'Volume Down', cat: 'controls' },
  { id: 'remote_up', type: 'button', name: 'Remote Up', cat: 'controls' },
  { id: 'remote_down', type: 'button', name: 'Remote Down', cat: 'controls' },
  { id: 'remote_left', type: 'button', name: 'Remote Left', cat: 'controls' },
  { id: 'remote_right', type: 'button', name: 'Remote Right', cat: 'controls' },
  { id: 'remote_ok', type: 'button', name: 'Remote OK', cat: 'controls' },
  { id: 'remote_back', type: 'button', name: 'Remote Back', cat: 'controls' },
  { id: 'remote_home', type: 'button', name: 'Remote Home', cat: 'controls' },
  { id: 'keyboard_text', type: 'text', name: 'Keyboard Text', cat: 'controls' },
  { id: 'keyboard_enter', type: 'button', name: 'Keyboard Enter', cat: 'controls' },
  { id: 'keyboard_backspace', type: 'button', name: 'Keyboard Backspace', cat: 'controls' },
  { id: 'remote_button', type: 'event', name: 'Remote Button', cat: 'controls' },
  { id: 'question_answer', type: 'event', name: 'Question Answer', cat: 'controls' },
  { id: 'camera_answer', type: 'event', name: 'Camera Answer', cat: 'controls' },
  { id: 'preferred_sound_output_restored', type: 'event', name: 'Preferred Sound Output Restored', cat: 'controls' },
  { id: 'play', type: 'button', name: 'Play', cat: 'controls' },
  { id: 'pause', type: 'button', name: 'Pause', cat: 'controls' },
  { id: 'play_pause', type: 'button', name: 'Play / Pause', cat: 'controls' },
  { id: 'stop', type: 'button', name: 'Stop', cat: 'controls' },
  { id: 'rewind', type: 'button', name: 'Rewind', cat: 'controls' },
  { id: 'fast_forward', type: 'button', name: 'Fast Forward', cat: 'controls' },
  { id: 'screensaver', type: 'button', name: 'Screen Saver', cat: 'controls' },
  { id: 'screen_saver_active', type: 'binary_sensor', name: 'Screen Saver Active', cat: 'controls' },
  { id: 'screensaver_mode', type: 'select', name: 'Screen Saver Mode', cat: 'controls' },
  { id: 'restart', type: 'button', name: 'Restart', cat: 'controls' },
  { id: 'power_off', type: 'button', name: 'Power Off', cat: 'controls' },
  { id: 'power_on', type: 'button', name: 'Power On', cat: 'controls' },
  { id: 'power', type: 'binary_sensor', name: 'Power', cat: 'controls' },

  // OLED Care
  { id: 'oled_panel_hours', type: 'sensor', name: 'OLED Panel Hours', cat: 'oled' },
  { id: 'oled_hours_since_compensation', type: 'sensor', name: 'Hours Since Compensation', cat: 'oled' },
  { id: 'oled_hours_until_compensation', type: 'sensor', name: 'Hours Until Compensation', cat: 'oled' },
  { id: 'oled_hours_since_refresher', type: 'sensor', name: 'Hours Since Pixel Refresher', cat: 'oled' },
  { id: 'oled_hours_until_refresher', type: 'sensor', name: 'Hours Until Pixel Refresher', cat: 'oled' },
  { id: 'oled_compensation_status', type: 'sensor', name: 'Compensation Status', cat: 'oled' },
  { id: 'oled_refresher_status', type: 'sensor', name: 'Pixel Refresher Status', cat: 'oled' },
  { id: 'oled_screen_shift', type: 'switch', name: 'Screen Shift', cat: 'oled' },
  { id: 'oled_logo_dimming', type: 'select', name: 'Logo Luminance Adjustment', cat: 'oled' },
  { id: 'oled_short_cycles', type: 'sensor', name: 'Compensation Cycles Completed', cat: 'oled' },
  { id: 'oled_refresher_cycles', type: 'sensor', name: 'Pixel Refresher Cycles Completed', cat: 'oled' },
  { id: 'oled_gsr_stress_count', type: 'sensor', name: 'GSR Stress Events', cat: 'oled' },
  { id: 'oled_failure_alerts', type: 'sensor', name: 'Panel Maintenance Alerts', cat: 'oled' },
  { id: 'oled_asbl_dimmer', type: 'binary_sensor', name: 'ASBL Dimming Active', cat: 'oled' },
  { id: 'pixel_refresher_schedule', type: 'switch', name: 'Pixel Refresher on Next Standby', cat: 'oled' },
  { id: 'oled_cell_type', type: 'sensor', name: 'OLED Cell Type', cat: 'oled' },
  { id: 'tcon_firmware', type: 'sensor', name: 'T-Con Firmware', cat: 'oled' },

  // Video & HDMI Signal
  { id: 'dynamic_range', type: 'sensor', name: 'Dynamic Range', cat: 'video' },
  { id: 'picture_mode', type: 'sensor', name: 'Picture Mode', cat: 'video' },
  { id: 'oled_light', type: 'number', name: 'OLED Light', cat: 'video' },
  { id: 'video_signal', type: 'sensor', name: 'Video Signal', cat: 'video' },
  { id: 'hdmi_link_mode', type: 'sensor', name: 'HDMI Link Mode', cat: 'video' },
  { id: 'hdmi_chroma', type: 'sensor', name: 'HDMI Chroma', cat: 'video' },
  { id: 'hdmi_hdcp', type: 'sensor', name: 'HDMI HDCP Version', cat: 'video' },
  { id: 'hdmi_allm', type: 'binary_sensor', name: 'HDMI ALLM', cat: 'video' },
  { id: 'hdmi_vrr', type: 'binary_sensor', name: 'HDMI VRR', cat: 'video' },
  { id: 'video_colorimetry', type: 'sensor', name: 'Colorimetry', cat: 'video' },
  { id: 'panel_dimming', type: 'sensor', name: 'Panel Dimming', cat: 'video' },
  { id: 'ambient_light', type: 'sensor', name: 'Ambient Light', cat: 'video' },

  // System & Telemetry
  { id: 'soc_temperature', type: 'sensor', name: 'SoC Temperature', cat: 'system' },
  { id: 'cpu_load', type: 'sensor', name: 'CPU Usage', cat: 'system' },
  { id: 'memory_usage', type: 'sensor', name: 'Memory Usage', cat: 'system' },
  { id: 'swap_usage', type: 'sensor', name: 'Swap Usage', cat: 'system' },
  { id: 'wifi_signal', type: 'sensor', name: 'Wi-Fi Signal', cat: 'system' },
  { id: 'download_rate', type: 'sensor', name: 'Download Rate', cat: 'system' },
  { id: 'upload_rate', type: 'sensor', name: 'Upload Rate', cat: 'system' },
  { id: 'flash_health', type: 'sensor', name: 'Flash Storage Health', cat: 'system' },
  { id: 'flash_wear', type: 'sensor', name: 'Flash Wear Level', cat: 'system' },
  { id: 'soc_architecture', type: 'sensor', name: 'SoC Architecture', cat: 'system' },
  { id: 'gpu_clock', type: 'sensor', name: 'GPU Clock', cat: 'system' },
  { id: 'app_storage_free', type: 'sensor', name: 'App Storage Available', cat: 'system' },
  { id: 'mac_address', type: 'sensor', name: 'MAC Address', cat: 'system' },
  { id: 'uptime', type: 'sensor', name: 'Uptime', cat: 'system' },
  { id: 'watch_time_today', type: 'sensor', name: 'Watch Time Today', cat: 'system' },
  { id: 'watch_time_week', type: 'sensor', name: 'Watch Time, Last 7 Days', cat: 'system' },
  { id: 'watch_top_app_today', type: 'sensor', name: 'Most Watched Today', cat: 'system' },

  // Diagnostics & Settings
  { id: 'audio_output', type: 'sensor', name: 'Audio Output', cat: 'diagnostics' },
  { id: 'remote_battery', type: 'sensor', name: 'Magic Remote Battery', cat: 'diagnostics' },
  { id: 'sleep_timer', type: 'select', name: 'Sleep Timer', cat: 'diagnostics' },
  { id: 'on_timer', type: 'switch', name: 'On Timer', cat: 'diagnostics' },
  { id: 'off_timer', type: 'switch', name: 'Off Timer', cat: 'diagnostics' },
  { id: 'standby_light', type: 'switch', name: 'Standby Light', cat: 'diagnostics' },
  { id: 'logo_light', type: 'switch', name: 'Logo Light', cat: 'diagnostics' },
  { id: 'ad_blocker', type: 'switch', name: 'Ad Blocker', cat: 'diagnostics' },
  { id: 'tvweb_version', type: 'sensor', name: 'tvweb Version', cat: 'diagnostics' },
  { id: 'server_update', type: 'update', name: 'Server Update', cat: 'diagnostics' },
  // Only published with a separate custom integration installed - see buildEntities.
  { id: 'media_player', type: 'media_player', name: 'Media Player', cat: 'controls' }
];

/*
 * LG's own settings (lgsettings.js) as entities: a switch, a select or a
 * number each, published only where the TV has the setting - buildEntities is
 * given its rows. Those an automation is likely to want are enabled; the rest
 * are published disabled, as configuration, for anyone to enable. An HDMI
 * input's settings are in the off-by-default input_settings category: Deep
 * Colour still changes for the input on screen only, and Sound output has its
 * own entity already.
 */
var LG_SETTING_ENTITIES = [
  { type: 'select', id: 'sound_mode', row: 'soundMode', name: 'Sound Mode', cat: 'controls', enabled: true, icon: 'mdi:tune-vertical' },
  { type: 'switch', id: 'bluetooth_speaker_mode', row: 'btSpeakerMode', name: 'Bluetooth Speaker Mode', cat: 'controls', enabled: true, icon: 'mdi:bluetooth-audio' },
  { type: 'switch', id: 'simplink', row: 'simplinkEnable', name: 'SIMPLINK (HDMI-CEC)', cat: 'controls', enabled: true, icon: 'mdi:link-variant' },
  { type: 'switch', id: 'auto_power_sync', row: 'simplinkAutoPowerOn', name: 'Auto Power Sync', cat: 'controls', enabled: true, icon: 'mdi:power-plug' },
  { type: 'select', id: 'game_genre', row: 'gameGenre', name: 'Game Genre', cat: 'video', enabled: true, icon: 'mdi:gamepad-variant' },
  { type: 'select', id: 'prevent_input_delay', row: 'inputOptimization', name: 'Prevent Input Delay', cat: 'video', enabled: true, icon: 'mdi:timer-outline' },
  { type: 'switch', id: 'allm_setting', row: 'enableALLM', name: 'ALLM', cat: 'video', enabled: true, icon: 'mdi:gamepad-square' },
  { type: 'switch', id: 'reduce_blue_light', row: 'eyeComfortMode', name: 'Reduce Blue Light', cat: 'video', enabled: true, icon: 'mdi:eye-outline' },
  { type: 'select', id: 'digital_sound_output', row: 'soundOutputDigital', name: 'Digital Sound Output', cat: 'controls', icon: 'mdi:surround-sound' },
  { type: 'number', id: 'balance', row: 'audioBalance', name: 'Balance', cat: 'controls', icon: 'mdi:scale-balance' },
  { type: 'switch', id: 'automatic_volume', row: 'autoVolume', name: 'Automatic Volume', cat: 'controls', icon: 'mdi:volume-equal' },
  { type: 'switch', id: 'earc', row: 'eArcSupport', name: 'eARC', cat: 'controls', icon: 'mdi:audio-input-rca' },
  { type: 'switch', id: 'ip_control', row: 'ipControl', name: 'IP Control', cat: 'controls', icon: 'mdi:lan' },
  { type: 'switch', id: 'vrr_gsync', row: 'gameOptimization', name: 'VRR & G-Sync', cat: 'video', icon: 'mdi:sync' },
  { type: 'switch', id: 'freesync_premium', row: 'freesync', name: 'AMD FreeSync Premium', cat: 'video', icon: 'mdi:sync' },
  { type: 'select', id: 'dark_room_mode', row: 'darkMode', name: 'Dark Room Mode', cat: 'video', icon: 'mdi:weather-night' },
  { type: 'number', id: 'black_stabilizer', row: 'blackStabilizer', name: 'Black Stabilizer', cat: 'video', icon: 'mdi:brightness-4' },
  { type: 'number', id: 'white_stabilizer', row: 'whiteStabilizer', name: 'White Stabilizer', cat: 'video', icon: 'mdi:brightness-5' },
  { type: 'switch', id: 'ai_game_sound', row: 'aigamesound', name: 'AI Game Sound', cat: 'video', icon: 'mdi:speaker-wireless' },
  { type: 'switch', id: 'screen_saver_ads', row: 'screenSaverAd', name: 'Screen Saver Ads', cat: 'diagnostics', icon: 'mdi:advertisements' },
  { type: 'switch', id: 'home_sponsored_tiles', row: 'homePromotion', name: 'Sponsored Tiles on Home', cat: 'diagnostics', icon: 'mdi:advertisements' },
  { type: 'switch', id: 'home_recommendations', row: 'contentRecommendation', name: 'Recommendations on Home', cat: 'diagnostics', icon: 'mdi:advertisements' },
  { type: 'switch', id: 'ads_while_watching', row: 'livePromotion', name: 'Ads While Watching', cat: 'diagnostics', icon: 'mdi:advertisements' },
  { type: 'switch', id: 'smart_tips', row: 'aiNudge', name: 'Smart Tips', cat: 'diagnostics', icon: 'mdi:lightbulb-outline' },
  { type: 'switch', id: 'smart_tips_in_settings', row: 'aiSettingsNudge', name: 'Smart Tips in Settings', cat: 'diagnostics', icon: 'mdi:lightbulb-outline' },

  // Picture settings (off by default): the rest of the Picture tab's rows.
  { type: 'switch', id: 'film_maker_mode', row: 'filmMakerMode', enabled: true, cat: 'picture_settings', name: 'FILMMAKER MODE Auto Start', icon: 'mdi:movie-open' },
  { type: 'number', id: 'contrast', row: 'contrast', enabled: true, cat: 'picture_settings', name: 'Contrast', icon: 'mdi:contrast' },
  { type: 'number', id: 'black_level', row: 'brightness', enabled: true, cat: 'picture_settings', name: 'Black Level', icon: 'mdi:brightness-6' },
  { type: 'select', id: 'peak_brightness', row: 'peakBrightness', enabled: true, cat: 'picture_settings', name: 'Peak Brightness', icon: 'mdi:brightness-7' },
  { type: 'select', id: 'dynamic_contrast', row: 'dynamicContrast', enabled: true, cat: 'picture_settings', name: 'Auto Dynamic Contrast', icon: 'mdi:contrast-box' },
  { type: 'select', id: 'gamma', row: 'gamma', enabled: true, cat: 'picture_settings', name: 'Gamma', icon: 'mdi:chart-bell-curve' },
  { type: 'select', id: 'video_range', row: 'blackLevel', enabled: true, cat: 'picture_settings', name: 'Video Range', icon: 'mdi:monitor' },
  { type: 'number', id: 'color_depth', row: 'color', enabled: true, cat: 'picture_settings', name: 'Colour Depth', icon: 'mdi:palette' },
  { type: 'number', id: 'tint', row: 'tint', enabled: true, cat: 'picture_settings', name: 'Tint', icon: 'mdi:palette-swatch' },
  { type: 'number', id: 'color_temperature', row: 'colorTemperature', enabled: true, cat: 'picture_settings', name: 'Colour Temperature', icon: 'mdi:thermometer' },
  { type: 'select', id: 'white_balance_color_temperature', row: 'whiteBalanceColorTemperature', enabled: true, cat: 'picture_settings', name: 'White Balance Colour Temperature', icon: 'mdi:thermometer' },
  { type: 'select', id: 'color_gamut', row: 'colorGamut', enabled: true, cat: 'picture_settings', name: 'Colour Gamut', icon: 'mdi:palette' },
  { type: 'select', id: 'color_adjustment', row: 'dynamicColor', enabled: true, cat: 'picture_settings', name: 'Colour Adjustment', icon: 'mdi:palette' },
  { type: 'number', id: 'skin_color', row: 'skinColor', enabled: true, cat: 'picture_settings', name: 'Skin Colour', icon: 'mdi:account' },
  { type: 'number', id: 'sky_color', row: 'skyColor', enabled: true, cat: 'picture_settings', name: 'Sky Colour', icon: 'mdi:weather-partly-cloudy' },
  { type: 'number', id: 'grass_color', row: 'grassColor', enabled: true, cat: 'picture_settings', name: 'Grass Colour', icon: 'mdi:grass' },
  { type: 'number', id: 'wb_red_gain', row: 'wbRedGain', enabled: true, cat: 'picture_settings', name: 'Red Gain', icon: 'mdi:water' },
  { type: 'number', id: 'wb_red_offset', row: 'wbRedOffset', enabled: true, cat: 'picture_settings', name: 'Red Offset', icon: 'mdi:water' },
  { type: 'number', id: 'wb_green_gain', row: 'wbGreenGain', enabled: true, cat: 'picture_settings', name: 'Green Gain', icon: 'mdi:water' },
  { type: 'number', id: 'wb_green_offset', row: 'wbGreenOffset', enabled: true, cat: 'picture_settings', name: 'Green Offset', icon: 'mdi:water' },
  { type: 'number', id: 'wb_blue_gain', row: 'wbBlueGain', enabled: true, cat: 'picture_settings', name: 'Blue Gain', icon: 'mdi:water' },
  { type: 'number', id: 'wb_blue_offset', row: 'wbBlueOffset', enabled: true, cat: 'picture_settings', name: 'Blue Offset', icon: 'mdi:water' },
  { type: 'select', id: 'wb_method', row: 'wbMethod', enabled: true, cat: 'picture_settings', name: 'White Balance Method', icon: 'mdi:white-balance-sunny' },
  { type: 'number', id: 'cms_saturation_red', row: 'cmsSaturationRed', enabled: true, cat: 'picture_settings', name: 'Red Saturation', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_hue_red', row: 'cmsHueRed', enabled: true, cat: 'picture_settings', name: 'Red Hue', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_luminance_red', row: 'cmsLuminanceRed', enabled: true, cat: 'picture_settings', name: 'Red Luminance', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_saturation_green', row: 'cmsSaturationGreen', enabled: true, cat: 'picture_settings', name: 'Green Saturation', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_hue_green', row: 'cmsHueGreen', enabled: true, cat: 'picture_settings', name: 'Green Hue', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_luminance_green', row: 'cmsLuminanceGreen', enabled: true, cat: 'picture_settings', name: 'Green Luminance', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_saturation_blue', row: 'cmsSaturationBlue', enabled: true, cat: 'picture_settings', name: 'Blue Saturation', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_hue_blue', row: 'cmsHueBlue', enabled: true, cat: 'picture_settings', name: 'Blue Hue', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_luminance_blue', row: 'cmsLuminanceBlue', enabled: true, cat: 'picture_settings', name: 'Blue Luminance', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_saturation_cyan', row: 'cmsSaturationCyan', enabled: true, cat: 'picture_settings', name: 'Cyan Saturation', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_hue_cyan', row: 'cmsHueCyan', enabled: true, cat: 'picture_settings', name: 'Cyan Hue', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_luminance_cyan', row: 'cmsLuminanceCyan', enabled: true, cat: 'picture_settings', name: 'Cyan Luminance', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_saturation_magenta', row: 'cmsSaturationMagenta', enabled: true, cat: 'picture_settings', name: 'Magenta Saturation', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_hue_magenta', row: 'cmsHueMagenta', enabled: true, cat: 'picture_settings', name: 'Magenta Hue', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_luminance_magenta', row: 'cmsLuminanceMagenta', enabled: true, cat: 'picture_settings', name: 'Magenta Luminance', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_saturation_yellow', row: 'cmsSaturationYellow', enabled: true, cat: 'picture_settings', name: 'Yellow Saturation', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_hue_yellow', row: 'cmsHueYellow', enabled: true, cat: 'picture_settings', name: 'Yellow Hue', icon: 'mdi:palette' },
  { type: 'number', id: 'cms_luminance_yellow', row: 'cmsLuminanceYellow', enabled: true, cat: 'picture_settings', name: 'Yellow Luminance', icon: 'mdi:palette' },
  { type: 'number', id: 'sharpness', row: 'sharpness', enabled: true, cat: 'picture_settings', name: 'Sharpness', icon: 'mdi:image-filter-center-focus' },
  { type: 'select', id: 'super_resolution', row: 'superResolution', enabled: true, cat: 'picture_settings', name: 'Super Resolution', icon: 'mdi:image-size-select-large' },
  { type: 'select', id: 'noise_reduction', row: 'noiseReduction', enabled: true, cat: 'picture_settings', name: 'Noise Reduction', icon: 'mdi:image-auto-adjust' },
  { type: 'select', id: 'mpeg_noise_reduction', row: 'mpegNoiseReduction', enabled: true, cat: 'picture_settings', name: 'MPEG Noise Reduction', icon: 'mdi:image-auto-adjust' },
  { type: 'select', id: 'smooth_gradation', row: 'smoothGradation', enabled: true, cat: 'picture_settings', name: 'Smooth Gradation', icon: 'mdi:blur' },
  { type: 'select', id: 'tru_motion_mode', row: 'truMotionMode', enabled: true, cat: 'picture_settings', name: 'TruMotion', icon: 'mdi:motion-play' },
  { type: 'number', id: 'tru_motion_judder', row: 'truMotionJudder', enabled: true, cat: 'picture_settings', name: 'De-judder', icon: 'mdi:motion-play' },
  { type: 'number', id: 'tru_motion_blur', row: 'truMotionBlur', enabled: true, cat: 'picture_settings', name: 'De-blur', icon: 'mdi:motion-play' },
  { type: 'switch', id: 'real_cinema', row: 'realCinema', enabled: true, cat: 'picture_settings', name: 'Real Cinema', icon: 'mdi:filmstrip' },
  { type: 'switch', id: 'motion_pro', row: 'motionPro', enabled: true, cat: 'picture_settings', name: 'Motion Pro', icon: 'mdi:motion-play' },
  { type: 'select', id: 'arc_per_app', row: 'arcPerApp', enabled: true, cat: 'picture_settings', name: 'Aspect Ratio', icon: 'mdi:aspect-ratio' },
  { type: 'select', id: 'just_scan', row: 'justScan', enabled: true, cat: 'picture_settings', name: 'Just Scan', icon: 'mdi:crop-free' },

  // Sound settings (off by default): the rest of the Sound tab's rows.
  { type: 'switch', id: 'support_atmos', row: 'supportATMOS', enabled: true, cat: 'sound_settings', name: 'Dolby Atmos', icon: 'mdi:audio-input-rca' },
  { type: 'switch', id: 'adaptive_sound', row: 'smartSoundMode', enabled: true, cat: 'sound_settings', name: 'Adaptive Sound Control', icon: 'mdi:audio-variant' },
  { type: 'select', id: 'acoustic_tuning', row: 'magicSpaceSound', enabled: true, cat: 'sound_settings', name: 'Acoustic Tuning', icon: 'mdi:speaker-wireless' },
  { type: 'select', id: 'installation_type', row: 'tvSetupConfiguration', enabled: true, cat: 'sound_settings', name: 'TV Installation Type', icon: 'mdi:television' },
  { type: 'select', id: 'volume_step', row: 'volumeControl', enabled: true, cat: 'sound_settings', name: 'Volume Increase Amount', icon: 'mdi:volume-plus' },
  { type: 'select', id: 'dtv_audio', row: 'digitalAudioPriority', enabled: true, cat: 'sound_settings', name: 'DTV Audio Setting', icon: 'mdi:television-play' },
  { type: 'switch', id: 'sound_mode_share', row: 'soundModeSync', enabled: true, cat: 'sound_settings', name: 'TV Sound Mode Share', icon: 'mdi:tune-vertical' },
  { type: 'switch', id: 'lg_sound_sync', row: 'lgSoundSync', enabled: true, cat: 'sound_settings', name: 'LG Sound Sync', icon: 'mdi:speaker' },
  { type: 'select', id: 'bt_simultaneous', row: 'deviceCntOfBtGeneral', enabled: true, cat: 'sound_settings', name: 'Simultaneous Bluetooth Devices', icon: 'mdi:bluetooth-audio' },
  { type: 'switch', id: 'tv_power_sound', row: 'tvPowerSound', enabled: true, cat: 'sound_settings', name: 'TV Power Sound', icon: 'mdi:volume-high' },
  { type: 'switch', id: 'av_sync_bypass', row: 'avSyncBypass', enabled: true, cat: 'sound_settings', name: 'AV Sync Bypass', icon: 'mdi:sync' },
  { type: 'switch', id: 'av_sync', row: 'avSync', enabled: true, cat: 'sound_settings', name: 'AV Sync Adjustment', icon: 'mdi:sync' },
  { type: 'number', id: 'av_sync_speaker', row: 'avSyncSpeaker', enabled: true, cat: 'sound_settings', name: 'TV Speaker Delay', icon: 'mdi:timer-outline' },
  { type: 'number', id: 'av_sync_spdif', row: 'avSyncSpdif', enabled: true, cat: 'sound_settings', name: 'Optical & HDMI ARC Delay', icon: 'mdi:timer-outline' },
  { type: 'number', id: 'av_sync_bluetooth', row: 'avSyncBtSurround', enabled: true, cat: 'sound_settings', name: 'Bluetooth Surround Delay', icon: 'mdi:timer-outline' },
  { type: 'number', id: 'av_sync_wisa', row: 'avSyncWisa', enabled: true, cat: 'sound_settings', name: 'WiSA Speakers Delay', icon: 'mdi:timer-outline' },

  // Input settings (off by default): the HDMI settings that exist apart from the
  // input on screen; HDMI Deep Colour still changes for the input on screen.
  { type: 'select', id: 'deep_color', row: 'deepColor', enabled: true, cat: 'input_settings', name: 'HDMI Deep Colour', icon: 'mdi:video-input-hdmi' },
  { type: 'select', id: 'audio_format_hdmi1', row: 'audioFormatHDMI1', enabled: true, cat: 'input_settings', name: 'HDMI 1 Audio Format', icon: 'mdi:video-input-hdmi' },
  { type: 'select', id: 'audio_format_hdmi2', row: 'audioFormatHDMI2', enabled: true, cat: 'input_settings', name: 'HDMI 2 Audio Format', icon: 'mdi:video-input-hdmi' },
  { type: 'select', id: 'audio_format_hdmi3', row: 'audioFormatHDMI3', enabled: true, cat: 'input_settings', name: 'HDMI 3 Audio Format', icon: 'mdi:video-input-hdmi' },
  { type: 'select', id: 'audio_format_hdmi4', row: 'audioFormatHDMI4', enabled: true, cat: 'input_settings', name: 'HDMI 4 Audio Format', icon: 'mdi:video-input-hdmi' },

  // Other settings (off by default): the pointer and the uploads LG keeps hidden.
  { type: 'select', id: 'pointer_speed', row: 'pointerSpeed', enabled: true, cat: 'other_settings', name: 'Pointer Speed', icon: 'mdi:cursor-move' },
  { type: 'select', id: 'pointer_size', row: 'pointerSize', enabled: true, cat: 'other_settings', name: 'Pointer Size', icon: 'mdi:cursor-default' },
  { type: 'switch', id: 'debug_log_upload', row: 'dbgLogUpload', enabled: true, cat: 'other_settings', name: 'Debug Log Upload', icon: 'mdi:upload' },
  { type: 'switch', id: 'fault_log_upload', row: 'faultLogUpload', enabled: true, cat: 'other_settings', name: 'Fault Log Upload', icon: 'mdi:upload' }
];
for (var le = 0; le < LG_SETTING_ENTITIES.length; le++) {
  var _l = LG_SETTING_ENTITIES[le];
  HA_ENTITIES.push({ id: _l.id, type: _l.type, name: _l.name, cat: _l.cat });
}

/*
 * One entity per row the TV has. Values come in telemetry as lgs, keyed by
 * row; commands go to <prefix>/command/lgs/<row>.
 */
function lgSettingEntities(rows, topic) {
  var byRow = {}, out = [];
  (rows || []).forEach(function (r) { byRow[r.id] = r; });
  LG_SETTING_ENTITIES.forEach(function (e) {
    var r = byRow[e.row];
    if (!r) return;
    // A retained message from before the settings were published has no lgs.
    var state = '(value_json.lgs or {}).get("' + e.row + '")';
    var payload = {
      name: e.name,
      command_topic: topic.command('lgs/' + e.row),
      state_topic: topic.telemetry,
      icon: e.icon
    };
    if (!e.enabled) {
      payload.enabled_by_default = false;
      payload.entity_category = 'config';
    }
    if (e.type === 'switch') {
      payload.value_template = '{{ "ON" if ' + state + ' else "OFF" }}';
      payload.payload_on = 'ON';
      payload.payload_off = 'OFF';
    } else if (e.type === 'number') {
      payload.value_template = '{{ ' + state + ' }}';
      payload.min = r.min;
      payload.max = r.max;
      payload.step = 1;
      payload.mode = 'slider';
    } else {
      var ids = [], names = {};
      r.choices.forEach(function (c) { ids.push(c.value); names[c.value] = c.label; });
      withSelect(payload, namedSelect(ids, names, state));
    }
    out.push({ type: e.type, id: e.id, payload: payload });
  });
  return out;
}

var ENTITY_CATEGORIES = {};
for (var i = 0; i < HA_ENTITIES.length; i++) {
  var _ent = HA_ENTITIES[i];
  ENTITY_CATEGORIES[_ent.type + '.' + _ent.id] = _ent.cat;
  if (!ENTITY_CATEGORIES[_ent.id]) {
    ENTITY_CATEGORIES[_ent.id] = _ent.cat;
  }
}

function entityCategory(e) {
  if (!e) return 'diagnostics';
  return ENTITY_CATEGORIES[e.type + '.' + e.id] || ENTITY_CATEGORIES[e.id] || 'diagnostics';
}

var SETTINGS_APP_ID = 'com.palm.app.settings';

/*
 * Launch App options by name. Before the app list has loaded, the common apps
 * stand in so the select is not empty. A name two apps share gets the id of
 * the second, since the select needs every option to be distinct.
 */
var DEFAULT_APPS = {
  'com.webos.app.livetv': 'Live TV',
  'youtube.leanback.v4': 'YouTube',
  'netflix': 'Netflix',
  'amazon': 'Prime Video',
  'spotify-beehive': 'Spotify',
  'com.apple.appletv': 'Apple TV'
};

// Glasshouse's standalone IPTV app (lib/home.js), offered as the IPTV source.
var IPTV_APP_ID = 'com.tvweb.iptv';

function appNames(installed) {
  var byId = {}, taken = {};
  var add = function (id, title) {
    if (byId[id]) return;
    var name = title || id;
    if (taken[name]) name += ' (' + id + ')';
    taken[name] = true;
    byId[id] = name;
  };
  if (!installed || !installed.length) {
    for (var d in DEFAULT_APPS) add(d, DEFAULT_APPS[d]);
  } else {
    for (var i = 0; i < installed.length; i++) {
      // Glasshouse IPTV is the IPTV source, which opens it with the guide.
      if (installed[i].id === IPTV_APP_ID) continue;
      add(installed[i].id, installed[i].title);
    }
  }
  // LG's Settings is a system app the installed list leaves out, but it
  // launches like any other: offered so a non-admin client can open it.
  add(SETTINGS_APP_ID, 'Settings');
  return byId;
}

/*
 * The Launch App select's attributes: each option's app id, and for a
 * launcher showing the apps as tiles, each app's icon on the LAN icon server
 * (iconBaseUrl, when it is listening) and its appinfo.json iconColor.
 */
function appAttributes(toId, byId, installed, iconBaseUrl) {
  var attrs = { app_ids: toId };
  var id;
  if (iconBaseUrl) {
    var icons = {};
    for (id in byId) {
      if (APP_ID_RE.test(id)) icons[id] = iconBaseUrl + id + '.png';
    }
    attrs.app_icons = icons;
  }
  var colors = {}, anyColor = false;
  for (var i = 0; i < (installed || []).length; i++) {
    var color = hexColor(installed[i].iconColor);
    if (color && byId[installed[i].id]) {
      colors[installed[i].id] = color;
      anyColor = true;
    }
  }
  if (anyColor) attrs.app_colors = colors;
  return attrs;
}

/*
 * A select that shows names but sends and reads ids. Where two ids share a
 * name (optical and external_optical are both "Optical"), the first id is the
 * one sent. A value sent that is not a listed name goes through as written,
 * so an automation still sending the id keeps working.
 */
// Each output's name, including one the names module only spells out.
function soundOutputNames(ids) {
  var map = {};
  ids.forEach(function (id) { map[id] = names.soundOutput(id).display; });
  return map;
}

function namedSelect(ids, names, stateExpr) {
  var toId = {}, toName = {}, options = [];
  for (var i = 0; i < ids.length; i++) {
    var name = names[ids[i]] || ids[i];
    toName[ids[i]] = name;
    if (!toId[name]) { toId[name] = ids[i]; options.push(name); }
  }
  return {
    options: options,
    command_template: '{{ ' + JSON.stringify(toId) + '.get(value, value) }}',
    value_template: '{{ ' + JSON.stringify(toName) + '.get(' + stateExpr + ', "None") }}'
  };
}

function withSelect(payload, sel) {
  for (var k in sel) payload[k] = sel[k];
  return payload;
}

/*
 * The Input Source select's options, by short app id. An HDMI input goes by
 * the name the TV's settings give it - "Apple TV (HDMI2)", as the Active App
 * sensor shows it - so the selector matches what is on screen. The port keeps
 * the name unique when two inputs have the same one. Until the TV has named
 * them, and for Live TV, the built-in names stand.
 */
function inputSourceNames(custom) {
  var byId = {};
  Object.keys(names.INPUTS).forEach(function (id) {
    var fallback = names.INPUTS[id];
    var name = custom && custom[id] ? String(custom[id]) : '';
    byId[id] = name && name !== id && name !== fallback ? names.inputTitle(id, name) : fallback;
  });
  return byId;
}

// The Input Source select's options mapped to their inputs, as Launch App's
// app_ids maps titles to app ids.
function inputIds(byId) {
  var out = {};
  Object.keys(byId).forEach(function (id) { if (!out.hasOwnProperty(byId[id])) out[byId[id]] = id; });
  return out;
}

function selectState(expr, options) {
  var quoted = [];
  for (var i = 0; i < options.length; i++) quoted.push('\'' + options[i] + '\'');
  return '{{ (' + expr + ') if (' + expr + ') in [' + quoted.join(', ') + '] else \'None\' }}';
}

/*
 * What the dashboard reports about the bridge. The MQTT client is wired up
 * once at startup against the config as it was then, so this is the only way
 * to tell whether the broker settings on screen are the ones actually running.
 */

var RETIRED_ENTITIES = [
    { type: 'sensor', id: 'oled_screen_shift' },
    { type: 'sensor', id: 'oled_logo_dimming' },
    // Now a number, which sets it as well as showing it.
    { type: 'sensor', id: 'oled_light' },
    // LG's PHY error count: a 0-15 counter that wraps, mostly of errors the
    // HDMI 2.1 link corrects itself, so it said nothing anyone could act on.
    { type: 'sensor', id: 'hdmi_cable_errors' },
    // The SoC current, a fixed factory figure (#477), read value_json.power.
    { type: 'sensor', id: 'soc_current' },
    // A test build's sensor for a TV that does not sleep when off (#296, not merged).
    { type: 'binary_sensor', id: 'standby_stuck' }
  ];

var HDMI_DIAG_ONLY = {
      hdmi_link_mode: 'phy_mode', hdmi_chroma: 'chroma', hdmi_hdcp: 'hdcp',
      hdmi_allm: 'allm', hdmi_vrr: 'vrr'
    };

    var OLED_ONLY = {
      oled_panel_hours: 1, oled_hours_since_compensation: 1,
      oled_hours_until_compensation: 1, oled_compensation_status: 1,
      oled_hours_since_refresher: 1,
      oled_hours_until_refresher: 1, oled_refresher_status: 1,
      oled_short_cycles: 1, oled_refresher_cycles: 1, oled_gsr_stress_count: 1,
      oled_failure_alerts: 1, oled_asbl_dimmer: 1,
      oled_cell_type: 1, tcon_firmware: 1,
      oled_screen_shift: 1, oled_logo_dimming: 1,
      pixel_refresher_schedule: 1
    };

function clearRetired(publishFn, discPfx, devId) {
  for (var r = 0; r < RETIRED_ENTITIES.length; r++) {
    publishFn(discPfx + '/' + RETIRED_ENTITIES[r].type + '/' + devId + '/' +
              RETIRED_ENTITIES[r].id + '/config', '', true);
  }
}

/*
 * LG's On or Off Timer as a switch, with its time and repeat days as
 * attributes. The time and days are set from the dashboard.
 */
function powerTimerPayload(topic, which, name, icon) {
  var timer = '(value_json.powerTimers or {}).get("' + which + '")';
  return {
    name: name,
    command_topic: topic.command('powerTimer/' + which),
    state_topic: topic.telemetry,
    json_attributes_topic: topic.telemetry,
    // Read with get(): a field missing from the timer would be logged by Home Assistant (#761).
    value_template: '{{ "ON" if (' + timer + ' or {}).get("enabled") else "OFF" }}',
    json_attributes_template: '{% set t = ' + timer + ' %}' +
      '{% set names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] %}' +
      '{% set ns = namespace(days=[]) %}{% for d in ((t.get("days") or []) if t else []) %}{% set ns.days = ns.days + [names[d]] %}{% endfor %}' +
      '{{ {"time": t.get("time"), "days": ns.days} | tojson if t else "{}" }}',
    payload_on: 'on',
    payload_off: 'off',
    state_on: 'ON',
    state_off: 'OFF',
    icon: icon
  };
}

/*
 * Discovery payload for the separate mqtt_universal_media_player integration
 * (see buildEntities). Its command and state topics are this server's own -
 * the integration reads whichever topics and JSON keys a discovery message
 * names, so there is no fixed topic convention to match.
 *
 * Each source is tagged with which doControl action selects it: an input
 * (HDMI, Live TV) through the "input" key most entities already use, an app
 * through "launch_app". Home Assistant sends that key's own name on the
 * command topic when the owner picks that source, so the bridge's command
 * handler can pass it straight to doControl without guessing which one a
 * given id is.
 */
function mediaPlayerConfig(opts, topic) {
  var iconBaseUrl = opts.iconBaseUrl;
  /*
   * The icon server (see iconserver.js) answers by app id, including an
   * input's own app (names.inputAppId: "hdmi1" -> "com.webos.app.hdmi1") - an
   * input without a matching installed app just 404s there, the same as it
   * would for the existing Launch App select's app_icons.
   */
  function iconUrl(appId) {
    return (iconBaseUrl && APP_ID_RE.test(appId)) ? iconBaseUrl + appId + '.png' : undefined;
  }

  var seenNames = {}, sources = [], browseInputs = [], browseApps = [];
  function addSource(id, name, key, icon) {
    if (seenNames[name]) return;
    seenNames[name] = true;
    var item = { id: id, name: name };
    if (key) item.key = key;
    sources.push(item);
    (key ? browseApps : browseInputs).push(icon ? { id: id, name: name, image: icon } : { id: id, name: name });
  }
  var inputNames = inputSourceNames(opts.inputNames);
  Object.keys(inputNames).forEach(function (id) {
    addSource(id, inputNames[id], null, iconUrl(names.inputAppId(id)));
  });
  var appsById = appNames(opts.installedApps);
  Object.keys(appsById).forEach(function (id) {
    addSource(id, appsById[id], 'launch_app', iconUrl(id));
  });
  // IPTV is not an app of the TV's: its source opens its guide on Glasshouse Home, where there is a lineup.
  if ((opts.channels || []).length) addSource('iptv', 'IPTV', 'openInternetTv');

  /*
   * Sound Mode (Standard, Cinema, Sports...), from the same lgsettings row the
   * native Sound Mode select already uses.
   */
  var soundModeRow = (opts.lgRows || []).filter(function (r) { return r.id === 'soundMode'; })[0];
  var soundModes = soundModeRow && soundModeRow.choices
    ? soundModeRow.choices.map(function (c) { return { id: c.value, name: c.label }; })
    : [];
  // IPTV's lineup, { id: 'playlist:key', name, image }: its own folder of the media browser.
  var channels = opts.channels || [];
  // Picking a channel needs play_media, which then also carries the apps of the browser (tvweb.js).
  function withPlayMedia(commands) {
    if (channels.length) commands.play_media = { key: 'playMedia' };
    return commands;
  }

  var config = {
    platform: 'mqtt_universal_media_player',
    device_class: 'tv',
    state_topic: topic.state('media_player'),
    command_topic: topic.command('media_player'),
    // The one way to reach the TV once it is asleep, for the integration's own
    // Wake-on-LAN: the command topic has nobody listening then.
    mac: opts.mac || undefined,
    commands: withPlayMedia({
      power: { key: 'power' },
      volume_set: { key: 'volume' },
      // The step is sent back verbatim, so doControl's own volumeStep takes it with no translation.
      volume_step: { key: 'volumeStep', up: 1, down: -1 },
      mute: { key: 'mute' },
      source: { key: 'input' },
      // The TV's Sound Mode row (soundMode).
      sound_mode: { key: 'soundMode' },
      play: { key: 'playback', value: 'play' },
      pause: { key: 'playback', value: 'pause' },
      stop: { key: 'playback', value: 'stop' },
      // Shown as the skip-forward/skip-back buttons; this remote has no
      // track concept, so they change the channel up and down like its CH keys.
      next: { key: 'channel', value: 'up' },
      previous: { key: 'channel', value: 'down' }
      // Display Panel and Screen Notification already cover the screen
      // switch and notify the media_player integration would otherwise add.
    }),
    sources: sources,
    sound_modes: soundModes,
    // Same ids as "sources" - picking a browsed item with no play_media
    // command falls back to selecting the source of that id.
    browse: [
      { name: 'Inputs', type: 'source', items: browseInputs },
      { name: 'Apps', type: 'app', items: browseApps }
    ].concat(channels.length ? [{ name: 'Channels', type: 'channel', items: channels }] : []),
    icon: 'mdi:television'
  };
  return config;
}

/*
 * The media_player integration reads its state as flat JSON fields, not
 * value_templates over telemetry - see mediaPlayerConfig. Built from the same
 * publish telemetry already computed, so this costs no extra reads.
 */
function mediaPlayerState(pub, iconBaseUrl, channel) {   // channel: { name, logoUrl } of IPTV playing
  pub = pub || {};
  var media = pub.media || {};
  /*
   * telemetry's media.state is 'idle' whenever nothing is actively playing,
   * which is most of the time an app is simply open (its own menus, a paused
   * splash screen) - showing that as literally "idle" read as "no activity"
   * in Home Assistant's media card for an app the owner is using. Only
   * playing/paused/buffering carry real information here; everything else,
   * idle included, means the TV is just on.
   */
  var mediaState = media.state === 'playing' || media.state === 'paused' || media.state === 'buffering'
    ? media.state : 'on';
  var appId = pub.app_id || '';
  var out = {
    power: !pub.tvOff,
    state: pub.tvOff ? 'off' : mediaState,
    volume: typeof pub.volume === 'number' ? pub.volume : null,
    muted: typeof pub.muted === 'boolean' ? pub.muted : null,
    // IPTV plays inside Home, which would otherwise show as the source.
    source: channel ? 'IPTV' : (pub.input_source || pub.app || null),
    // The TV's own Sound Mode (Standard, Cinema...) - see mediaPlayerConfig.
    // IPTV lists its channels in the selector in place of the sound modes (the integration's sound_mode_list).
    sound_mode: channel ? (channel.id || null) : ((pub.lgs && pub.lgs.soundMode) || null),
    sound_mode_list: channel ? 'channels' : null,
    // The sound mode in use, which the channel list in the selector hides.
    sound_mode_current: (pub.lgs && pub.lgs.soundMode) || null,
    app_name: channel ? 'IPTV' : (pub.display_title || pub.app_name || pub.app || ''),
    app_id: appId,
    // The IPTV channel playing full screen, when there is one.
    media_title: channel ? channel.name : null,
    media_channel: channel ? channel.name : null,
    // Always sent, null when there is none: the integration merges each state
    // into the last, so a field left out would keep the last channel's value.
    // false while IPTV plays and live TV cannot be paused, null otherwise.
    pausable: channel ? channel.pausable === true : null,
    // IPTV has no stop.
    stoppable: channel ? false : null,
    media_content_type: null,
    media_series_title: null,
    media_duration: null,
    media_position: null,
    media_position_updated_at: null,
    media_image_url: channel && channel.logoUrl ? channel.logoUrl
      : (iconBaseUrl && APP_ID_RE.test(appId)) ? iconBaseUrl + appId + '.png' : ''
  };
  if (channel) {
    // Home Assistant's media card shows a TV show's title under the media
    // title, and the position and length as a progress bar.
    var prog = channel.programme;
    if (prog) {
      out.media_content_type = 'tvshow';
      out.media_series_title = prog.title + ' (' + clock(prog.start) + '-' + clock(prog.end) + ')';
      out.media_duration = Math.round((prog.end - prog.start) / 1000);
      out.media_position = Math.max(0, Math.round((channel.at - prog.start) / 1000));
      out.media_position_updated_at = Math.round(channel.at / 1000);
    }
  }
  return out;
}

// Keep the discovery options stable even if a TV reports an unfamiliar power state.
var DISPLAY_STATES = ['On', 'Screen off', 'Screen Saver', 'Always Ready', 'Standby', 'Off', 'Starting up'];
function tvActivityState(stats, channel) {
  var power = stats.powerState || {};
  var displayState = names.powerState(power.raw).display;
  if (DISPLAY_STATES.indexOf(displayState) === -1) displayState = null;
  if (stats.tvOff && power.systemOn !== false) displayState = 'Standby';
  else if (stats.screenSaver && power.systemOn !== false) displayState = 'Screen Saver';
  var rawReason = power.onReason;
  var wakeReason = null;
  if (rawReason) {
    var label = names.powerOnReason(rawReason).label;
    wakeReason = label === 'hdmi_cec' ? 'HDMI CEC' : label.replace(/_/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); });
  }
  var playing = !stats.tvOff && power.systemOn !== false && channel;
  var programme = playing && channel.programme;
  return {
    display_state: displayState,
    wake_reason: wakeReason,
    iptv_channel: playing && channel.name ? channel.name.slice(0, 255) : null,
    iptv_programme: programme && programme.title ? programme.title.slice(0, 255) : null
  };
}

// HH:MM of a time in ms, on the TV's own clock.
function clock(ms) {
  var d = new Date(ms);
  return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
}

function buildEntities(opts) {
  var ssc = ssChoices();
  opts = opts || {};
  var topic = topics(opts.pfx);
  var installedApps = opts.installedApps || [];
  var lastPicModes = opts.pictureModes || [];
  var inputNames = inputSourceNames(opts.inputNames);
  var soundOutputIds = (opts.soundOutputs && opts.soundOutputs.length) ? opts.soundOutputs : Object.keys(names.SOUND_OUTPUTS);

  // telemetry's volume_control: the level can be set, or only stepped (a
  // receiver on HDMI ARC/eARC), or neither (optical). Stepping and mute are
  // available in the first two.
  var volumeLevelAvailability = [{
    topic: topic.telemetry,
    value_template: '{{ "online" if (value_json.volume_control or "level") == "level" else "offline" }}'
  }];
  var volumeStepAvailability = [{
    topic: topic.telemetry,
    value_template: '{{ "offline" if value_json.volume_control == "none" else "online" }}'
  }];

  /** @type {any[]} */
  var entities = [
      {
        type: 'sensor', id: 'soc_temperature',
        payload: {
          name: 'SoC Temperature',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.temp }}',
          unit_of_measurement: '°C',
          device_class: 'temperature',
          state_class: 'measurement'
        }
      },
      {
        type: 'sensor', id: 'cpu_load',
        payload: {
          name: 'CPU Usage',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.load }}',
          unit_of_measurement: '%',
          state_class: 'measurement',
          icon: 'mdi:cpu-64-bit'
        }
      },
      {
        type: 'sensor', id: 'memory_usage',
        payload: {
          name: 'Memory Usage',
          state_topic: topic.telemetry,
          value_template: '{{ ((value_json.mem.total - value_json.mem.avail) / value_json.mem.total * 100) | round(1) if value_json.mem.total > 0 else 0 }}',
          unit_of_measurement: '%',
          icon: 'mdi:memory'
        }
      },
      {
        type: 'sensor', id: 'swap_usage',
        payload: {
          name: 'Swap Usage',
          state_topic: topic.telemetry,
          value_template: '{{ ((value_json.swap.total - value_json.swap.free) / value_json.swap.total * 100) | round(1) if value_json.swap.total > 0 else 0 }}',
          unit_of_measurement: '%',
          icon: 'mdi:server'
        }
      },
      {
        type: 'sensor', id: 'wifi_signal',
        payload: {
          name: 'Wi-Fi Signal',
          state_topic: topic.telemetry,
          // none, not 0: a wired set has no signal to report, and 0 dBm would
          // enter the history as though it had been measured.
          value_template: '{{ value_json.wifi.level if value_json.wifi else none }}',
          unit_of_measurement: 'dBm',
          device_class: 'signal_strength',
          state_class: 'measurement'
        }
      },
      {
        type: 'sensor', id: 'download_rate',
        payload: {
          name: 'Download Rate',
          state_topic: topic.telemetry,
          value_template: '{{ (value_json.net.rx / 1024) | round(1) if value_json.net else 0 }}',
          unit_of_measurement: 'kB/s',
          icon: 'mdi:download-network'
        }
      },
      {
        type: 'sensor', id: 'upload_rate',
        payload: {
          name: 'Upload Rate',
          state_topic: topic.telemetry,
          value_template: '{{ (value_json.net.tx / 1024) | round(1) if value_json.net else 0 }}',
          unit_of_measurement: 'kB/s',
          icon: 'mdi:upload-network'
        }
      },
      {
        type: 'sensor', id: 'flash_health',
        payload: {
          name: 'Flash Storage Health',
          state_topic: topic.telemetry,
          /* pre_eol_info, not the inverted wear band: emmc.health is derived
             from the same register as emmc.wear, so the two sensors were
             reporting one number twice. The name still fits - Normal, Warning
             and Urgent are exactly a health status. */
          value_template: '{{ value_json.emmc.eol }}',
          icon: 'mdi:harddisk'
        }
      },
      {
        type: 'sensor', id: 'flash_wear',
        payload: {
          name: 'Flash Wear Level',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.emmc.wear }}',
          icon: 'mdi:wrench-clock'
        }
      },
      // A retained telemetry packet from before these entities can lack tvActivity.
      {
        type: 'sensor', id: 'display_state',
        payload: {
          name: 'TV Display State',
          device_class: 'enum',
          options: DISPLAY_STATES.slice(),
          state_topic: topic.telemetry,
          value_template: '{{ value_json.tvActivity.display_state if value_json.tvActivity else none }}',
          icon: 'mdi:television'
        }
      },
      {
        type: 'sensor', id: 'last_wake_reason',
        payload: {
          name: 'Last TV Wake Reason',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.tvActivity.wake_reason if value_json.tvActivity else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:power'
        }
      },
      {
        type: 'sensor', id: 'iptv_channel',
        payload: {
          name: 'IPTV Channel',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.tvActivity.iptv_channel if value_json.tvActivity else none }}',
          icon: 'mdi:television-classic'
        }
      },
      {
        type: 'sensor', id: 'iptv_programme',
        payload: {
          name: 'IPTV Programme',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.tvActivity.iptv_programme if value_json.tvActivity else none }}',
          icon: 'mdi:television-guide'
        }
      },
      {
        type: 'sensor', id: 'active_app',
        payload: {
          name: 'Active App',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.display_title or value_json.app_name or value_json.app }}',
          // The title changes when an app is renamed; the id does not. A
          // remote that only acts in certain apps checks the id.
          json_attributes_topic: topic.state('application/remote'),
          json_attributes_template: '{{ value_json | tojson }}',
          icon: 'mdi:television-play'
        }
      },
      {
        type: 'sensor', id: 'play_state',
        payload: {
          name: 'Player State',
          state_topic: topic.telemetry,
          // idle when the media service answers with nothing playing, and
          // absent when it does not answer: nothing playing and nothing to ask
          // are different things. On an external input this tracks the HDMI
          // pipeline rather than the source's own transport state.
          value_template: '{{ value_json.media.state if value_json.media else None }}',
          icon: 'mdi:play-pause'
        }
      },
      {
        type: 'sensor', id: 'dynamic_range',
        payload: {
          name: 'Dynamic Range',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.picture.dynamicRange if value_json.picture else "SDR" }}',
          icon: 'mdi:video-vintage'
        }
      },
      {
        type: 'sensor', id: 'picture_mode',
        payload: {
          name: 'Picture Mode',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.picture.mode if value_json.picture else "Unknown" }}',
          icon: 'mdi:palette'
        }
      },
      {
        /*
         * The current picture mode's light: the TV keeps one per mode, so
         * switching mode moves it. The live picture topic follows the remote
         * and mode changes as they happen, not on the telemetry interval.
         */
        type: 'number', id: 'oled_light',
        payload: {
          name: opts.isOled === false ? 'Backlight' : 'OLED Light',
          command_topic: topic.command('backlight'),
          state_topic: topic.state('picture/backlight'),
          min: 0,
          max: 100,
          step: 1,
          mode: 'slider',
          unit_of_measurement: '%',
          icon: 'mdi:brightness-6'
        }
      },
      {
        type: 'sensor', id: 'video_signal',
        payload: {
          name: 'Video Signal',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.signal or "Internal / Standby" }}',
          icon: 'mdi:video-input-hdmi'
        }
      },
      {
        type: 'sensor', id: 'hdmi_link_mode',
        payload: {
          name: 'HDMI Link Protocol',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.hdmi_diag.phy_mode if value_json.hdmi_diag and value_json.hdmi_diag.phy_mode else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:video-input-hdmi'
        }
      },
      {
        type: 'sensor', id: 'hdmi_chroma',
        payload: {
          name: 'HDMI Chroma Format',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.hdmi_diag.chroma if value_json.hdmi_diag and value_json.hdmi_diag.chroma else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:palette'
        }
      },
      {
        type: 'sensor', id: 'hdmi_hdcp',
        payload: {
          name: 'HDMI HDCP Version',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.hdmi_diag.hdcp if value_json.hdmi_diag and value_json.hdmi_diag.hdcp else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:lock-check'
        }
      },
      {
        type: 'binary_sensor', id: 'hdmi_allm',
        payload: {
          name: 'Auto Low Latency Mode (ALLM)',
          state_topic: topic.telemetry,
          value_template: '{{ ("ON" if value_json.hdmi_diag.allm else "OFF") if value_json.hdmi_diag and value_json.hdmi_diag.allm is not none else none }}',
          icon: 'mdi:gamepad-variant'
        }
      },
      {
        type: 'binary_sensor', id: 'hdmi_vrr',
        payload: {
          name: 'Variable Refresh Rate (VRR)',
          state_topic: topic.telemetry,
          value_template: '{{ ("ON" if value_json.hdmi_diag.vrr else "OFF") if value_json.hdmi_diag and value_json.hdmi_diag.vrr is not none else none }}',
          icon: 'mdi:speedometer'
        }
      },
      {
        type: 'sensor', id: 'video_colorimetry',
        payload: {
          name: 'Video Color Space',
          state_topic: topic.telemetry,
          // none, not "BT.709": defaulting to a colour space states a fact
          // about the signal that was never read, and states it wrongly on
          // anything wide-gamut. A set that does not report one reports none.
          value_template: '{{ value_json.picture_engine.colorimetry if value_json.picture_engine and value_json.picture_engine.colorimetry else none }}',
          icon: 'mdi:palette-swatch'
        }
      },
      {
        type: 'sensor', id: 'sound_format',
        payload: {
          name: 'Sound Format',
          state_topic: topic.telemetry,
          // The format of what is playing, as the dashboard's Sound panel shows
          // it; None while nothing plays, rather than unknown, so automations
          // can tell the two apart from the TV being unreachable.
          // Read with get(): the input often lacks immersive, and Home
          // Assistant logs each field a template reads that is missing (#761).
          value_template: '{% set i = (value_json.sound.input if value_json.sound else none) or {} %}' +
            '{{ ((i.get("codec") or "") ~ (" · " ~ i.get("immersive") if i.get("immersive") else "")) if i else "None" }}',
          json_attributes_topic: topic.telemetry,
          json_attributes_template: '{% set i = value_json.sound.input or {} %}' +
            '{{ {"codec": i.get("codec_raw") or none, "immersive": i.get("immersive_raw") or none} | tojson }}',
          icon: 'mdi:surround-sound'
        }
      },
      {
        type: 'sensor', id: 'audio_output',
        payload: {
          name: 'Audio Output',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.audio_output or "Internal" }}',
          icon: 'mdi:speaker'
        }
      },
      {
        type: 'sensor', id: 'uptime',
        payload: {
          name: 'Uptime',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.bootTime }}',
          device_class: 'timestamp',
          entity_category: 'diagnostic',
          icon: 'mdi:clock-start'
        }
      },
      /*
       * Watch time, from the history the dashboard turns on: today's resets
       * at the TV's local midnight, which total_increasing takes as a new
       * cycle. Screen-off time is not in either.
       */
      {
        type: 'sensor', id: 'watch_time_today',
        payload: {
          name: 'Watch Time Today',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.watch.today_h if value_json.watch else none }}',
          unit_of_measurement: 'h',
          device_class: 'duration',
          state_class: 'total_increasing',
          icon: 'mdi:television-classic'
        }
      },
      {
        type: 'sensor', id: 'watch_time_week',
        payload: {
          name: 'Watch Time, Last 7 Days',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.watch.week_h if value_json.watch else none }}',
          unit_of_measurement: 'h',
          device_class: 'duration',
          state_class: 'measurement',
          icon: 'mdi:calendar-week'
        }
      },
      {
        type: 'sensor', id: 'watch_top_app_today',
        payload: {
          name: 'Most Watched Today',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.watch.top_today if value_json.watch and value_json.watch.top_today else none }}',
          icon: 'mdi:trophy-outline'
        }
      },
      {
        /*
         * This server's own version, not the TV's - the device's sw_version
         * already carries the firmware. The id stays tvweb_version: it is the
         * unique_id an existing install is already discovered under, and
         * changing it would orphan that entity and register a second one.
         * Diagnostic: it belongs beside the firmware, not among the readings.
         */
        type: 'sensor', id: 'tvweb_version',
        payload: {
          name: 'Server Version',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.tvwebVersion }}',
          entity_category: 'diagnostic',
          icon: 'mdi:tag-outline'
        }
      },
      {
        /*
         * For the wake_on_lan.send_magic_packet action the Home Assistant
         * guide sets up, where the address is currently left to the reader.
         * Diagnostic: it belongs on the device page beside the firmware, and
         * it is read once rather than watched.
         */
        type: 'sensor', id: 'mac_address',
        payload: {
          name: 'MAC Address',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.mac if value_json.mac else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:ethernet'
        }
      },
      {
        type: 'sensor', id: 'remote_battery',
        payload: {
          name: 'Remote Battery',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.remote.battery if value_json.remote and value_json.remote.battery is not none else none }}',
          unit_of_measurement: '%',
          device_class: 'battery',
          state_class: 'measurement',
          entity_category: 'diagnostic',
          icon: 'mdi:remote'
        }
      },
      {
        type: 'sensor', id: 'soc_architecture',
        payload: {
          name: 'SoC Architecture',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.hardware.soc_arch if value_json.hardware and value_json.hardware.soc_arch else "Unknown" }}',
          entity_category: 'diagnostic',
          icon: 'mdi:cpu-64-bit'
        }
      },
      {
        type: 'sensor', id: 'oled_cell_type',
        payload: {
          name: 'OLED Cell Info',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.panel_silicon.cell if value_json.panel_silicon and value_json.panel_silicon.cell else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:monitor-cell'
        }
      },
      {
        type: 'sensor', id: 'tcon_firmware',
        payload: {
          name: 'TCON Firmware',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.panel_silicon.tcon_firmware if value_json.panel_silicon and value_json.panel_silicon.tcon_firmware else none }}',
          entity_category: 'diagnostic',
          icon: 'mdi:chip'
        }
      },
      {
        type: 'switch', id: 'display_panel',
        payload: {
          name: (opts.isOled === false) ? 'Display Panel' : 'OLED Display Panel',
          command_topic: topic.command('screen'),
          state_topic: topic.state('screen'),
          payload_on: 'ON',
          payload_off: 'OFF',
          icon: 'mdi:television-ambient-light'
        }
      },
      {
        type: 'switch', id: 'mute',
        payload: {
          name: 'Mute',
          command_topic: topic.command('mute'),
          state_topic: topic.telemetry,
          value_template: '{{ \'ON\' if value_json.muted else \'OFF\' }}',
          payload_on: 'ON',
          payload_off: 'OFF',
          icon: 'mdi:volume-mute',
          // Refused with the volume ("Current Scenario doesn't support mute").
          availability: volumeStepAvailability
        }
      },
      {
        type: 'number', id: 'volume',
        payload: {
          name: 'Volume',
          command_topic: topic.command('volume'),
          state_topic: topic.telemetry,
          value_template: '{{ value_json.volume }}',
          // Home Assistant's universal media player takes a level from 0 to 1
          // and cannot scale one: it reads this as number.x_volume|volume_level.
          json_attributes_topic: topic.telemetry,
          json_attributes_template: '{{ {"volume_level": value_json.volume / 100 if value_json.volume is number else none} | tojson }}',
          min: 0,
          max: 100,
          step: 1,
          icon: 'mdi:volume-high',
          availability: volumeLevelAvailability
        }
      },
      {
        type: 'select', id: 'input_source',
        payload: withSelect({
          name: 'Input Source',
          command_topic: topic.command('input'),
          state_topic: topic.telemetry,
          // Each option's input, which stays when the TV renames it: an
          // automation can find the option by input rather than by name.
          json_attributes_topic: topic.telemetry,
          json_attributes_template: '{{ ' + JSON.stringify({ input_ids: inputIds(inputNames) }) + ' | tojson }}',
          icon: 'mdi:video-input-hdmi'
        }, namedSelect(Object.keys(inputNames), inputNames, '(value_json.input_source or value_json.app)'))
      },
      {
        type: 'text', id: 'screen_notification',
        payload: {
          name: 'Screen Notification',
          command_topic: topic.command('toast'),
          icon: 'mdi:message-text-outline',
          mode: 'text'
        }
      },
      {
        type: 'text', id: 'weather',
        payload: {
          name: 'Weather Push',
          command_topic: topic.command('weather'),
          icon: 'mdi:weather-partly-cloudy',
          mode: 'text',
          // No state_topic: nothing to read back, so the entity never
          // reports a value of its own in Home Assistant.
          entity_category: 'config'
        }
      },
      {
        // Lines under Glasshouse Home's clock (lib/home.js, setHomeInfo).
        type: 'text', id: 'home_info',
        payload: {
          name: 'Home Info Push',
          command_topic: topic.command('homeInfo'),
          icon: 'mdi:information-outline',
          mode: 'text',
          entity_category: 'config'
        }
      },
      {
        // A titled board of lines beside them, as the day's matches (setHomeBoard).
        type: 'text', id: 'home_board',
        payload: {
          name: 'Home Board Push',
          command_topic: topic.command('homeBoard'),
          icon: 'mdi:scoreboard-outline',
          mode: 'text',
          entity_category: 'config'
        }
      },
      {
        type: 'sensor', id: 'oled_panel_hours',
        payload: {
          name: 'OLED Panel Hours',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.panel_hours if value_json.oled else 0 }}',
          unit_of_measurement: 'h',
          state_class: 'total_increasing',
          icon: 'mdi:timer-outline'
        }
      },
      {
        type: 'sensor', id: 'oled_hours_since_compensation',
        payload: {
          name: 'OLED Hours Since Short Cycle',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.hours_since_comp if value_json.oled else 0 }}',
          unit_of_measurement: 'h',
          state_class: 'measurement',
          icon: 'mdi:progress-clock'
        }
      },
      {
        type: 'sensor', id: 'oled_hours_until_compensation',
        payload: {
          name: 'OLED Hours Until Short Cycle',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.hours_until_comp if value_json.oled else 0 }}',
          unit_of_measurement: 'h',
          state_class: 'measurement',
          icon: 'mdi:timer-sand'
        }
      },
      {
        type: 'sensor', id: 'oled_hours_since_refresher',
        payload: {
          name: 'OLED Hours Since Pixel Refresher',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.hours_since_refresher if value_json.oled else 0 }}',
          unit_of_measurement: 'h',
          state_class: 'measurement',
          icon: 'mdi:history'
        }
      },
      {
        type: 'sensor', id: 'oled_hours_until_refresher',
        payload: {
          name: 'OLED Hours Until Pixel Refresher',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.hours_until_refresher if value_json.oled else 0 }}',
          unit_of_measurement: 'h',
          state_class: 'measurement',
          icon: 'mdi:update'
        }
      },
      {
        type: 'sensor', id: 'oled_compensation_status',
        payload: {
          name: 'OLED Compensation Status',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.comp_status if value_json.oled else "Unknown" }}',
          icon: 'mdi:autorenew'
        }
      },
      {
        type: 'sensor', id: 'oled_refresher_status',
        payload: {
          name: 'Pixel Refresher Status',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.refresher_status if value_json.oled else "Unknown" }}',
          icon: 'mdi:television-shimmer'
        }
      },
      {
        /*
         * Both of these are settings rather than readings, so they carry their
         * own state and need no separate sensor. The panel protections beside
         * them - ASBL, GSR - are hardware behaviour and stay read-only.
         */
        type: 'switch', id: 'oled_screen_shift',
        payload: {
          name: 'OLED Screen Shift',
          command_topic: topic.command('screenShift'),
          state_topic: topic.telemetry,
          value_template: '{{ ("ON" if value_json.oled.screen_shift == "on" else "OFF") if value_json.oled and value_json.oled.screen_shift else none }}',
          payload_on: 'on',
          payload_off: 'off',
          state_on: 'ON',
          state_off: 'OFF',
          icon: 'mdi:arrow-all'
        }
      },
      {
        type: 'select', id: 'oled_logo_dimming',
        payload: {
          name: 'OLED Logo Dimming',
          command_topic: topic.command('logoDimming'),
          state_topic: topic.telemetry,
          options: logoDimmingNames,
          command_template: '{{ ' + JSON.stringify(logoDimmingIds) + '[value] }}',
          value_template: '{{ ' + JSON.stringify(names.LOGO_DIMMING) + '.get(value_json.oled.logo_dimming, ' + JSON.stringify(names.LOGO_DIMMING.off) + ') if value_json.oled and value_json.oled.logo_dimming else none }}',
          icon: 'mdi:television-guide'
        }
      },
      {
        type: 'sensor', id: 'oled_short_cycles',
        payload: {
          name: 'OLED Short Cycles Completed',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.comp_cycles if value_json.oled and value_json.oled.comp_cycles is not none else none }}',
          state_class: 'total_increasing',
          entity_category: 'diagnostic',
          icon: 'mdi:counter'
        }
      },
      {
        type: 'sensor', id: 'oled_refresher_cycles',
        payload: {
          name: 'OLED Refresher Cycles Completed',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.refresher_cycles if value_json.oled and value_json.oled.refresher_cycles is not none else none }}',
          state_class: 'total_increasing',
          entity_category: 'diagnostic',
          icon: 'mdi:counter'
        }
      },
      {
        type: 'sensor', id: 'oled_gsr_stress_count',
        payload: {
          name: 'OLED GSR Stress Events',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.gsr_stress_count if value_json.oled and value_json.oled.gsr_stress_count is not none else none }}',
          state_class: 'total_increasing',
          entity_category: 'diagnostic',
          icon: 'mdi:counter'
        }
      },
      {
        type: 'sensor', id: 'oled_failure_alerts',
        payload: {
          name: 'OLED Compensation Failures',
          state_topic: topic.telemetry,
          value_template: '{{ value_json.oled.failure_alerts if value_json.oled and value_json.oled.failure_alerts is not none else 0 }}',
          entity_category: 'diagnostic',
          icon: 'mdi:alert-circle-outline'
        }
      },
      {
        type: 'binary_sensor', id: 'oled_asbl_dimmer',
        payload: {
          name: 'OLED ASBL Protection',
          state_topic: topic.telemetry,
          value_template: '{{ "ON" if value_json.oled and value_json.oled.asbl_protection == "Active" else "OFF" }}',
          entity_category: 'diagnostic',
          icon: 'mdi:shield-check'
        }
      },
      {
        type: 'switch', id: 'pixel_refresher_schedule',
        payload: {
          name: 'Schedule Pixel Refresher',
          command_topic: topic.command('refresher'),
          state_topic: topic.telemetry,
          value_template: '{{ \'ON\' if value_json.oled and value_json.oled.refresher_status == \'' +
            names.REFRESHER_STATUSES.cancel_schedule + '\' else \'OFF\' }}',
          payload_on: 'schedule',
          payload_off: 'cancel',
          icon: 'mdi:television-shimmer'
        }
      },
      {
        type: 'select', id: 'picture_mode',
        payload: withSelect({
          name: 'Picture Mode',
          command_topic: topic.command('picture_mode'),
          state_topic: topic.telemetry,
          icon: 'mdi:image-filter-black-white'
        /* The settable modes depend on the dynamic range of what is playing,
           so this is whatever the TV last said it would accept. Discovery is
           republished when that set changes - see publishTelemetry. */
        }, (function (ids) {
          return namedSelect(ids, picModeNames(ids), '(value_json.picture.mode_raw if value_json.picture else "standard")');
        })(lastPicModes.length
            ? lastPicModes.map(function (m) { return m.value; })
            : ['expert1', 'expert2', 'cinema', 'game', 'standard', 'eco', 'sports']))
      },
      {
        type: 'select', id: 'energy_saving',
        payload: {
          name: 'Energy Saving Step',
          command_topic: topic.command('energySaving'),
          state_topic: topic.state('picture/energySaving'),
          options: names.ENERGY_SAVING_STEPS.slice(),
          icon: 'mdi:brightness-auto'
        }
      },
      {
        type: 'select', id: 'sound_output',
        payload: withSelect({
          name: 'Sound Output',
          command_topic: topic.command('sound_output'),
          state_topic: topic.telemetry,
          icon: 'mdi:speaker'
        // The outputs this TV offers, as LG's own menu decides them, once it
        // has said; every known output until then.
        }, namedSelect(soundOutputIds, soundOutputNames(soundOutputIds),
          '(value_json.sound.output_raw if value_json.sound else "tv_speaker")'))
      },
      {
        type: 'select', id: 'app',
        payload: (function () {
          var byId = appNames(installedApps);
          var toId = {};
          for (var id in byId) toId[byId[id]] = id;
          return {
            name: 'Launch App',
            command_topic: topic.command('launch_app'),
            // A name outside the list goes through as written, so an app id
            // sent by an older automation still launches.
            command_template: '{{ ' + JSON.stringify(toId) + '.get(value, value) }}',
            state_topic: topic.telemetry,
            value_template: '{{ ' + JSON.stringify(byId) + '.get(value_json.app_id, "None") }}',
            // Each option's app id, for a client that keeps a chosen app by id:
            // a title can change while the id stays.
            json_attributes_topic: topic.telemetry,
            json_attributes_template: '{{ ' + JSON.stringify(appAttributes(toId, byId, installedApps, opts.iconBaseUrl)) + ' | tojson }}',
            options: Object.keys(toId),
            icon: 'mdi:apps'
          };
        })()
      },
      {
        /*
         * Sleep timer. 15 is not an accepted value even though it looks like
         * one - the settings service rejects it. Valid: off, 10, 30, 60, 90, 120.
         */
        type: 'sensor', id: 'gpu_clock',
        payload: {
          name: 'GPU Clock', state_topic: topic.telemetry,
          value_template: '{{ value_json.gpuMhz if value_json.gpuMhz else none }}',
          unit_of_measurement: 'MHz', state_class: 'measurement', icon: 'mdi:expansion-card'
        }
      },
      {
        type: 'sensor', id: 'panel_dimming',
        payload: {
          name: 'Panel Dimming', state_topic: topic.telemetry,
          value_template: '{{ value_json.dimming }}', icon: 'mdi:brightness-auto'
        }
      },
      {
        type: 'sensor', id: 'app_storage_free',
        payload: {
          name: 'App Storage Free', state_topic: topic.telemetry,
          value_template: '{{ (value_json.appStorage.freeMb / 1024) | round(1) if value_json.appStorage else none }}',
          unit_of_measurement: 'GB', state_class: 'measurement', icon: 'mdi:harddisk'
        }
      },
      {
        type: 'sensor', id: 'ambient_light',
        payload: {
          name: 'Ambient Light', state_topic: topic.telemetry,
          value_template: '{{ value_json.lightSensor.lux if value_json.lightSensor else none }}',
          device_class: 'illuminance', state_class: 'measurement', unit_of_measurement: 'lx', icon: 'mdi:brightness-5'
        }
      },
      {
        type: 'select', id: 'sleep_timer',
        payload: {
          name: 'Sleep Timer',
          command_topic: topic.command('sleepTimer'),
          state_topic: topic.telemetry,
          options: ['Off', '10 min', '30 min', '60 min', '90 min', '120 min'],
          command_template: '{{ {"Off":"off","10 min":"10","30 min":"30","60 min":"60","90 min":"90","120 min":"120"}[value] }}',
          value_template: '{{ {"off":"Off","10":"10 min","30":"30 min","60":"60 min","90":"90 min","120":"120 min"}.get(value_json.sleepTimer, "Off") }}',
          icon: 'mdi:timer-outline'
        }
      },
      {
        type: 'switch', id: 'on_timer',
        payload: powerTimerPayload(topic, 'on', 'On Timer', 'mdi:alarm')
      },
      {
        type: 'switch', id: 'off_timer',
        payload: powerTimerPayload(topic, 'off', 'Off Timer', 'mdi:alarm-off')
      },
      {
        type: 'switch', id: 'standby_light',
        payload: {
          name: 'Standby LED',
          command_topic: topic.command('standbyLight'),
          state_topic: topic.telemetry,
          value_template: '{{ "ON" if value_json.lights and value_json.lights.standby else "OFF" }}',
          payload_on: 'on',
          payload_off: 'off',
          state_on: 'ON',
          state_off: 'OFF',
          icon: 'mdi:led-on'
        }
      },
      {
        type: 'switch', id: 'logo_light',
        payload: {
          name: 'Logo Light',
          command_topic: topic.command('logoLight'),
          state_topic: topic.telemetry,
          value_template: '{{ "ON" if value_json.lights and value_json.lights.logo else "OFF" }}',
          payload_on: 'on',
          payload_off: 'off',
          state_on: 'ON',
          state_off: 'OFF',
          icon: 'mdi:television-ambient-light'
        }
      },
      {
        type: 'button', id: 'screensaver',
        payload: {
          name: 'Start Screensaver',
          command_topic: topic.command('screensaver'),
          payload_press: 'press',
          icon: 'mdi:television-shimmer'
        }
      },
      {
        /*
         * The other half of that button. turnOnScreenSaver reports success
         * whether or not anything answered the request, so this is the only
         * confirmation that one is actually on screen.
         */
        type: 'binary_sensor', id: 'screen_saver_active',
        payload: {
          name: 'Screen Saver',
          state_topic: topic.telemetry,
          value_template: '{{ "ON" if value_json.screenSaver else "OFF" }}',
          icon: 'mdi:television-shimmer'
        }
      },
      {
        type: 'select', id: 'screensaver_mode',
        payload: {
          name: 'Screen Saver',
          command_topic: topic.command('screensaverMode'),
          state_topic: topic.telemetry,
          options: ssc.map(function (c) { return c[1]; }),
          command_template: '{{ ' + JSON.stringify(ssMap(ssc, true)) + '[value] }}',
          value_template: ssStateTemplate(ssc),
          icon: 'mdi:television-shimmer'
        }
      },
      {
        type: 'switch', id: 'ad_blocker',
        payload: {
          name: 'Ad & Telemetry Blocker',
          command_topic: topic.command('adblock'),
          state_topic: topic.telemetry,
          value_template: '{{ "ON" if value_json.privacy and value_json.privacy.adblock and value_json.privacy.adblock.enabled else "OFF" }}',
          // On is the ads & telemetry tier. Everything also blocks the app
          // store and software updates, which a switch cannot warn about, so
          // it is chosen on a dashboard, where it is confirmed. The state
          // stays ON for either tier.
          payload_on: 'ads',
          payload_off: 'off',
          state_on: 'ON',
          state_off: 'OFF',
          icon: 'mdi:shield-check'
        }
      },
      // A step at a time, as the remote's volume keys: a receiver on HDMI
      // ARC/eARC that takes no set level still takes these.
      {
        type: 'button', id: 'volume_up',
        payload: {
          name: 'Volume Up',
          command_topic: topic.command('volumeStep'),
          payload_press: '1',
          icon: 'mdi:volume-plus',
          availability: volumeStepAvailability
        }
      },
      {
        type: 'button', id: 'volume_down',
        payload: {
          name: 'Volume Down',
          command_topic: topic.command('volumeStep'),
          payload_press: '-1',
          icon: 'mdi:volume-minus',
          availability: volumeStepAvailability
        }
      },
      // The remote's D-pad, Back and Home, as the dashboard's remote sends them.
      {
        type: 'button', id: 'remote_up',
        payload: {
          name: 'Remote Up',
          command_topic: topic.command('rcu'),
          payload_press: 'up',
          icon: 'mdi:chevron-up'
        }
      },
      {
        type: 'button', id: 'remote_down',
        payload: {
          name: 'Remote Down',
          command_topic: topic.command('rcu'),
          payload_press: 'down',
          icon: 'mdi:chevron-down'
        }
      },
      {
        type: 'button', id: 'remote_left',
        payload: {
          name: 'Remote Left',
          command_topic: topic.command('rcu'),
          payload_press: 'left',
          icon: 'mdi:chevron-left'
        }
      },
      {
        type: 'button', id: 'remote_right',
        payload: {
          name: 'Remote Right',
          command_topic: topic.command('rcu'),
          payload_press: 'right',
          icon: 'mdi:chevron-right'
        }
      },
      {
        type: 'button', id: 'remote_ok',
        payload: {
          name: 'Remote OK',
          command_topic: topic.command('rcu'),
          payload_press: 'ok',
          icon: 'mdi:circle-medium'
        }
      },
      {
        type: 'button', id: 'remote_back',
        payload: {
          name: 'Remote Back',
          command_topic: topic.command('rcu'),
          payload_press: 'back',
          icon: 'mdi:keyboard-return'
        }
      },
      {
        type: 'button', id: 'remote_home',
        payload: {
          name: 'Remote Home',
          command_topic: topic.command('rcu'),
          payload_press: 'home',
          icon: 'mdi:home'
        }
      },
      // Typing into the focused text field, as LG's phone app does.
      {
        type: 'text', id: 'keyboard_text',
        payload: {
          name: 'Keyboard Text',
          command_topic: topic.command('keyboardText'),
          // A state that is always empty: without a state topic Home Assistant keeps each typed text as the
          // entity's state, so the recorder and logbook would store whatever was typed (search terms, passwords).
          state_topic: topic.telemetry,
          value_template: "{{ '' }}",
          icon: 'mdi:keyboard-outline',
          mode: 'text',
          max: 100 // controls.KEYBOARD_TEXT_MAX, which cuts longer text
        }
      },
      {
        type: 'button', id: 'keyboard_enter',
        payload: {
          name: 'Keyboard Enter',
          command_topic: topic.command('keyboardKey'),
          payload_press: 'enter',
          icon: 'mdi:keyboard-return'
        }
      },
      {
        type: 'button', id: 'keyboard_backspace',
        payload: {
          name: 'Keyboard Backspace',
          command_topic: topic.command('keyboardKey'),
          payload_press: 'backspace',
          icon: 'mdi:backspace-outline'
        }
      },
      {
        type: 'event', id: 'remote_button',
        payload: {
          name: 'Remote Button',
          state_topic: topic.eventsButton,
          // Home Assistant ignores an event type discovery does not name.
          event_types: remotebuttons.buttonNames().concat(remoteKeys.KEYS.reduce(function (types, key) {
            return types.concat([key.key, key.key + '_hold_start', key.key + '_hold_stop']);
          }, []), ['volume_up', 'volume_down', 'mute']).filter(function (name, index, types) { return types.indexOf(name) === index; }),
          icon: 'mdi:remote'
        }
      },
      {
        // The answer to a question sent to command/ask (lib/ask.js); the
        // option chosen is the event's "choice" attribute.
        type: 'event', id: 'question_answer',
        payload: {
          name: 'Question Answer',
          state_topic: topic.eventsAsk,
          event_types: askQuestion.EVENT_TYPES,
          icon: 'mdi:help-box-outline'
        }
      },
      {
        // What became of a camera card sent to command/haCamera
        // (lib/hacamera.js); a button pressed is the event's "choice".
        type: 'event', id: 'camera_answer',
        payload: {
          name: 'Camera Answer',
          state_topic: topic.eventsHaCamera,
          event_types: haCamera.EVENT_TYPES,
          icon: 'mdi:doorbell-video'
        }
      },
      {
        type: 'event', id: 'preferred_sound_output_restored',
        payload: {
          name: 'Preferred Sound Output Restored',
          state_topic: topic.eventsSoundOutputRestored,
          event_types: ['restored'],
          icon: 'mdi:speaker'
        }
      },
      {
        type: 'button', id: 'play',
        payload: {
          name: 'Play',
          command_topic: topic.command('playback'),
          payload_press: 'play',
          icon: 'mdi:play'
        }
      },
      {
        type: 'button', id: 'pause',
        payload: {
          name: 'Pause',
          command_topic: topic.command('playback'),
          payload_press: 'pause',
          icon: 'mdi:pause'
        }
      },
      {
        type: 'button', id: 'play_pause',
        payload: {
          name: 'Play / Pause',
          command_topic: topic.command('playback'),
          payload_press: 'playPause',
          icon: 'mdi:play-pause'
        }
      },
      {
        type: 'button', id: 'stop',
        payload: {
          name: 'Stop',
          command_topic: topic.command('playback'),
          payload_press: 'stop',
          icon: 'mdi:stop'
        }
      },
      {
        type: 'button', id: 'rewind',
        payload: {
          name: 'Rewind',
          command_topic: topic.command('playback'),
          payload_press: 'rewind',
          icon: 'mdi:rewind'
        }
      },
      {
        type: 'button', id: 'fast_forward',
        payload: {
          name: 'Fast Forward',
          command_topic: topic.command('playback'),
          payload_press: 'fastForward',
          icon: 'mdi:fast-forward'
        }
      }
    ];

    var updatePayload = {
      name: 'Server Update',
      state_topic: topic.update,
      icon: 'mdi:package-up',
      command_topic: topic.command('update'),
      payload_install: 'install'
    };
    entities.push({ type: 'update', id: 'server_update', payload: updatePayload });

    if (opts.allowPower) {
      entities.push({
        type: 'button', id: 'restart',
        payload: {
          name: 'Restart TV',
          command_topic: topic.command('reboot'),
          device_class: 'restart',
          icon: 'mdi:restart'
        }
      });
      entities.push({
        type: 'button', id: 'power_off',
        payload: {
          name: 'Power Off TV',
          command_topic: topic.command('powerOff'),
          icon: 'mdi:power'
        }
      });
      // Only works while the TV is in Active Standby and still on the
      // network; in plain standby the bridge is offline with it.
      entities.push({
        type: 'button', id: 'power_on',
        payload: {
          name: 'Power On TV',
          command_topic: topic.command('powerOn'),
          icon: 'mdi:power'
        }
      });
    }

  // The picture profiles saved on the Picture tab, by name. Only while there
  // are any, as a select needs an option.
  if (opts.pictureProfiles && opts.pictureProfiles.length) {
    var profIds = [], profNames = {};
    opts.pictureProfiles.forEach(function (p) { profIds.push(p.id); profNames[p.id] = p.called; });
    entities.push({
      type: 'select', id: 'picture_profile',
      payload: withSelect({
        name: 'Picture Profile',
        command_topic: topic.command('picture_profile'),
        state_topic: topic.telemetry,
        icon: 'mdi:palette-outline'
      }, namedSelect(profIds, profNames, 'value_json.get("picture_profile")'))
    });
  }

  // The TV's own channels (lib/tvchannels), only where it has some. The state
  // is the option itself, so no template has the whole list in it.
  if (opts.tvChannels && opts.tvChannels.length) {
    entities.push({
      type: 'select', id: 'channel',
      payload: {
        name: 'Channel',
        command_topic: topic.command('tvChannel'),
        state_topic: topic.state('tv_channel'),
        options: opts.tvChannels,
        icon: 'mdi:television-classic'
      }
    });
    entities.push({
      type: 'button', id: 'channel_up',
      payload: { name: 'Channel Up', command_topic: topic.command('channel'), payload_press: 'up', icon: 'mdi:chevron-up' }
    });
    entities.push({
      type: 'button', id: 'channel_down',
      payload: { name: 'Channel Down', command_topic: topic.command('channel'), payload_press: 'down', icon: 'mdi:chevron-down' }
    });
  }

  // The power of the USB sockets (lib/usbpower), such as for a light in one. Only where the TV has the switches.
  if (opts.usbPower) {
    entities.push({
      type: 'switch', id: 'usb_power',
      payload: {
        name: 'USB Power',
        command_topic: topic.command('usbPower'),
        state_topic: topic.telemetry,
        value_template: '{{ "ON" if value_json.usbPowered else "OFF" }}',
        payload_on: 'on',
        payload_off: 'off',
        state_on: 'ON',
        state_off: 'OFF',
        icon: 'mdi:usb-port'
      }
    });
  }

  // PicCap's screen capture, which feeds an ambient light. Only while PicCap
  // answers: the server publishes its state, and nothing at all without it.
  if (opts.piccap) {
    entities.push({
      type: 'switch', id: 'piccap',
      payload: {
        name: 'PicCap Capture',
        command_topic: topic.command('piccap/power'),
        state_topic: topic.state('piccap/power'),
        payload_on: 'ON',
        payload_off: 'OFF',
        icon: 'mdi:television-ambient-light'
      }
    });
  }

  // Hue Sync's streaming to a Philips Ambience light, offered the same way:
  // only while the app's service answers.
  if (opts.huesync) {
    entities.push({
      type: 'switch', id: 'huesync',
      payload: {
        name: 'Hue Sync',
        command_topic: topic.command('huesync/power'),
        state_topic: topic.state('huesync/power'),
        payload_on: 'ON',
        payload_off: 'OFF',
        icon: 'mdi:television-ambient-light'
      }
    });
  }

  if (opts.huesync && opts.huesyncSettings) {
    var hueSettings = opts.huesyncSettings;
    var hueFields = [["brightness", "number", "Brightness"], ["intensity", "select", "Intensity"], ["sync_mode", "select", "Synchronization mode"], ["current_ec", "select", "Entertainment area"], ["background_lightning_video", "switch", "Background light (video)"], ["background_lightning_games", "switch", "Background light (game)"], ["auto_start", "switch", "Automatic start"], ["auto_start_notification", "switch", "Automatic start notification"]];
    hueFields.forEach(function (field) {
      var key = field[0], type = field[1];
      if (!Object.prototype.hasOwnProperty.call(hueSettings, key)) return;
      var payload = {
        name: 'Hue Sync ' + field[2],
        command_topic: topic.command('huesync/' + key),
        state_topic: topic.state('huesync/settings'),
        value_template: '{{ value_json.' + key + ' | default(none) }}',
        icon: 'mdi:television-ambient-light'
      };
      payload.availability = [{ topic: topic.state('huesync/settings'),
        value_template: '{{ "online" if value_json.' + key + ' is not none and "' + key + '" not in (value_json.get("_stale") or [])' +
          (key === 'current_ec' ? ' and "ec_list" not in (value_json.get("_stale") or [])' : '') + ' else "offline" }}' }];
      if (type === 'number') { payload.min = 0; payload.max = 100; payload.step = 1; payload.unit_of_measurement = '%'; }
      if (type === 'switch') {
        payload.payload_on = 'ON'; payload.payload_off = 'OFF';
        payload.value_template = '{{ "ON" if value_json.' + key + ' == true else "OFF" if value_json.' + key + ' == false else none }}';
      }
      if (key === 'intensity') {
        payload.options = ['Subtle', 'Moderate', 'High', 'Extreme'];
        payload.value_template = '{{ ["Subtle", "Moderate", "High", "Extreme"][value_json.intensity | int] if value_json.intensity is not none else none }}';
        payload.command_template = '{{ {"Subtle": 0, "Moderate": 1, "High": 2, "Extreme": 3}[value] }}';
      }
      if (key === 'sync_mode') {
        payload.options = ['Video', 'Game'];
        payload.value_template = '{{ "Video" if value_json.sync_mode == "0" else "Game" if value_json.sync_mode == "1" else none }}';
        payload.command_template = '{{ "0" if value == "Video" else "1" }}';
      }
      if (key === 'current_ec') {
        if (!hueSettings.ec_list || !hueSettings.ec_list.length) return;
        // IDs remain unambiguous even when two areas share a name.
        var labels = {}, areaIds = {};
        payload.options = hueSettings.ec_list.map(function (a) {
          var label = a.name + ' (' + a.id + ')';
          labels[a.id] = label;
          areaIds[label] = a.id;
          return label;
        });
        payload.value_template = '{{ ' + JSON.stringify(labels) + '[value_json.current_ec] | default(none) }}';
        payload.command_template = '{{ ' + JSON.stringify(areaIds) + '[value] }}';
      }
      entities.push({ type: type, id: 'huesync_' + key, payload: payload });
    });
  }

  entities.push({
    type: 'binary_sensor', id: 'power',
    payload: {
      // The status topic, not telemetry's tvOff: it says off the moment the TV
      // switches off, ahead of the telemetry, and asleep once the will has
      // set it. "offline", a server that is gone, makes Power unavailable.
      name: 'Power',
      state_topic: topic.status,
      value_template: '{{ "ON" if value == "online" else "OFF" }}',
      device_class: 'power'
    }
  });

  /*
   * A real media_player card: Home Assistant's own MQTT integration has no
   * media_player platform, so this needs a separate custom integration
   * (grzegorz914/homeassistant-mqtt-media-player) that takes one discovery
   * message naming arbitrary topics and JSON keys. Off unless a TV owner
   * installs that integration and turns it on in config.json - without it
   * installed, Home Assistant ignores a platform it does not recognise, but
   * there is no reason to publish an entity most owners cannot use.
   */
  if (opts.universalMediaPlayer) {
    entities.push({ type: 'media_player', id: 'media_player', payload: mediaPlayerConfig(opts, topic) });
  }

  entities = entities.concat(lgSettingEntities(opts.lgRows, topic));

  return withSafeFields(withOffStates(entities));
}

/*
 * What each entity shows while the TV is switched off (telemetry's tvOff).
 * A reading of what is on screen says Off, asleep or not. Live measurements
 * keep reporting while the TV is off but still up (Always-on, panel
 * compensation), since the server can still take them, and go unavailable
 * once it sleeps, when the last one sent would be stale: see AWAKE_ONLY.
 * Settings and facts that stay true while the TV is off - picture mode,
 * volume, panel hours, model - keep their last value.
 */
var OFF_TEXT = ['active_app', 'play_state', 'sound_format', 'dynamic_range', 'video_signal', 'hdmi_link_mode',
                'hdmi_chroma', 'hdmi_hdcp', 'video_colorimetry', 'panel_dimming'];
var OFF_BINARY = ['hdmi_allm', 'hdmi_vrr', 'screen_saver_active', 'oled_asbl_dimmer'];
var AWAKE_ONLY = {
  soc_temperature: 1, cpu_load: 1, memory_usage: 1, swap_usage: 1, wifi_signal: 1, gpu_clock: 1,
  ambient_light: 1, download_rate: 1, upload_rate: 1
};

// Entities that send commands, which need the server awake to receive them.
var CONTROL_TYPES = { 'switch': 1, 'select': 1, 'number': 1, 'button': 1, 'text': 1, 'event': 1 };

/*
 * Whether Home Assistant shows an entity as available, from the status topic:
 * controls and live readings only while the TV is up, everything else unless
 * the server itself is gone. An entity with an availability list of its own
 * (volume and mute, from telemetry's volume_control) gets the status check
 * added to that list, with both required. Home Assistant rejects a config
 * that has the list and availability_topic together (#437), and so created
 * none of those four entities.
 */
function withAvailability(item, statusTopic) {
  var conf = item.payload;
  if (item.type === 'media_player') {
    /*
     * The integration reads the payloads literally, with no
     * availability_template. Off (Active Standby), asleep and offline all
     * read as not available, so the card shows off from the status topic as
     * soon as Power does, with only power left and Wake-on-LAN to switch it
     * on (the integration keeps it available for that when it has the TV's
     * MAC address).
     */
    conf.availability_topic = statusTopic;
    conf.payload_available = 'online';
    conf.payload_not_available = ['off', 'asleep', 'offline'];
    return conf;
  }
  var template = CONTROL_TYPES[item.type] || AWAKE_ONLY[item.id]
    ? "{{ 'online' if value in ['online', 'off'] else 'offline' }}"
    : "{{ 'offline' if value == 'offline' else 'online' }}";
  if (Array.isArray(conf.availability)) {
    // A new list: the entity's own may be shared with others.
    conf.availability = [{ topic: statusTopic, value_template: template }].concat(conf.availability);
    conf.availability_mode = 'all';
    return conf;
  }
  conf.availability_topic = statusTopic;
  conf.availability_template = template;
  conf.payload_available = 'online';
  conf.payload_not_available = 'offline';
  return conf;
}

/*
 * Suggests an initial entity_id to Home Assistant's MQTT discovery.
 * Without default_entity_id, Home Assistant derives new entity IDs from
 * the user's customized device name and area (e.g. Living Room TV Diagnostics)
 * rather than devId (e.g. lg_c9).
 */
function defaultEntityId(type, devId, itemId) {
  var devSlug = (devId || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return type + '.' + (devSlug ? devSlug + '_' : '') + itemId;
}

function withOffStates(entities) {
  var when = {};
  OFF_TEXT.forEach(function (id) { when[id] = '"Off"'; });
  OFF_BINARY.forEach(function (id) { when[id] = '"OFF"'; });
  entities.forEach(function (e) {
    var t = e.payload && e.payload.value_template;
    var m = t && when.hasOwnProperty(e.id) && /^\{\{([\s\S]*)\}\}$/.exec(t.trim());
    if (m) e.payload.value_template = '{{ ' + when[e.id] + ' if value_json.tvOff else (' + m[1].trim() + ') }}';
  });
  return entities;
}

/*
 * A field the telemetry leaves out, as most are with the TV off or nothing
 * playing, makes Home Assistant log a "Template variable warning" each time
 * a template reads it: 45,736 in four hours from four TVs (#761). So every
 * value_json.a.b in a template is read as (value_json.get('a') or {}).get('b'),
 * which gives none quietly instead. A segment called like a method, as in
 * value_json.get('x'), is left as it is.
 */
function safeFields(template) {
  return template.replace(/value_json((?:\.[A-Za-z_][A-Za-z0-9_]*)+)(\s*\()?/g, function (all, chain, call) {
    var segs = chain.slice(1).split('.');
    var method = call ? segs.pop() : null;
    var expr = 'value_json';
    segs.forEach(function (seg, i) {
      expr = i === 0 ? expr + ".get('" + seg + "')" : '(' + expr + " or {}).get('" + seg + "')";
    });
    return method ? (segs.length ? '(' + expr + ' or {})' : expr) + '.' + method + call : expr;
  });
}

function withSafeFields(entities) {
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    for (var k in o) {
      if (typeof o[k] === 'string' && /template$/.test(k)) o[k] = safeFields(o[k]);
      else walk(o[k]);
    }
  })(entities);
  return entities;
}

function filterWithholds(entities, opts) {
  opts = opts || {};
  var discPfx = opts.discPfx || 'homeassistant';
  var devId = opts.devId || 'lg_tv';
  var publishFn = opts.publishFn;
  var caps = opts.capabilities || {};

  function withhold(matches) {
    var kept = [], dropped = 0;
    for (var w = 0; w < entities.length; w++) {
      if (matches(entities[w])) {
        if (publishFn) {
          publishFn(discPfx + '/' + entities[w].type + '/' + devId + '/' +
                    entities[w].id + '/config', '', true);
        }
        dropped++;
      } else {
        kept.push(entities[w]);
      }
    }
    entities = kept;
    return dropped;
  }

  function byId() {
    var set = {}, a;
    for (a = 0; a < arguments.length; a++) set[arguments[a]] = 1;
    return function (e) { return set[e.id] === 1; };
  }

  if (!caps.hasRemoteInfo) withhold(byId('remote_battery'));

  if (!caps.hasPnwash) {
    withhold(byId('oled_short_cycles', 'oled_refresher_cycles', 'oled_failure_alerts'));
  }

  if (caps.hasGsrStressCount === false) withhold(byId('oled_gsr_stress_count'));

  if (!caps.hasCell) withhold(byId('oled_cell_type', 'tcon_firmware'));

  if (!caps.hasHdmiProc) {
    withhold(function (e) { return e.id.indexOf('hdmi_') === 0; });
  }

  if (!caps.hasMediaState) withhold(byId('play_state'));
  if (!caps.hasSoundFormat) withhold(byId('sound_format'));

  if (!caps.hasHdrStatus) withhold(byId('video_colorimetry'));

  if (!caps.socArch) withhold(byId('soc_architecture'));

  if (caps.hasLogoLight === false) withhold(byId('logo_light'));

  // Known only once the TV's settings have been read; until then both stay.
  if (caps.hasOnTimer === false) withhold(byId('on_timer'));
  if (caps.hasOffTimer === false) withhold(byId('off_timer'));

  if (!caps.thermalPresent) withhold(byId('soc_temperature'));

  if (!caps.emmcWearPresent) withhold(byId('flash_health', 'flash_wear'));

  if (!caps.hasLightSensor) withhold(byId('ambient_light'));

  if (!caps.updateCheck) withhold(byId('server_update'));
  if (!caps.hasRemoteButtons && !caps.hasMappedRemoteButtons) withhold(byId('remote_button'));

  var hdmiSeen = caps.hdmiSeen || {};
  withhold(function (e) {
    var needs = HDMI_DIAG_ONLY[e.id];
    return !!needs && !hdmiSeen[needs];
  });

  if (!caps.hasGpuClock) withhold(byId('gpu_clock'));

  if (!caps.watchHistory) withhold(byId('watch_time_today', 'watch_time_week', 'watch_top_app_today'));

  if (caps.isOled === true) withhold(byId('panel_dimming'));

  if (caps.isOled === false) {
    var oledWithheld = withhold(function (e) { return OLED_ONLY[e.id] === 1; });
    if (oledWithheld > 0) {
      console.log('mqtt: not an OLED panel, withheld ' + oledWithheld + ' panel entities');
    }
  }

  var userEnts = caps.userEntities || {};
  var offByDefault = {};
  HA_CATEGORIES.forEach(function (c) { if (c.offByDefault) offByDefault[c.id] = true; });
  var userWithheld = withhold(function (e) {
    var cat = entityCategory(e);
    // The categories off by default publish only once their switch is turned on;
    // the rest publish unless turned off.
    if (offByDefault[cat] ? userEnts[cat] !== true : userEnts[cat] === false) return true;
    var dis = userEnts.disabled;
    if (dis && (dis.indexOf(e.id) !== -1 || dis.indexOf(e.type + '.' + e.id) !== -1)) return true;
    return false;
  });
  if (userWithheld > 0) {
    console.log('mqtt: user configuration withheld ' + userWithheld + ' entities');
  }

  // The optional player already carries the channel and guide listing. Clear
  // retained sensor discovery only when the player itself will be published.
  if (entities.some(function (e) { return e.id === 'media_player'; })) {
    withhold(byId('iptv_channel', 'iptv_programme'));
  }
  return entities;
}

module.exports = {
  LG_SETTING_ENTITIES: LG_SETTING_ENTITIES,
  AWAKE_ONLY: AWAKE_ONLY,
  withAvailability: withAvailability,
  HA_CATEGORIES: HA_CATEGORIES,
  HA_ENTITIES: HA_ENTITIES,
  ENTITY_CATEGORIES: ENTITY_CATEGORIES,
  entityCategory: entityCategory,
  selectState: selectState,
  appNames: appNames,
  inputSourceNames: inputSourceNames,
  RETIRED_ENTITIES: RETIRED_ENTITIES,
  safeFields: safeFields,
  HDMI_DIAG_ONLY: HDMI_DIAG_ONLY,
  OLED_ONLY: OLED_ONLY,
  clearRetired: clearRetired,
  buildEntities: buildEntities,
  filterWithholds: filterWithholds,
  defaultEntityId: defaultEntityId,
  tvActivityState: tvActivityState,
  mediaPlayerState: mediaPlayerState
};
