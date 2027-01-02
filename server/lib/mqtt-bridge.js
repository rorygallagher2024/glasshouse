'use strict';
/*
 * lib/mqtt-bridge.js - Home Assistant MQTT discovery, state publishing, and
 * command handling, extracted from tvweb.js.
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var fs = require('fs');
var path = require('path');
var tls = require('tls');
var url = require('url');
var MiniMQTT = require('./mqtt');
var topics = require('./topics');
var ha = require('./ha');
var mqttStateModule = require('./mqtt-state');
var reconnectStatus = require('./reconnect-status');
var say = require('./say');
var msg = say.msg;
var names = require('./names');

var CONFIG = {};
var TVWEB_VERSION = '';
var luna = null;
var controls = null;
var doControl = null;
var telemetry = null;
var liveState = null;
var notificationState = null;
var oled = null;
var game = null;
/** @type {typeof import('./saved-pictures') | null} */
var savedPictures = null;
var lgSettings = null;
var history = null;
var idlePowerOff = null;
var power = null;
var piccap = null;
var huesync = null;
var pointer = null;
var remotebuttons = null;
/** @type {typeof import('./remotekeys') | null} */
var remoteKeys = null;
var iconServer = null;
var updater = null;
var askQuestion = null;
var haCamera = null;
/** @type {typeof import('./chime') | null} */
var chime = null;
var tvChannels = require('./tvchannels');
// Says which of the TV's own channels is on; does nothing until the bridge starts.
/** @type {function(): void} */
var tvChannelChanged = function () {};
var addons = null;
var glasshouseHome = null;
var iptv = null;
var playingChannel = function (_c) { return null; };
var piccapWanted = function () { return false; };
var huesyncWanted = function () { return false; };
var toInt = function (v, d) { var n = parseInt(v, 10); return isNaN(n) ? d : n; };
var hostPort = function (h, p) { return h + ':' + p; };

var piccapChanged = function () {};
var huesyncChanged = function () {};
var republishDiscovery = function () {};
var onRemoteButton = function (_button, _code, _action) {};
var onAskAnswer = null;
var onCameraEvent = null;
var iptvFrontChanged = function () {};
var iptvLineupChanged = function () {};
var tvChanged = function (_ev) {};
/** @type {function(): ({level: number | null, muted: boolean} | null)} */
var directVolumeFn = function () { return null; };
var publishNow = function () {};

var MQTT_STATUS = {
  state: 'disabled',   // disabled | connecting | connected | error
  broker: '',
  tls: false,
  detail: '',
  since: Date.now(),
  discoveryCount: null,
  lastPublish: 0
};
var activeMqttClient = null;
var activeMqttTopics = null;

function mqttStatus(state, detail) {
  if (MQTT_STATUS.state !== state) MQTT_STATUS.since = Date.now();
  MQTT_STATUS.state = state;
  MQTT_STATUS.detail = detail || '';
}

var forgetHomeAssistant = function (cb) { cb(); };

