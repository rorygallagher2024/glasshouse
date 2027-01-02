/*
 * lib/routes-ha.js - Home Assistant, MQTT, bar, and settings bar HTTP routes.
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var ha = require('./ha');
var msg = require('./say').msg;
var names = require('./names');
var url = require('url');

var NOT_HANDLED = null;
var applyHaConfig = null;
var changesHaConnection = null;
var madeOnTv = null;
var refuseHaOnTv = null;
var authed = null;
var barAsks = null;
/** @type {typeof import('./barpress') | null} */
var barPressModule = null;
var config = null;
var configFilePath = null;
var fromTV = null;
/** @type {typeof import('./habar') | null} */
var haBarModule = null;
/** @type {typeof import('./hacamera') | null} */
var haCameraModule = null;
/** @type {typeof import('./haentity') | null} */
var haEntityModule = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
/** @type {typeof import('./homebar') | null} */
var homebarModule = null;
var installBusyRefusal = null;
var mqttTryFn = null;
var readJsonBody = null;
/** @type {typeof import('./remotekeys') | null} */
var remoteKeysModule = null;
/** @type {typeof import('./screensavers') | null} */
var screensaversModule = null;
var send = null;
/** @type {typeof import('./settingsbar') | null} */
var settingsBarModule = null;
var validateHaSettings = null;
var writeSettings = null;

function init(ctx) {
  ctx = ctx || {};
  if (ctx.NOT_HANDLED !== undefined) NOT_HANDLED = ctx.NOT_HANDLED;
  if (ctx.applyHaConfig !== undefined) applyHaConfig = ctx.applyHaConfig;
  if (ctx.changesHaConnection !== undefined) changesHaConnection = ctx.changesHaConnection;
  if (ctx.madeOnTv !== undefined) madeOnTv = ctx.madeOnTv;
  if (ctx.refuseHaOnTv !== undefined) refuseHaOnTv = ctx.refuseHaOnTv;
  if (ctx.authed !== undefined) authed = ctx.authed;
  if (ctx.barAsks !== undefined) barAsks = ctx.barAsks;
  if (ctx.barPressModule !== undefined) barPressModule = ctx.barPressModule;
  if (ctx.config !== undefined) config = ctx.config;
  if (ctx.configFilePath !== undefined) configFilePath = ctx.configFilePath;
  if (ctx.fromTV !== undefined) fromTV = ctx.fromTV;
  if (ctx.haBarModule !== undefined) haBarModule = ctx.haBarModule;
  if (ctx.haCameraModule !== undefined) haCameraModule = ctx.haCameraModule;
  if (ctx.haEntityModule !== undefined) haEntityModule = ctx.haEntityModule;
  if (ctx.homeModule !== undefined) homeModule = ctx.homeModule;
  if (ctx.homebarModule !== undefined) homebarModule = ctx.homebarModule;
  if (ctx.installBusyRefusal !== undefined) installBusyRefusal = ctx.installBusyRefusal;
  if (ctx.mqttTryFn !== undefined) mqttTryFn = ctx.mqttTryFn;
  if (ctx.readJsonBody !== undefined) readJsonBody = ctx.readJsonBody;
  if (ctx.remoteKeysModule !== undefined) remoteKeysModule = ctx.remoteKeysModule;
  if (ctx.screensaversModule !== undefined) screensaversModule = ctx.screensaversModule;
  if (ctx.send !== undefined) send = ctx.send;
  if (ctx.settingsBarModule !== undefined) settingsBarModule = ctx.settingsBarModule;
  if (ctx.validateHaSettings !== undefined) validateHaSettings = ctx.validateHaSettings;
  if (ctx.writeSettings !== undefined) writeSettings = ctx.writeSettings;
}

function handleHaAndBarsRoute(req, res, u, pathname) {
  /* Everything the staged screen saver declared, in one answer. The saver is
     handed this one address instead of a URL per value, so a saver with eight
     readings makes one request. Only what that saver declared is served, and
     the client never names an entity. */
  if (pathname === '/api/homeassistant' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant is not configured' }));
    var haDeclared = screensaversModule ? screensaversModule.screensaverEntities() : null;
    var haNames = [];
    for (var haKey in haDeclared) {
      if (!Object.prototype.hasOwnProperty.call(haDeclared, haKey)) continue;
      if (haDeclared[haKey]) haNames.push(haKey);
    }
    if (!haNames.length) {
      return send(res, 200, JSON.stringify({ ok: true, entities: {} }));
    }
    if (!haEntityModule.configured()) {
      return send(res, 200, JSON.stringify({ ok: false, configured: false, entities: {} }));
    }

    var haIds = [];
    var haByName = {};
    for (var hn = 0; hn < haNames.length; hn++) {
      var haName = haNames[hn];
      var haId = haDeclared[haName];
      haByName[haName] = haId;
      if (haIds.indexOf(haId) === -1) haIds.push(haId);
    }

    return haEntityModule.readMany(haIds, function (r) {
      var haEntities = {};
      var haErrors = {};
      for (var i = 0; i < haNames.length; i++) {
        var name = haNames[i];
        var id = haByName[name];
        if (r.entities && r.entities[id]) {
          haEntities[name] = {
            id: id,
            state: r.entities[id].state,
            attributes: r.entities[id].attributes,
            updated: r.entities[id].updated,
            label: screensaversModule.screensaverEntityLabel(id) || undefined
          };
        } else {
          haErrors[name] = (r.errors && r.errors[id]) || 'no answer from Home Assistant';
        }
      }
      send(res, 200, JSON.stringify({
        ok: true,
        entities: haEntities,
        errors: Object.keys(haErrors).length ? haErrors : undefined
      }));
    });
  }

  /* A screen saver's own Home Assistant readings. The saver's saver.json names
     the entities it draws and the server hands it one address per name; this
     serves those and nothing else while that saver is on the TV, so a QML file
     on the TV cannot ask for anything it did not declare. */
  if (pathname.indexOf('/api/entity/') === 0) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!haEntityModule) {
      return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant is not configured' }));
    }
    var wanted = '';
    try { wanted = decodeURIComponent(pathname.slice('/api/entity/'.length)); } catch (e) {}
    var declared = screensaversModule ? screensaversModule.screensaverEntities() : null;
    var allowedId = false;
    for (var key in declared) {
      if (Object.prototype.hasOwnProperty.call(declared, key) && declared[key] === wanted) allowedId = true;
    }
    if (!allowedId) {
      return send(res, 404, JSON.stringify({
        ok: false,
        error: 'the screen saver on the TV does not declare ' + wanted.slice(0, 80)
      }));
    }
    return haEntityModule.read(wanted, function (r) {
      if (r && r.ok && screensaversModule) {
        var customLbl = screensaversModule.screensaverEntityLabel(wanted);
        if (customLbl) r.label = customLbl;
      }
      send(res, r.ok ? 200 : 502, JSON.stringify(r));
    });
  }

  // The Home Assistant tab's Try it buttons: a notification or a question sent
  // through the broker to this TV's own command topic, as Home Assistant would.
  if (pathname === '/api/mqtt/try' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var kind = body && body.kind;
      if (kind !== 'notify' && kind !== 'ask') return send(res, 400, JSON.stringify({ ok: false, error: 'unknown kind' }));
      if (!mqttTryFn) return send(res, 503, JSON.stringify({ ok: false, error: msg('srv.mqtt.tryOffline', 'Not connected to the broker.') }));
      mqttTryFn(kind, function (r) { send(res, r.ok ? 200 : 409, JSON.stringify(r)); });
    });
  }

  // Only on request. The registry may be large and its contents stay on the TV.
  if (pathname === '/api/ha/check-tv' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false }));
    if (madeOnTv(req)) return refuseHaOnTv(res);
    if (!haEntityModule || !config.mqtt || !config.mqtt.enabled) return send(res, 409, JSON.stringify({ ok: false }));
    var mqttId = (config.device && config.device.id) || 'lg_b8_tv';
    return haEntityModule.lookupMqttDevice(mqttId, function (id) {
      send(res, 200, JSON.stringify({ ok: id !== null, found: !!id }));
    });
  }

  if (pathname === '/api/ha/test' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant module not loaded' }));
      var testOpts = { url: body && body.url, token: body && body.token };
      if (body && typeof body.tlsRejectUnauthorized === 'boolean') testOpts.tlsRejectUnauthorized = body.tlsRejectUnauthorized;
      haEntityModule.test(testOpts, function (r) {
        if (r.ok && haEntityModule.status) r.status = haEntityModule.status();
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/ha/save' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant module not loaded' }));
      var haSaved = validateHaSettings(body);
      if (haSaved.errors.length) {
        return send(res, 400, JSON.stringify({ ok: false, error: haSaved.errors.join('; ') }));
      }
      if (changesHaConnection(haSaved.value) && madeOnTv(req)) return refuseHaOnTv(res);
      if (installBusyRefusal(res)) return;
      writeSettings({ homeAssistant: haSaved.value }, function (err) {
        if (err) {
          return send(res, 500, JSON.stringify({ ok: false, error: 'could not write ' + configFilePath + ': ' + err.message }));
        }
        applyHaConfig(haSaved.value);
        console.log('config: saved Home Assistant API settings to ' + configFilePath);
        send(res, 200, JSON.stringify({
          ok: true,
          enabled: typeof config.homeAssistant.enabled === 'boolean' ? config.homeAssistant.enabled : !!(config.homeAssistant.url || config.homeAssistant.token),
          url: config.homeAssistant.url || '',
          tokenSet: !!(config.homeAssistant.token),
          tlsRejectUnauthorized: config.homeAssistant.tlsRejectUnauthorized !== false,
          configured: haEntityModule.configured(),
          status: (typeof haEntityModule.status === 'function') ? haEntityModule.status() : null
        }));
      });
    });
  }

  if (pathname === '/api/ha/entities' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (madeOnTv(req)) return refuseHaOnTv(res);
    if (!haEntityModule || !haEntityModule.configured()) {
      return send(res, 200, JSON.stringify({ ok: true, configured: false, entities: [] }));
    }
    return haEntityModule.list(function (r) {
      send(res, r.ok ? 200 : 502, JSON.stringify({
        ok: !!r.ok,
        configured: true,
        entities: r.entities || [],
        // Whether this TV plays a camera's video, for the picker's labels.
        tvVideo: !!(haCameraModule && haCameraModule.videoOnTv && haCameraModule.videoOnTv()),
        tvVideoNativeOnly: !!(haCameraModule && haCameraModule.videoOnTv && haCameraModule.videoOnTv() &&
          haCameraModule.canvasVideoOnTv && !haCameraModule.canvasVideoOnTv()),
        error: r.error
      }));
    });
  }

  if (pathname === '/api/ha/bar' && req.method === 'GET' && haBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var haBarCfg = haBarModule.listConfig();
    return send(res, 200, JSON.stringify({
      ok: true,
      configured: !!(haEntityModule && haEntityModule.configured()),
      inHomeBar: !!(homeModule && homeModule.haBarInHomeBar()),
      homeBarOffered: !!(homebarModule && homebarModule.status().offered),
      entities: haBarCfg.entities,
      showHints: haBarCfg.showHints
    }));
  }

  if (pathname === '/api/ha/bar' && req.method === 'POST' && haBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    // The bar works only what is listed, so an app on the TV may not write the list.
    if (madeOnTv(req)) return refuseHaOnTv(res);
    return readJsonBody(req, res, function (body) {
      var saved;
      if (body && body.entities !== undefined) {
        saved = haBarModule.saveConfig(body.entities, typeof body.showHints === 'boolean' ? { showHints: body.showHints } : null);
      } else if (body && typeof body.showHints === 'boolean') {
        saved = haBarModule.setOptions({ showHints: body.showHints });
      } else {
        saved = haBarModule.saveConfig(body && body.entities);
      }
      if (saved.ok && saved.entities && saved.entities.length && homeModule && homeModule.haBarInHomeBar() && haBarModule.sync) {
        haBarModule.sync();
      }
      send(res, saved.ok ? 200 : 400, JSON.stringify(saved));
    });
  }

  if (pathname === '/api/ha/bar/open' && req.method === 'POST' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return haBarModule.open(function (r) {
      send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }

  if (pathname === '/api/ha/bar/state' && req.method === 'GET' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var barLocale = barAsks(u, res);
    return haBarModule.state(function (r) {
      if (r && homeModule && homeModule.surfaceTone) r.surfaceTone = homeModule.surfaceTone();
      if (r && homeModule && homeModule.transparentBars) r.transparentBars = homeModule.transparentBars();
      if (r && homeModule && homeModule.animateOverlays) r.animate = homeModule.animateOverlays();
      if (r && homeModule && homeModule.smoothScroll) r.smoothScroll = homeModule.smoothScroll();
      if (r && barLocale !== null) r.text = haBarModule.barText(barLocale);
      // For the dates under a graph, which the browser words itself.
      if (r && barLocale) r.locale = barLocale.replace(/_/g, '-');
      send(res, 200, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }
  // The bar's page asks this while out of sight, without Home Assistant being asked.
  if (pathname === '/api/ha/bar/page' && req.method === 'GET' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify({ ok: true, page: haBarModule.pageVersion() }));
  }

  // Glasshouse Home: a Home Assistant tile that steps is in focus, so Channel
  // up and down set to Brightness go to Home (lib/remotekeys.js). The TV's own pages only.
  if (pathname === '/api/home/ha-keys' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    // The tile last stepped by a channel key on webOS 11, which Home shows.
    if (req.method === 'GET') return send(res, 200, JSON.stringify({ ok: true, last: remoteKeysModule.homeAdjustLast() }));
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.setHomeAdjust(!!(body && body.on === true), function (r) { send(res, 200, JSON.stringify(r)); },
        body && typeof body.id === 'string' ? body.id : '');
    });
  }
  // A press the key filter launched a bar for, and a bar's page taking one (lib/barpress). The TV only.
  if (pathname === '/api/bar/press' && req.method === 'POST' && barPressModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      var ok = barPressModule.pressed(body && body.app, body && body.press, body && body.home);
      send(res, ok ? 200 : 400, JSON.stringify({ ok: ok }));
    });
  }
  if (pathname === '/api/bar/seen' && req.method === 'GET' && barPressModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    barPressModule.seen(String(u.query.app || ''), Number(u.query.press));
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  // Glasshouse Bar's LG Home tile where LG's Home is no app to launch (webOS 2).
  if (pathname === '/api/bar/lghome' && req.method === 'GET' && homebarModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return send(res, 200, JSON.stringify({ ok: homebarModule.openLgHome() }));
  }
  // The Input bar's Eject tile beside a USB drive.
  if (pathname === '/api/bar/eject' && req.method === 'POST' && homeModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      homeModule.ejectDrive(String(body && body.id || ''), function (r) { send(res, 200, JSON.stringify(r)); });
    });
  }
  if (pathname === '/api/bar/closed' && req.method === 'GET' && barPressModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    barPressModule.closed(String(u.query.app || ''), Number(u.query.press));
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  // The key filter's Brightness keys: a step made here, as the compositor's own call cannot read the level on webOS 4 (#1815). The TV only.
  if (pathname === '/api/remotekeys/brightness' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.brightnessFromFilter(body && body.delta, body && body.from, function (r) {
        send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false }));
      });
    });
  }
  // The key filter's Brightness keys on webOS 4: down and up, the key held here, as the filter hears no answer there. The TV only.
  if (pathname === '/api/remotekeys/brightness/hold' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.brightnessHoldFromFilter(body, function (r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r || { ok: false })); });
    });
  }
  if (pathname === '/api/remotekeys/home-assistant' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      var ok = remoteKeysModule.homeAssistantFromFilter(body && body.button, body && body.action, body && body.hold);
      send(res, ok ? 200 : 400, JSON.stringify({ ok: ok }));
    });
  }
  // The key filter's Sound output key. The TV only.
  if (pathname === '/api/remotekeys/sound-output' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    remoteKeysModule.soundOutputFromPress();
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  // The key filter's AirPlay key. The TV only.
  if (pathname === '/api/remotekeys/airplay' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    remoteKeysModule.openAirPlayFromPress();
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  // The key filter's Ambient light key: PicCap toggled here, as the dashboard does. The TV only.
  if (pathname === '/api/remotekeys/piccap' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return remoteKeysModule.piccapFromFilter(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  // The key filter's short press of a key with a hold set, handed back to LG. The TV only.
  if (pathname === '/api/remotekeys/handback' && req.method === 'POST' && remoteKeysModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      remoteKeysModule.handBackFromFilter(body && body.code, function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
    });
  }
  // The day behind an entity card's graph, for an entity on the bar.
  if (pathname === '/api/ha/bar/history' && req.method === 'GET' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return haBarModule.history(String(u.query.id || ''), function (r) {
      send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
    }, Number(u.query.hours));
  }
  if (pathname === '/api/ha/bar/act' && req.method === 'POST' && haBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    barAsks(u, res);
    return readJsonBody(req, res, function (body) {
      haBarModule.act(body && body.id, body && body.action, body && body.value, body && body.prevState, function (r) {
        send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
      });
    });
  }

  if (pathname === '/api/settingsbar' && req.method === 'GET' && settingsBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var bar = settingsBarModule.summary();
    // offered: the TV can have it, and Glasshouse can change its keys.
    var sendBar = function (keys) {
      send(res, 200, JSON.stringify({ ok: true, settingsBar: bar, offered: !!(keys && bar.allowed), writable: !!config.allowControl }));
    };
    return remoteKeysModule ? remoteKeysModule.isSupported(sendBar) : sendBar(false);
  }
  // What the panel shows, for the Settings panel tab: every control it could, and those chosen.
  if (pathname === '/api/settingsbar/controls' && settingsBarModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var sendControls = function () { settingsBarModule.list(function (r) { send(res, 200, JSON.stringify(r)); }); };
    if (req.method === 'GET') return sendControls();
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var saved = settingsBarModule.choose(body ? body.controls : undefined);
      if (!saved.ok) return send(res, 400, JSON.stringify(saved));
      sendControls();
    });
  }
  if (pathname === '/api/settingsbar/page' && req.method === 'GET' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify({ ok: true, page: settingsBarModule.pageVersion() }));
  }
  if (pathname === '/api/settingsbar/state' && req.method === 'GET' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var sbLocale = barAsks(u, res);
    return settingsBarModule.state(function (r) {
      if (r && sbLocale !== null) r.text = settingsBarModule.barText(sbLocale);
      send(res, 200, JSON.stringify(r || { ok: false, error: 'failed' }));
    }, String(u.query.view || ''), String(u.query.was || ''));
  }
  // The game page's frame rate, asked once a second while it is open.
  if (pathname === '/api/settingsbar/live' && req.method === 'GET' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return settingsBarModule.live(parseInt(u.query.since, 10), function (r) { send(res, 200, JSON.stringify(r)); });
  }
  if (pathname === '/api/settingsbar/act' && req.method === 'POST' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    barAsks(u, res);
    return readJsonBody(req, res, function (body) {
      settingsBarModule.act(body, function (r) {
        send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
      });
    });
  }
  if (pathname === '/api/settingsbar/open' && req.method === 'POST' && settingsBarModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!fromTV(req) && !config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return settingsBarModule.open(function (r) {
      send(res, r && r.ok ? 200 : 502, JSON.stringify(r || { ok: false, error: 'failed' }));
    });
  }

  return NOT_HANDLED;
}

module.exports = {
  init: init,
  handleHaAndBarsRoute: handleHaAndBarsRoute
};