function setupHomeAssistant() {
  if (!CONFIG.mqtt || !CONFIG.mqtt.enabled || !CONFIG.mqtt.host) {
    console.log('mqtt: disabled (no host configured)');
    mqttStatus('disabled', CONFIG.mqtt && CONFIG.mqtt.enabled ? 'no broker address set' : '');
    return;
  }

  var pfx = CONFIG.mqtt.topicPrefix || 'lgtv';
  var discPfx = CONFIG.mqtt.discoveryPrefix || 'homeassistant';
  var devId = (CONFIG.device && CONFIG.device.id) || 'lg_b8_tv';
  console.log('mqtt: device id "' + devId + '", topic prefix "' + pfx + '"');
  var mqttTopics = topics(pfx);

  var devInfo = {
    identifiers: [devId],
    name: (CONFIG.device && CONFIG.device.name) || 'LG webOS TV',
    model: (CONFIG.device && CONFIG.device.model) || 'webOS TV',
    manufacturer: (CONFIG.device && CONFIG.device.manufacturer) || 'LG',
    sw_version: (CONFIG.device && CONFIG.device.sw_version) || 'webOS (tvweb)'
  };

  var useTls = !!CONFIG.mqtt.tls;
  var mqttClient = new MiniMQTT({
    host: CONFIG.mqtt.host,
    port: CONFIG.mqtt.port || (useTls ? 8883 : 1883),
    tls: useTls,
    tlsRejectUnauthorized: CONFIG.mqtt.tlsRejectUnauthorized !== false,
    username: CONFIG.mqtt.username || null,
    password: CONFIG.mqtt.password || null,
    clientId: (CONFIG.mqtt.clientId || (devId + '_tvweb')),
    /*
     * A TV without an Active Standby stage (an LCD, and an OLED not running
     * panel care) goes from Active straight to Suspend: the system sleeps
     * within milliseconds, too soon for the "off" setTvOff publishes to
     * leave, and the broker's will is the only word of it. The default (60s)
     * keepalive leaves that up to a minute and a half behind.
     */
    keepAlive: 10,
    // "offline" while the TV is on, a server that is gone: setTvOff makes it "asleep" as the TV switches off.
    will: {
      topic: mqttTopics.status,
      payload: 'offline',
      retain: true
    }
  });
  activeMqttClient = mqttClient;
  activeMqttTopics = mqttTopics;
  piccap.attachMqtt({ client: mqttClient, prefix: pfx, allowControl: CONFIG.allowControl });
  huesync.attachMqtt({ client: mqttClient, prefix: pfx, allowControl: CONFIG.allowControl });
  piccapChanged = function () {
    requestDiscoveryRepublish('PicCap status');
  };
  huesyncChanged = function () {
    requestDiscoveryRepublish('Hue Sync status');
  };
  republishDiscovery = function () {
    requestDiscoveryRepublish('configuration');
  };
  onRemoteButton = function (button, code, action) {
    if (['volume_up', 'volume_down', 'mute'].indexOf(button) === -1)
      console.log('remotebuttons: ' + button + ' button pressed (code ' + code + ')');
    if (!mqttClient || !mqttClient.connected) return;
    var payload = JSON.stringify({
      event_type: action && action !== 'press' ? button + '_' + action : button,
      button: button,
      action: action || 'press'
    });
    mqttClient.publish(mqttTopics.eventsButton, payload, false);
  };
  onAskAnswer = function (ev) {
    if (!mqttClient || !mqttClient.connected) return;
    mqttClient.publish(mqttTopics.eventsAsk, JSON.stringify(ev), false);
  };
  onCameraEvent = function (ev) {
    if (!mqttClient || !mqttClient.connected) return;
    mqttClient.publish(mqttTopics.eventsHaCamera, JSON.stringify(ev), false);
  };
  if (remotebuttons.isSupported()) {
    remotebuttons.want('mqtt', true);
  }

  MQTT_STATUS.broker = hostPort(CONFIG.mqtt.host, mqttClient.opts.port);
  MQTT_STATUS.tls = useTls;
  mqttStatus('connecting', '');

  var stateMqtt = mqttStateModule.init({
    client: mqttClient,
    prefix: pfx
  });
  stateMqtt.attach(liveState.state);

  // Every retained topic published, so an uninstall can clear them all:
  // discovery, which is what Home Assistant's entities come from, and the
  // state, update and status the broker would otherwise keep for good.
  var retained = {};
  var publishRaw = mqttClient.publish;
  mqttClient.publish = function (topic, message, retain) {
    if (retain) retained[topic] = message !== '';
    return publishRaw.call(mqttClient, topic, message, retain);
  };

  var discoveryDebounceTimer = null;
  var discoveryReasons = [];

  function requestDiscoveryRepublish(reason) {
    if (!mqttClient || !mqttClient.connected) return;
    if (reason && discoveryReasons.indexOf(reason) === -1) {
      discoveryReasons.push(reason);
    }
    if (discoveryDebounceTimer) clearTimeout(discoveryDebounceTimer);
    discoveryDebounceTimer = setTimeout(function () {
      discoveryDebounceTimer = null;
      var reasons = discoveryReasons.slice();
      discoveryReasons = [];
      if (reasons.length) {
        console.log('mqtt: ' + reasons.join(', ') + ' changed - republishing discovery');
      }
      publishDiscovery();
    }, 400);
  }

  /*
   * IPTV's lineup for the media player's browser, with each channel's
   * logo. The set last published is kept to tell a lineup that changed from
   * the guide moving on, which also reports a change.
   */
  var channelsSig = null;
  function playableChannels() {
    if (!iptv || !(CONFIG.mqtt && CONFIG.mqtt.universalMediaPlayer)) return [];
    var list = iptv.haChannels().map(function (c) {
      var item = { id: c.id, name: c.name };
      var logo = iconServer.logoUrl(c.pl, c.logo);
      if (logo) item.image = logo;
      return item;
    });
    channelsSig = JSON.stringify(list);
    return list;
  }
  // The TV's own channels, for the Channel select. Its state is sent when it changes, not with each telemetry.
  var lastTvChannel = null;
  function publishTvChannel(always) {
    if (!mqttClient.connected || !tvChannels.options().length) return;
    var now = tvChannels.state();
    if (!always && now === lastTvChannel) return;
    lastTvChannel = now;
    mqttClient.publish(mqttTopics.state('tv_channel'), now, true);
  }
  tvChannelChanged = function () { publishTvChannel(false); };
  tvChannels.init({ home: glasshouseHome, iptv: iptv, onList: function () {
    requestDiscoveryRepublish('TV channels');
    publishTvChannel(true);
  } });

  // IPTV coming to the front or leaving it affects the channel sensors and media player.
  iptvFrontChanged = function () { setTimeout(publishTelemetry, 300); };
  iptvLineupChanged = function () {
    if (!iptv || !(CONFIG.mqtt && CONFIG.mqtt.universalMediaPlayer)) return;
    var before = channelsSig;
    var now = JSON.stringify(iptv.haChannels().map(function (c) { return { id: c.id, name: c.name, image: iconServer.logoUrl(c.pl, c.logo) || undefined }; }));
    if (before !== null && now !== before) requestDiscoveryRepublish('IPTV channels');
  };

  function publishDiscovery() {
    // The Server tab renames the TV without a restart.
    devInfo.name = (CONFIG.device && CONFIG.device.name) || devInfo.name;
    ha.clearRetired(function (topic, payload, retain) {
      mqttClient.publish(topic, payload, retain);
    }, discPfx, devId);

    var universalMediaPlayer = !!(CONFIG.mqtt && CONFIG.mqtt.universalMediaPlayer);
    // media_player.config lives on its own single-level topic (see the
    // publish loop below), so turning the setting off must clear it there
    // too, or a retained config from while it was on would linger.
    if (!universalMediaPlayer) {
      mqttClient.publish(discPfx + '/media_player/' + devId + '/config', '', true);
    }

    var entities = ha.buildEntities({
      pfx: pfx,
      installedApps: telemetry.getInstalledApps(),
      channels: playableChannels(),
      tvChannels: tvChannels.options(),
      usbPower: usbPowerSeen,
      inputNames: telemetry.inputNameMap,
      pictureModes: telemetry.getPictureModes(),
      pictureProfiles: savedPictures ? savedPictures.all() : [],
      soundOutputs: telemetry.getSoundOutputs(),
      lgRows: lgsRows,
      allowPower: CONFIG.allowPower,
      isOled: oled.getIsOled(),
      piccap: piccapWanted() && piccap.getState() !== null,
      huesync: huesyncWanted() && huesync.getState() !== null,
      huesyncSettings: huesync.getSettings(),
      iconBaseUrl: iconServer.baseUrl(),
      universalMediaPlayer: universalMediaPlayer,
      mac: devInfo.connections && devInfo.connections[0][1]
    });

    entities = ha.filterWithholds(entities, {
      discPfx: discPfx,
      devId: devId,
      // Withheld entities are cleared only once the TV's capabilities are known.
      publishFn: capsSettled ? function (topic, payload, retain) {
        mqttClient.publish(topic, payload, retain);
      } : null,
      capabilities: telemetry.getCapabilities({
        updateCheck: !!(CONFIG.update && CONFIG.update.check),
        isOled: oled.getIsOled(),
        hasRemoteButtons: remotebuttons.isSupported(),
        hasMappedRemoteButtons: !!(remoteKeys && remoteKeys.homeAssistantSupported()),
        watchHistory: history.status().running,
        userEntities: (CONFIG.mqtt && CONFIG.mqtt.entities) || {}
      })
    });

    // Once the last profile is deleted.
    if (capsSettled && !entities.some(function (e) { return e.id === 'picture_profile'; })) {
      mqttClient.publish(discPfx + '/select/' + devId + '/picture_profile/config', '', true);
    }

    // A TV whose channels were all removed.
    if (tvChannels.known() && !tvChannels.options().length) {
      ['select/' + devId + '/channel', 'button/' + devId + '/channel_up', 'button/' + devId + '/channel_down'].forEach(function (path) {
        mqttClient.publish(discPfx + '/' + path + '/config', '', true);
      });
    }

    // Settings unsupported after an upgrade/removal must not leave retained controls.
    ha.HA_ENTITIES.forEach(function (entry) {
      if (!capsSettled || entry.id.indexOf('huesync_') !== 0) return;
      if (!entities.some(function (entity) { return entity.id === entry.id; })) {
        mqttClient.publish(discPfx + '/' + entry.type + '/' + devId + '/' + entry.id + '/config', '', true);
      }
    });

    for (var i = 0; i < entities.length; i++) {
      var item = entities[i];
      var conf = item.payload;
      conf.unique_id = devId + '_' + item.id;
      conf.default_entity_id = ha.defaultEntityId(item.type, devId, item.id);
      conf.device = devInfo;
      ha.withAvailability(item, mqttTopics.status);

      /*
       * grzegorz914/homeassistant-mqtt-media-player subscribes to
       * <prefix>/media_player/+/config (one level, its own object id), not
       * Home Assistant's own two-level <prefix>/<component>/<node>/<object>/
       * config - the generic shape below would never match its subscription.
       */
      var discTopic = item.type === 'media_player'
        ? discPfx + '/media_player/' + devId + '/config'
        : discPfx + '/' + item.type + '/' + devId + '/' + item.id + '/config';
      mqttClient.publish(discTopic, JSON.stringify(conf), true);
    }
    if (mqttClient.connected) MQTT_STATUS.discoveryCount = entities.length;
    console.log('mqtt: published ' + entities.length + ' Home Assistant discovery entities');
  }

  /*
   * Retained and on its own topic rather than folded into the telemetry
   * payload: Home Assistant's update entity reads the whole message as its
   * state, and this changes once a day at most while telemetry goes out every
   * few seconds.
   */
  /*
   * What the releases since the installed one bring, newest first, as whole
   * summaries: Home Assistant caps release_summary at 255 characters and drops
   * the message whole if it is longer.
   */
  function haReleaseSummary(whatsNew) {
    var out = '';
    for (var i = 0; i < whatsNew.length; i++) {
      var line = (whatsNew.length > 1 ? 'v' + whatsNew[i].version + ': ' : '') + whatsNew[i].summary;
      var next = out ? out + '\n\n' + line : line;
      if (next.length > 255) return out || line.slice(0, 254) + '\u2026';
      out = next;
    }
    return out;
  }

  function publishUpdate() {
    if (!mqttClient.connected) return;
    var upd = updater.UPDATE;
    var state = {
      // Bare: Home Assistant compares it with latest_version.
      installed_version: TVWEB_VERSION,
      title: 'Server',
      in_progress: !!upd.busy
    };
    // Left out until known rather than null, which Home Assistant rejects with
    // the whole message: before the first check, 2 minutes after start (#586).
    if (upd.latest) state.latest_version = upd.latest;
    if (upd.url) state.release_url = upd.url;
    var summary = haReleaseSummary(upd.whatsNew || []);
    if (summary) state.release_summary = summary;
    mqttClient.publish(mqttTopics.update, JSON.stringify(state), true);
  }
  updater.setPublishHandler(publishUpdate, publishDiscovery);

  // Empty retained messages remove the entities from Home Assistant, rather
  // than leaving them unavailable, and clear the rest the broker keeps. The
  // clean disconnect stops the broker publishing the "offline" will after.
  // The client has no publish acknowledgement, so this waits a moment for the
  // messages to leave.
  forgetHomeAssistant = function (cb) {
    remotebuttons.want('mqtt', false);
    if (!mqttClient.connected) return cb();
    var topics = Object.keys(retained).filter(function (t) { return retained[t]; });
    topics.forEach(function (t) { mqttClient.publish(t, '', true); });
    console.log('mqtt: cleared ' + topics.length + ' retained topics, removing this TV from Home Assistant');
    setTimeout(function () { mqttClient.disconnect(); setTimeout(cb, 500); }, 1500);
  };

  var lastPicSig = '';
  var lastSoundSig = '';
  var lastProfileSig = null;
  var lastSoundFormatCap = false;
  publishNow = function () { publishTelemetry(); };

  /*
   * A change the TV reports itself - an input or app, the picture, the volume
   * - goes to Home Assistant at once rather than at the next telemetry tick
   * (#465). Changes close together go out as one, since holding the volume key
   * sends many, and publishes stay 1.5s apart: each reads a few dozen things
   * from the TV. A change during a publish goes out after it, as that publish
   * may have read the value from before. Power has its own path, setTvOff.
   */
  var pusher = mqttStateModule.changePublisher({
    settleMs: 300, gapMs: 1500, publish: function () { publishTelemetry(); }
  });
  tvChanged = function (ev) {
    if (ev.group !== 'power' && mqttClient.connected) pusher.changed();
  };
  var lastAppSig = '';
  // The input chosen from Home Assistant, { id, until }, while the TV switches.
  var pendingInput = null;
  // The last telemetry published, to say a chosen input in at once.
  var lastPub = null;
  var lastInputSig = '';
  var lastCapSig = '';
  /*
   * Whether a telemetry read has finished since the connection, so that what
   * the TV can do is known. Until then nothing is cleared from Home Assistant:
   * its entities from before the restart are retained on the broker, and an
   * entity withheld only because its capability had not been read yet, such
   * as Sound Format on a C2 (webOS 9.2), was taken away and put back 2 s later.
   */
  var capsSettled = false;
  // Set by the first reading that has it, as the TV is asked for its switches only then.
  var usbPowerSeen = false;

  /*
   * Switched off is a state of the TV, not a loss of it. While the TV is off
   * but still up (Active Standby, for Always-on or panel compensation) the
   * status reads "off"; once it sleeps the broker publishes the will,
   * "asleep". Readings stay available through both and show a switched-off
   * TV. Controls stay available while "off", since the server can still act,
   * and not while "asleep", when a command would reach nothing. While the TV
   * is on, a dropped connection means the server died: the will is "offline".
   */
  var tvOff = false;
  function statusPayload() { return tvOff ? 'off' : 'online'; }
  var statusOnReconnect = reconnectStatus.create({
    isOff: function () { return tvOff; },
    publish: function () { if (mqttClient.connected) mqttClient.publish(mqttTopics.status, statusPayload(), true); }
  });
  function setTvOff(off) {
    if (off === tvOff) return;
    tvOff = off;
    statusOnReconnect.cancel();
    console.log('mqtt: TV switched ' + (off ? 'off' : 'on') + ' - status ' + statusPayload());
    if (mqttClient.connected) mqttClient.publish(mqttTopics.status, statusPayload(), true);
    /*
     * The will follows the switch, straight after the status and ahead of the
     * rest: a TV that goes from Active to Suspend at once is asleep within
     * milliseconds, and each step before this one is a step it may not finish.
     * A will is fixed when the connection is made, so this reconnects, and the
     * telemetry and the rest go out from the reconnect.
     */
    mqttClient.setWill(off ? 'asleep' : 'offline');
    if (mqttClient.connected) {
      publishTelemetry();
      piccap.refreshAndPublishState();
      huesync.refreshAndPublishState();
    }
  }
  liveState.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn' && typeof ev.value === 'boolean') setTvOff(!ev.value);
  });
  // The power group starts before the bridge, which waits for device
  // detection, and its first answer can come before this listener: a server
  // started in standby then reported the TV on, and missed the switch-on.
  var startPower = liveState.state.snapshot().power;
  if (startPower && typeof startPower.systemOn === 'boolean') setTvOff(!startPower.systemOn);

  /*
   * While the TV is off but still up, readings change little and nothing is
   * watching them closely, so they go out once a minute rather than every
   * telemetryIntervalMs. Switching on or off still publishes at once.
   */
  var OFF_INTERVAL_MS = 60000;
  // Kept on disk as well, so a server started while the TV is off, after a
  // deploy or a reboot into standby, still knows what was last on screen.
  var LAST_APP_FILE = '/var/lib/tvweb/last_app.json';
  var lastApp = null, lastAppId = null;
  try {
    var la = JSON.parse(fs.readFileSync(LAST_APP_FILE, 'utf8'));
    lastApp = la.app || null;
    lastAppId = la.app_id || null;
  } catch (e) {}
  var lastPublish = 0;
  function tickTelemetry() {
    if (!mqttClient.connected) return;
    if (tvOff && Date.now() - lastPublish < OFF_INTERVAL_MS) return;
    publishTelemetry();
  }

  /*
   * LG's own settings for Home Assistant, from lgsettings.js. The rows decide
   * which entities exist and a select's options, so a change in them means
   * republishing discovery. The off-by-default categories' sections are
   * collected only while their category is on: pointer and uploads with
   * other_settings, HDMI inputs with input_settings (see ha.js).
   */
  var LGS_SECTIONS = ['sound', 'devices', 'game', 'promotions', 'picture'];
  function lgsSections() {
    var ents = (CONFIG.mqtt && CONFIG.mqtt.entities) || {};
    var out = LGS_SECTIONS.slice();
    if (ents.other_settings === true) out.push('pointer', 'uploads');
    if (ents.input_settings === true) out.push('hdmi');
    return out;
  }
  var lgsRows = [];
  var lastLgsSig = '';

  // The picture profile in use, read only where any are saved.
  function currentProfile(cb) {
    if (!savedPictures) return cb(null);
    savedPictures.current(cb);
  }

  function publishTelemetry() {
    if (!mqttClient.connected) return;
    lastPublish = Date.now();
    pusher.started();
    /*
     * Not while a status is queued after a reconnect: a TV that sleeps a moment
     * later keeps what it wrote in its send buffer and sends it as it wakes, so
     * an off written here ahead of the queued one reached the broker just before
     * the on (an OLED48CX8LC, a second of off on waking).
     */
    if (!statusOnReconnect.pending()) mqttClient.publish(mqttTopics.status, statusPayload(), true);
    // The descriptions for ten minutes: re-read with the values, they were
    // a fifth of the luna-send processes an idle TV with MQTT started.
    lgSettings.collect(lgsSections(), function (ls) {
    currentProfile(function (profile) {
    telemetry.collectStats(function(s) {
      // No collection has finished yet, as when the first after a cold boot
      // runs past its limit. Retained, the stand-in would replace every
      // reading Home Assistant has with an empty one, so the last stays.
      if (s.ok === false) {
        pusher.finished();
        return;
      }
      // Over the whole interval since the last publish, whoever else reads.
      var cpuOwn = telemetry.cpuSincePublish(s.coresTotal);
      if (cpuOwn !== null) s.load = cpuOwn;
      s.lgs = {};
      ls.rows.forEach(function (r) { s.lgs[r.id] = r.type === 'switch' ? r.on : r.value; });
      var lgsSig = ls.rows.filter(function (r) {
        return ha.LG_SETTING_ENTITIES.some(function (e) { return e.row === r.id; });
      }).map(function (r) {
        return r.id + (r.choices ? ':' + r.choices.map(function (c) { return c.value; }).join('|') : '');
      }).join(',');
      if (lgsSig !== lastLgsSig) {
        lastLgsSig = lgsSig;
        lgsRows = ls.rows;
        if (lastLgsSig) {
          requestDiscoveryRepublish('LG settings');
        }
      }
      if (s.usbPower !== undefined && !usbPowerSeen) {
        usbPowerSeen = true;
        requestDiscoveryRepublish('USB power');
      }
      s.picture_profile = profile;
      liveState.reconcile(s);
      // A Sonos set in the TV's place is what Home Assistant's volume and mute set, so its level is what they show.
      var direct = directVolumeFn();
      if (direct) {
        s.volume = direct.level;
        s.muted = direct.muted;
        s.volume_control = 'level';
      }
      s.tvOff = tvOff;
      s.watch = history.summary();
      /*
       * Switched off, the TV has no foreground app, which left Input Source
       * and Launch App reading unknown. They keep the last input and app
       * instead, as the TV itself does when it comes back on. Only the
       * published copy is filled in: the state cache above stays as reported.
       */
      var piccapState = piccap.getState();
      if (piccapState) s.piccap = { power: piccapState.isRunning };
      var huesyncState = huesync.getState();
      if (huesyncState) s.huesync = { streaming: huesyncState.isStreaming };
      if (!tvOff) {
        if ((s.app && s.app !== lastApp) || (s.app_id && s.app_id !== lastAppId)) {
          lastApp = s.app || lastApp;
          lastAppId = s.app_id || lastAppId;
          try {
            fs.writeFileSync(LAST_APP_FILE, JSON.stringify({ app: lastApp, app_id: lastAppId }), 'utf8');
          } catch (e) {}
        }
      } else {
        if (!s.app && lastApp) s.app = lastApp;
        if (!s.app_id && lastAppId) s.app_id = lastAppId;
      }
      /*
       * Retained, so Home Assistant restarting reads the TV as it last was
       * rather than every entity as unknown. Without the installed apps, the
       * temperature history or the CPU times: no entity reads them, the app select's
       * options travel in discovery, and Home Assistant runs every entity's
       * template over the whole message, so its size is paid for once per
       * entity on each publish.
       */
      var pub = {};
      for (var pk in s) if (pk !== 'apps' && pk !== 'temps' && pk !== 'cpuTimes') pub[pk] = s[pk];
      /*
       * What Input Source shows: the input just chosen, until the TV reports it
       * or 10 s have passed. A B8 (webOS 4.4) took about 4 s to switch and
       * meanwhile reported the input it was leaving, so the select jumped back
       * to that before showing the new one.
       */
      if (pendingInput && (s.app === pendingInput.id || Date.now() > pendingInput.until)) pendingInput = null;
      pub.input_source = pendingInput ? pendingInput.id : s.app;
      var currentChannel = iptv && iptv.nowPlaying();
      pub.tvActivity = ha.tvActivityState(s, currentChannel);
      lastPub = pub;
      mqttClient.publish(mqttTopics.telemetry, JSON.stringify(pub), true);
      publishTvChannel(false);
      if (CONFIG.mqtt.universalMediaPlayer) {
        mqttClient.publish(mqttTopics.state('media_player'), JSON.stringify(ha.mediaPlayerState(pub, iconServer.baseUrl(), playingChannel(currentChannel))), true);
      }
      MQTT_STATUS.lastPublish = Date.now();
      pusher.finished();
      /*
       * The picture modes a set will accept change with the source's dynamic
       * range, and a select whose options cannot be applied is worse than no
       * select - Home Assistant would offer SDR modes against Dolby Vision
       * content and every one of them would be refused. The options live in
       * the discovery payload, so a changed set means republishing it.
       */
      var sig = ((s.picture && s.picture.modes) || []).map(function (m) {
        return m.value;
      }).join(',');
      if (sig && sig !== lastPicSig) {
        lastPicSig = sig;
        requestDiscoveryRepublish('picture modes');
      }
      // Picture Profile's options are the names of the profiles saved.
      var profileSig = savedPictures ? JSON.stringify(savedPictures.all()) : '';
      if (profileSig !== lastProfileSig) {
        var firstProfiles = lastProfileSig === null;
        lastProfileSig = profileSig;
        if (!firstProfiles) requestDiscoveryRepublish('picture profiles');
      }
      // The Sound Output select's options are the outputs the TV offers, also
      // in discovery: the first answer replaces the list of every output.
      var soundSig = telemetry.getSoundOutputs().join(',');
      if (soundSig && soundSig !== lastSoundSig) {
        lastSoundSig = soundSig;
        requestDiscoveryRepublish('sound outputs');
      }
      // The Sound Format sensor appears once the TV has answered the call.
      var soundFormatCap = telemetry.hasSoundFormat();
      if (soundFormatCap && !lastSoundFormatCap) {
        lastSoundFormatCap = true;
        requestDiscoveryRepublish('sound format');
      }
      // Input Source's options are the names the TV's settings give its HDMI
      // inputs, also in discovery. A renamed input updates the selector.
      var inNames = telemetry.inputNameMap;
      var inputSig = Object.keys(inNames).sort().map(function (k) {
        return k + '=' + inNames[k];
      }).join(',');
      if (inputSig !== lastInputSig) {
        lastInputSig = inputSig;
        requestDiscoveryRepublish('input names');
      }
      // Launch App's options are the installed apps, and live in discovery too.
      var appSig = telemetry.getInstalledApps().map(function (a) { return a.id; }).sort().join(',');
      if (appSig && appSig !== lastAppSig) {
        var hadApps = lastAppSig;
        lastAppSig = appSig;
        if (hadApps) {
          requestDiscoveryRepublish('installed apps');
        }
      }
      /*
       * The HDMI diagnostics and the play state only appear once a source has
       * been active, so a set that started on the Home screen looks incapable
       * at first connect. Publishing again each time one of them shows for the
       * first time turns that entity on; nothing is ever unlatched, so this
       * settles rather than flapping.
       */
      /*
       * The network address goes into the device's own record, where Home
       * Assistant shows it and its Wake-on-LAN integration can take it from:
       * the one way to reach the TV once it is asleep. Discovery is sent
       * again the first time it is known.
       */
      if (s.mac && !devInfo.connections) {
        devInfo.connections = [['mac', s.mac]];
        requestDiscoveryRepublish('network address');
      }
      var cap = telemetry.getCapabilitySignature();
      if (cap !== lastCapSig || !capsSettled) {
        lastCapSig = cap;
        capsSettled = true;
        requestDiscoveryRepublish('capabilities');
      }
    });
    });
    }, 0, 600000);
  }

  mqttClient.on('connect', function() {
    MQTT_STATUS.discoveryCount = null;
    MQTT_STATUS.lastPublish = 0;
    mqttStatus('connected', '');
    flushMqttErrorRepeats();
    console.log('mqtt: connected to ' + hostPort(CONFIG.mqtt.host, mqttClient.opts.port) +
                (useTls ? ' (tls)' : ' (plaintext)'));
    statusOnReconnect.connected();
    // Republish the in-memory state because broker retention is not assumed.
    stateMqtt.publishSnapshot();
    // Do not assert a guessed screen state before the TV reports one.
    // Resolve the panel type first: publishDiscovery filters on it, and on a
    // first connect it would otherwise still be undetermined.
    // The app select's options come from listApps, which on a first connect
    // has not been scanned yet - without this it publishes the fallback list.
    // Each read through the luna queue's first lane: behind the start's other
    // calls, the first discovery came 6 s after the connection on a B8.
    oled.detectOled(function (isOled) {
      var afterOled = function () {
        telemetry.detectLogoLight(function () {
          telemetry.refreshInstalledApps(function () {
            // The Input Source select's options are the names the TV gives its
            // HDMI inputs, so read them before publishing its discovery.
            telemetry.refreshInputNames(function () { publishDiscovery(); }, true);
          }, true);
        }, true);
      };
      if (isOled && oled.hasGsrStressCount() === null) oled.readOledProtections(afterOled, true);
      else afterOled();
    });
    mqttClient.subscribe(mqttTopics.commands + '#');
    publishTelemetry();
    piccap.refreshAndPublishState(true);
    huesync.refreshAndPublishState(true);
    publishUpdate();
    if (wantsTvChannel()) {
      tvChannels.read();
      glasshouseHome.followChannel();
      publishTvChannel(true);
    }
  });

  /*
   * One JSON command from the media_player integration (see ha.js,
   * mediaPlayerConfig): {key: value}, one key at a time. Most of its keys are
   * already a doControl action name, by design - power, screen and playback
   * are the only ones that need translating into one of doControl's own.
   */
  function handleMediaPlayerCommand(key, value) {
    var controlAction = key, controlValue = value;
    // An item picked in the media browser: the integration sends it as play_media once a channel is listed.
    if (key === 'playMedia') {
      var pick = value && typeof value === 'object' ? value : {};
      var pickId = String(pick.id || '');
      if (pick.type === 'channel') {
        var colon = pickId.indexOf(':');
        return glasshouseHome.playChannel(pickId.slice(0, colon), pickId.slice(colon + 1), function (r) {
          if (!r || r.ok === false) console.error('mqtt: could not play channel ' + pickId + ': ' + ((r && r.error) || 'unknown error'));
          setTimeout(publishTelemetry, 1500);
        });
      }
      if (pick.type === 'app') { controlAction = 'launch_app'; controlValue = pickId; }
      else return console.error('mqtt: media player cannot play ' + String(pick.type));
    } else if (key === 'openInternetTv') {
      return glasshouseHome.openInternetTv(function (r) {
        if (!r || r.ok === false) console.error('mqtt: could not open IPTV: ' + ((r && r.error) || 'unknown error'));
        setTimeout(publishTelemetry, 1500);
      });
    } else if (key === 'power') { controlAction = value ? 'powerOn' : 'powerOff'; controlValue = null; }
    else if (key === 'screen') { controlAction = value ? 'screenOn' : 'screenOff'; controlValue = null; }
    // The TV's Sound Mode row, the same lgsettings action the native Sound Mode select sends.
    else if (key === 'soundMode') { controlAction = 'lgSetting'; controlValue = { id: 'soundMode', value: value }; }
    doControl(controlAction, controlValue, function (r) {
      if (!r || r.ok === false) {
        console.error('mqtt: media player command ' + key + ' failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
      }
      setTimeout(publishTelemetry, 400);
    });
  }

  mqttClient.on('message', function(topic, payload, kept) {
    if (topic.indexOf(mqttTopics.commands) !== 0) return;
    // One the broker kept comes again at every connection: the TV would switch off or restart each time.
    if (kept && /^(powerOff|reboot)$/.test(topic.substring(mqttTopics.commands.length))) {
      return console.log('mqtt: command ignored: a retained ' + topic.substring(mqttTopics.commands.length) + ', kept by the broker. Publish it without retain.');
    }
    // A command from Home Assistant is someone using the TV.
    idlePowerOff.used();
    var action = topic.substring(mqttTopics.commands.length);
    // Who can reach the TV is for the dashboard and config.json, not for the broker's other clients.
    if (/^(setNetworkDebuggerAllowed|setDashboardPort)$/.test(action)) {
      return console.log('mqtt: command refused: ' + action + ' cannot be sent over MQTT');
    }
    var val = payload ? payload.trim() : '';
    // Typed text can be a password, what an add-on is sent is between it and
    // Home Assistant, and a notification or question can say anything, so only
    // their length is logged.
    console.log('mqtt: command received: ' + action + ' -> ' +
                (/^(keyboardText|addon|toast|ask|notify|notify\/.*)$/.test(action) ? (payload || '').length + ' characters' : val));
    if (action === 'input' && val) {
      pendingInput = { id: val, until: Date.now() + 10000 };
      /*
       * Said at once, not at the next telemetry: Home Assistant shows the
       * choice, then puts back the state it last heard until a new one comes,
       * and while it shows the old input, choosing that again sends nothing.
       */
      if (lastPub) {
        lastPub.input_source = val;
        mqttClient.publish(mqttTopics.telemetry, JSON.stringify(lastPub), true);
      }
    }

    if (piccap.handleMqttCommand(action, val)) return;
    if (huesync.handleMqttCommand(action, val)) return;

    // A held arrow sends a stream of keys, and a telemetry read after each one
    // would queue a dozen luna calls per key. A key that changes the app
    // reaches Home Assistant through the foreground-app subscription.
    if (action === 'rcu' || action === 'keyboardKey') {
      doControl(action, val, function () {});
      return;
    }

    // Untrimmed: a space typed at either end is part of the text.
    if (action === 'keyboardText') {
      doControl(action, payload || '', function () {});
      return;
    }

    if (action === 'screen') {
      var turnOff = (val.toUpperCase() === 'OFF');
      doControl(turnOff ? 'screenOff' : 'screenOn', null, function() {});
      return;
    }

    if (action === 'reboot') {
      doControl('reboot', null, function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: reboot failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: reboot initiated');
        }
      });
      return;
    }

    if (action === 'powerOff') {
      doControl('powerOff', null, function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: powerOff failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: powerOff initiated');
        }
      });
      return;
    }

    if (action === 'powerOn') {
      doControl('powerOn', null, function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: powerOn failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: powerOn initiated');
        }
      });
      return;
    }

    if (action === 'mute') {
      doControl('mute', val.toUpperCase() === 'ON', function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: mute change failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'volume') {
      doControl('volume', toInt(val, 10), function (r) {
        if (!r || r.ok === false) {
          console.error('mqtt: volume change failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'input') {
      doControl('input', val.toLowerCase().replace(/\s+/g, ''), function() {
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    // LG's On or Off Timer, switched on or off: powerTimer/on or powerTimer/off.
    if (action === 'powerTimer/on' || action === 'powerTimer/off') {
      doControl('powerTimer', { timer: action.substring(11), enabled: val.toUpperCase() === 'ON' }, function (r) {
        if (!r || !r.ok) {
          console.error('mqtt: ' + action + ' failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    // One of LG's own settings: lgs/<row>, as ha.js publishes them.
    if (action.indexOf('lgs/') === 0) {
      var lgsRow = action.substring(4);
      var lgsCur = lgsRows.filter(function (r) { return r.id === lgsRow; })[0];
      if (!lgsCur) return;
      var lgsVal = lgsCur.type === 'switch' ? { id: lgsRow, on: val.toUpperCase() === 'ON' }
                 : lgsCur.type === 'number' ? { id: lgsRow, value: toInt(val, lgsCur.value) }
                 : { id: lgsRow, value: val };
      doControl('lgSetting', lgsVal, function (r) {
        if (!r || !r.ok) {
          console.error('mqtt: ' + lgsRow + ' failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        }
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'weather') {
      // Cached for Glasshouse Home to poll; nothing on the TV to control.
      if (glasshouseHome) glasshouseHome.setWeather(val);
      return;
    }

    // Lines under Glasshouse Home's clock, kept like the weather.
    if (action === 'homeInfo') {
      if (glasshouseHome) glasshouseHome.setHomeInfo(val);
      return;
    }
    if (action === 'homeBoard') {
      if (glasshouseHome) glasshouseHome.setHomeBoard(val);
      return;
    }

    if (action === 'toast') {
      doControl('toast', val, function (r) { if (r && r.ok && chime) chime.play(); });
      return;
    }

    // A question with buttons (lib/ask.js), answered on events/ask.
    // Refused with controls off, as doControl refuses the other commands: it
    // installs and opens an app.
    if (action === 'ask') {
      if (!CONFIG.allowControl) return console.error('mqtt: ask failed: ' + msg('srv.controlsOff', 'controls disabled in config'));
      askQuestion.ask(val, function (r) {
        if (!r || !r.ok) console.error('mqtt: ask failed: ' + ((r && r.error) || 'unknown error'));
      });
      return;
    }
    if (action === 'askClose') {
      askQuestion.close(val);
      return;
    }

    // A Home Assistant camera on the screen (lib/hacamera.js), what became
    // of it on events/haCamera. Refused with controls off, as ask is.
    if (action === 'haCamera') {
      if (!CONFIG.allowControl) return console.error('mqtt: haCamera failed: ' + msg('srv.controlsOff', 'controls disabled in config'));
      haCamera.show(val, function (r) {
        if (!r || !r.ok) console.error('mqtt: haCamera failed: ' + ((r && r.error) || 'unknown error'));
      });
      return;
    }
    // One of the TV's own channels, by its option in the select, its number or its name.
    if (action === 'tvChannel') {
      if (!CONFIG.allowControl) return console.error('mqtt: tvChannel failed: ' + msg('srv.controlsOff', 'controls disabled in config'));
      tvChannels.tune(val, function (id, cb) { doControl('openChannel', id, cb); }, function (r) {
        if (!r || r.ok === false) console.error('mqtt: tvChannel failed: ' + ((r && r.error) || 'unknown error'));
        // Said again either way: Home Assistant has moved the select already, and a refused channel puts it back.
        setTimeout(function () { publishTvChannel(true); }, r && r.ok ? 4000 : 0);
      });
      return;
    }
    if (action === 'haCameraClose') {
      haCamera.close(val);
      return;
    }

    // A message to an add-on (lib/addons.js). Refused with controls off, as
    // ask is: it can open one.
    if (action === 'addon') {
      if (!CONFIG.allowControl) return console.error('mqtt: addon failed: ' + msg('srv.controlsOff', 'controls disabled in config'));
      addons.receive(val, function (r) {
        if (!r || !r.ok) console.error('mqtt: addon failed: ' + ((r && r.error) || 'unknown error'));
      });
      return;
    }

    // notify/<type>, the text optionally opening with ":icon:", or JSON
    // {"message": ..., "sound": ...} (lib/chime.js).
    if (action === 'notify' || action.indexOf('notify/') === 0) {
      var notice = chime ? chime.parseNotice(val) : { text: val, sound: undefined };
      doControl('toast', { type: action.substring(7) || 'standard', text: notice.text }, function (r) {
        if (!r || !r.ok) return console.error('mqtt: ' + action + ' failed: ' + ((r && r.error) || 'unknown error'));
        if (chime) chime.play(notice.sound);
      });
      return;
    }

    if (action === 'update') {
      // Home Assistant's update entity sends `install`. Anything else on this
      // topic is read as a request to look rather than to install, so an
      // automation can refresh the entity without upgrading the TV.
      if (val.toLowerCase() !== 'install') {
        doControl('updateCheck', null, function () {});
        return;
      }
      doControl('update', null, function (r) {
        if (!r || !r.ok) {
          console.error('mqtt: update failed: ' + ((r && (r.error || r.errorText)) || 'unknown error'));
        } else {
          console.log('mqtt: update initiated');
        }
      });
      return;
    }

    // A profile's id, from the select, or its name as an automation may write it.
    if (action === 'picture_profile') {
      var profiles = savedPictures ? savedPictures.all() : [];
      var wantedProfile = profiles.filter(function (p) { return p.id === val; })[0] ||
        profiles.filter(function (p) { return p.called.toLowerCase() === val.toLowerCase(); })[0];
      if (!wantedProfile) return console.error('mqtt: there is no picture profile called ' + val);
      doControl('pictureApply', wantedProfile.id, function (r) {
        if (!r || !r.ok) console.error('mqtt: picture profile ' + wantedProfile.called + ' not used: ' + ((r && r.error) || 'unknown error'));
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'refresher') {
      var sch = (val.toLowerCase() === 'schedule' || val.toLowerCase() === 'on');
      doControl(sch ? 'refresherSchedule' : 'refresherCancel', null, function() {
        setTimeout(publishTelemetry, 400);
      });
      return;
    }

    if (action === 'media_player') {
      if (!CONFIG.mqtt.universalMediaPlayer) return;
      var mpCommand;
      try {
        mpCommand = JSON.parse(String(payload));
      } catch (e) {
        console.error('mqtt: media player command was not valid JSON: ' + e.message);
        return;
      }
      for (var mpKey in mpCommand) handleMediaPlayerCommand(mpKey, mpCommand[mpKey]);
      return;
    }

    doControl(action, val, function() {
      setTimeout(publishTelemetry, 400);
    });
  });

  /*
   * A connection attempt fails every 5 seconds while the broker is
   * unreachable, and each one arrives here with the same message. Logging all
   * of them wrote ~17,000 identical lines a day to flash for as long as the
   * outage lasted. Repeats are counted instead, and the total is reported once
   * the message changes or the client connects - the fact worth having is how
   * long it went on, not each attempt.
   */
  var lastMqttError = null;
  var mqttErrorRepeats = 0;

  function flushMqttErrorRepeats() {
    if (mqttErrorRepeats) {
      console.error('mqtt: last error repeated ' + mqttErrorRepeats + ' more time' +
                    (mqttErrorRepeats === 1 ? '' : 's'));
      mqttErrorRepeats = 0;
    }
    lastMqttError = null;
  }

  mqttClient.on('error', function(err) {
    mqttStatus('error', err.message);
    if (err.message === lastMqttError) { mqttErrorRepeats++; return; }
    flushMqttErrorRepeats();
    lastMqttError = err.message;
    console.error('mqtt: ' + err.message);
  });

  /* A socket error destroys the socket, so 'close' follows it. The error text
     is the part worth reporting, so it stands until the next connect. */
  mqttClient.on('close', function() {
    if (MQTT_STATUS.state !== 'error') mqttStatus('connecting', msg('srv.mqtt.dropped', 'connection dropped, retrying'));
  });

  process.on('SIGTERM', function() {
    pointer.stop();
    remotebuttons.stop();
    iconServer.stop();
    if (mqttClient) mqttClient.disconnect();
    process.exit(0);
  });
  process.on('SIGINT', function() {
    pointer.stop();
    remotebuttons.stop();
    iconServer.stop();
    if (mqttClient) mqttClient.disconnect();
    process.exit(0);
  });

  var intervalMs = CONFIG.mqtt.telemetryIntervalMs || 10000;
  setInterval(tickTelemetry, intervalMs);

  liveState.start();
  liveState.startGroup('surface');
  liveState.startGroup('focus');
  liveState.startGroup('keyboard');
  notificationState.start();
  mqttClient.connect();
}

function init(deps) {
  deps = deps || {};
  if (typeof deps.directVolume === 'function') directVolumeFn = deps.directVolume;
  CONFIG = deps.config || {};
  TVWEB_VERSION = deps.version || '';
  luna = deps.luna || null;
  controls = deps.controls || null;
  doControl = deps.doControl || null;
  telemetry = deps.telemetry || null;
  liveState = deps.liveState || null;
  notificationState = deps.notificationState || null;
  oled = deps.oled || null;
  game = deps.game || null;
  savedPictures = deps.savedPictures || null;
  lgSettings = deps.lgSettings || null;
  history = deps.history || null;
  idlePowerOff = deps.idlePowerOff || null;
  power = deps.power || null;
  piccap = deps.piccap || null;
  huesync = deps.huesync || null;
  pointer = deps.pointer || null;
  remotebuttons = deps.remotebuttons || null;
  remoteKeys = deps.remoteKeys || null;
  iconServer = deps.iconServer || null;
  updater = deps.updater || null;
  askQuestion = deps.askQuestion || null;
  haCamera = deps.haCamera || null;
  chime = deps.chime || null;
  addons = deps.addons || null;
  glasshouseHome = deps.glasshouseHome || null;
  iptv = deps.iptv || null;
  if (deps.playingChannel) playingChannel = deps.playingChannel;
  if (deps.piccapWanted) piccapWanted = deps.piccapWanted;
  if (deps.huesyncWanted) huesyncWanted = deps.huesyncWanted;
  if (deps.toInt) toInt = deps.toInt;
  if (deps.hostPort) hostPort = deps.hostPort;
}

function getStatus() {
  if (activeMqttClient && activeMqttClient.connected && activeMqttClient.latencyMs != null) {
    MQTT_STATUS.latencyMs = activeMqttClient.latencyMs;
  } else {
    MQTT_STATUS.latencyMs = null;
  }
  return MQTT_STATUS;
}

function publishSoundOutputRestored(event) {
  if (!activeMqttClient || !activeMqttClient.connected || !activeMqttTopics) return;
  activeMqttClient.publish(activeMqttTopics.eventsSoundOutputRestored, JSON.stringify(event), false);
}

function mqttTry(kind, cb) {
  var c = activeMqttClient;
  if (!c || !c.connected || !activeMqttTopics) {
    return cb({ ok: false, error: msg('srv.mqtt.tryOffline', 'Not connected to the broker.') });
  }
  if (kind === 'ask') {
    c.publish(activeMqttTopics.command('ask'), JSON.stringify({
      id: 'glasshouse-test',
      title: msg('srv.mqtt.tryAskTitle', 'Can you see this question?'),
      message: msg('srv.mqtt.tryAskMessage', 'A test from Glasshouse, sent through your MQTT broker. Answer it with the remote.'),
      timeout: 30
    }), false);
  } else {
    c.publish(activeMqttTopics.command('notify'),
      msg('srv.mqtt.tryNotify', 'This came through your MQTT broker, as one from Home Assistant would.'), false);
  }
  cb({ ok: true });
}

// Whether Home Assistant is shown the TV's channels: with MQTT on, and neither the select nor the Controls switched off.
function wantsTvChannel() {
  var m = CONFIG && CONFIG.mqtt, ents = (m && m.entities) || {}, off = ents.disabled || [];
  return !!(m && m.enabled && m.host && glasshouseHome) && ents.controls !== false &&
    off.indexOf('channel') === -1 && off.indexOf('select.channel') === -1;
}

module.exports = {
  init: init,
  wantsTvChannel: wantsTvChannel,
  onTvChannelChanged: function () { tvChannelChanged(); },
  start: setupHomeAssistant,
  getStatus: getStatus,
  publishSoundOutputRestored: publishSoundOutputRestored,
  mqttTry: mqttTry,
  forget: function (cb) { forgetHomeAssistant(cb); },
  republishDiscovery: function () { republishDiscovery(); },
  onPiccapChanged: function () { piccapChanged(); },
  onHuesyncChanged: function () { huesyncChanged(); },
  onRemoteButton: function (button, code, action) { onRemoteButton(button, code, action); },
  onAskAnswer: function (ev) { if (onAskAnswer) onAskAnswer(ev); },
  onCameraEvent: function (ev) { if (onCameraEvent) onCameraEvent(ev); },
  onIptvFrontChanged: function () { iptvFrontChanged(); },
  onIptvLineupChanged: function () { iptvLineupChanged(); },
  onTvChanged: function (ev) { tvChanged(ev); },
  publishNow: function () { publishNow(); }
};
