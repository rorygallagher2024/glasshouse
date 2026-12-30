/*
 * lib/routes-apps.js - Apps, services, voice, homescreen, ask, and camera HTTP routes.
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var msg = require('./say').msg;
var path = require('path');
var url = require('url');

var NOT_HANDLED = null;
/** @type {typeof import('./appdns') | null} */
var appDnsModule = null;
/** @type {typeof import('./appvpn') | null} */
var appVpnModule = null;
var appsChangedFn = null;
/** @type {typeof import('./apps') | null} */
var appsModule = null;
/** @type {typeof import('./ask') | null} */
var askModule = null;
var authed = null;
var config = null;
var fromHomebrewChannel = null;
var fromTV = null;
/** @type {typeof import('./hacamera') | null} */
var haCameraModule = null;
/** @type {typeof import('./haentity') | null} */
var haEntityModule = null;
/** @type {typeof import('./havoice') | null} */
var haVoiceModule = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
/** @type {typeof import('./homescreen') | null} */
var homeScreenModule = null;
var postGuard = null;
/** @type {typeof import('./preload') | null} */
var preloadModule = null;
var preloadWithIcons = null;
/** @type {typeof import('./inputapps') | null} */
var inputAppsModule = null;
/** @type {typeof import('./privacy') | null} */
var privacyModule = null;
/** @type {typeof import('./pushedapps') | null} */
var pushedAppsModule = null;
/** @type {typeof import('./quickaccess') | null} */
var quickAccessModule = null;
var readJsonBody = null;
var refuseUpload = null;
/** @type {typeof import('./remotekeys') | null} */
var remoteKeysModule = null;
var send = null;
var sendIconFile = null;
/** @type {typeof import('./services') | null} */
var servicesModule = null;
var tileHidingAvailable = null;
var tileHidingOffMsg = null;
var tvLang = null;
/** @type {typeof import('./volumeoverlay') | null} */
var volumeOverlayModule = null;
var writeSettings = null;

function init(ctx) {
  ctx = ctx || {};
  if (ctx.NOT_HANDLED !== undefined) NOT_HANDLED = ctx.NOT_HANDLED;
  if (ctx.appDnsModule !== undefined) appDnsModule = ctx.appDnsModule;
  if (ctx.appVpnModule !== undefined) appVpnModule = ctx.appVpnModule;
  if (ctx.appsChangedFn !== undefined) appsChangedFn = ctx.appsChangedFn;
  if (ctx.appsModule !== undefined) appsModule = ctx.appsModule;
  if (ctx.askModule !== undefined) askModule = ctx.askModule;
  if (ctx.authed !== undefined) authed = ctx.authed;
  if (ctx.config !== undefined) config = ctx.config;
  if (ctx.fromHomebrewChannel !== undefined) fromHomebrewChannel = ctx.fromHomebrewChannel;
  if (ctx.fromTV !== undefined) fromTV = ctx.fromTV;
  if (ctx.haCameraModule !== undefined) haCameraModule = ctx.haCameraModule;
  if (ctx.haEntityModule !== undefined) haEntityModule = ctx.haEntityModule;
  if (ctx.haVoiceModule !== undefined) haVoiceModule = ctx.haVoiceModule;
  if (ctx.homeModule !== undefined) homeModule = ctx.homeModule;
  if (ctx.homeScreenModule !== undefined) homeScreenModule = ctx.homeScreenModule;
  if (ctx.postGuard !== undefined) postGuard = ctx.postGuard;
  if (ctx.preloadModule !== undefined) preloadModule = ctx.preloadModule;
  if (ctx.inputAppsModule !== undefined) inputAppsModule = ctx.inputAppsModule;
  if (ctx.preloadWithIcons !== undefined) preloadWithIcons = ctx.preloadWithIcons;
  if (ctx.privacyModule !== undefined) privacyModule = ctx.privacyModule;
  if (ctx.pushedAppsModule !== undefined) pushedAppsModule = ctx.pushedAppsModule;
  if (ctx.quickAccessModule !== undefined) quickAccessModule = ctx.quickAccessModule;
  if (ctx.readJsonBody !== undefined) readJsonBody = ctx.readJsonBody;
  if (ctx.refuseUpload !== undefined) refuseUpload = ctx.refuseUpload;
  if (ctx.remoteKeysModule !== undefined) remoteKeysModule = ctx.remoteKeysModule;
  if (ctx.send !== undefined) send = ctx.send;
  if (ctx.sendIconFile !== undefined) sendIconFile = ctx.sendIconFile;
  if (ctx.servicesModule !== undefined) servicesModule = ctx.servicesModule;
  if (ctx.tileHidingAvailable !== undefined) tileHidingAvailable = ctx.tileHidingAvailable;
  if (ctx.tileHidingOffMsg !== undefined) tileHidingOffMsg = ctx.tileHidingOffMsg;
  if (ctx.tvLang !== undefined) tvLang = ctx.tvLang;
  if (ctx.volumeOverlayModule !== undefined) volumeOverlayModule = ctx.volumeOverlayModule;
  if (ctx.writeSettings !== undefined) writeSettings = ctx.writeSettings;
}

// Adds whether LG's input apps are closed while not in use, null where that is not offered.
function withInputApps(d, cb) {
  if (!inputAppsModule) return cb();
  inputAppsModule.summary(function (s) { d.inputApps = s; cb(); });
}

// GlassTunnel's VPN profiles and the apps that use them (lib/appvpn.js).
function handleAppVpn(req, res) {
  if (!appVpnModule || !appVpnModule.installed()) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
  function answer(r) {
    if (r) r.writable = !!config.allowControl;
    send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
  }
  var lang = String(url.parse(req.url, true).query.lang || '');
  if (req.method === 'GET') return appVpnModule.status(lang, answer);
  if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
  if (!config.allowControl) {
    return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
  }
  readJsonBody(req, res, function (body) { appVpnModule.change(body, lang, answer); });
}

function handleAppsAndOverlaysRoute(req, res, u, pathname) {
  if (pathname === '/api/appvpn') return handleAppVpn(req, res);

  if (pathname === '/api/apps' && req.method === 'GET') {
    return appsModule.getApps(function (d, snapshot) {
      d.tileHidingAvailable = tileHidingAvailable();
      if (!d.tileHidingAvailable) { d.systemTiles = []; d.tileHidingEnabled = false; d.hiddenCount = 0; }
      d.appVpn = !!(appVpnModule && appVpnModule.installed());
      d.tileHidingHeld = false;
      d.tileHidingOverridden = false;
      d.pushedApps = pushedAppsModule ? pushedAppsModule.status() : null;
      if (d.pushedApps && privacyModule) d.pushedApps.adblockFull = privacyModule.adBlockMode() === 'full';
      withInputApps(d, function () {
       servicesModule.getServices(function (sRes) {
        if (sRes && sRes.services) d.services = sRes.services;
        if (!preloadModule) return send(res, 200, JSON.stringify(d));
        preloadWithIcons(function (pRes) {
          d.preload = (pRes && pRes.apps) || [];
          if (!quickAccessModule) return send(res, 200, JSON.stringify(d));
          quickAccessModule.getQuickAccess(function (qa) {
            d.quickAccess = qa && qa.supported ? qa : null;
            if (!remoteKeysModule) return send(res, 200, JSON.stringify(d));
            remoteKeysModule.getRemoteKeys(function (rk) {
              d.remoteKeys = rk && rk.supported ? rk : null;
              if (!appDnsModule) return send(res, 200, JSON.stringify(d));
              appDnsModule.getAppDns(function (ad) {
                d.appDns = ad && ad.supported ? ad.apps : null;
                send(res, 200, JSON.stringify(d));
              }, snapshot);
            }, snapshot);
          }, snapshot);
        }, snapshot);
       });
      });
    });
  }

  if (pathname === '/api/apps/icon' && (req.method === 'GET' || req.method === 'HEAD')) {
    var iconAppId = u.query && u.query.id;
    return appsModule.getIconPath(iconAppId, function (iconPath) {
      if (!iconPath) return send(res, 404, JSON.stringify({ ok: false, error: 'icon not found' }));
      sendIconFile(req, res, iconPath, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      });
    });
  }

  if (pathname === '/api/apps/add-page' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.addSavedPage(body && body.address, body && body.title, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/remove-page' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.removeSavedPage(body && body.launchPointId, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  // /api/apps/rename is the name it had in 0.55.0, when only the title changed.
  if ((pathname === '/api/apps/edit-page' || pathname === '/api/apps/rename') && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.editSavedPage(body && body.launchPointId, body && body.title, body && body.address, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/uninstall' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.uninstallApp(body.id, function (r) {
        if (r && r.ok) {
          if (pushedAppsModule) pushedAppsModule.forget(body.id);
          appsChangedFn();
        }
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/pushed-apps' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      if (!pushedAppsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'pushed apps module unavailable' }));
      pushedAppsModule.setEnabled(!!(body && body.enabled), function (r) {
        if (r && r.ok && r.status && privacyModule) r.status.adblockFull = privacyModule.adBlockMode() === 'full';
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/close' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.closeRunningApp(body || {}, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if ((pathname === '/api/apps/hide' || pathname === '/api/apps/unhide') && fromHomebrewChannel()) {
    return send(res, 400, JSON.stringify({ ok: false, error: tileHidingOffMsg }));
  }
  if (pathname === '/api/apps/hide' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.hideTile(body.id, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/unhide' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      appsModule.unhideTile(body.id, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/unhide-all' && req.method === 'POST') {
    return readJsonBody(req, res, function () {
      appsModule.unhideAllTiles(function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/apps/tile-hiding' && req.method === 'POST') {
    return readJsonBody(req, res, function (body) {
      if (body && body.enabled && homeModule && homeModule.enabled()) {
        return send(res, 400, JSON.stringify({ ok: false, error: msg('srv.apps.tilesGlasshouseHome', 'Glasshouse Home hides apps itself: arrange them there') }));
      }
      appsModule.setTileHidingEnabled(body && body.enabled, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/services' && req.method === 'GET') {
    return servicesModule.getServices(function (d) { send(res, 200, JSON.stringify(d)); });
  }

  // Home Assistant voice: the key filter's press and release of a key set to it (lib/havoice).
  // The Home Assistant tab's Voice section.
  if (pathname === '/api/havoice/settings' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return haVoiceModule.status(function (st) {
      st.writable = !!config.allowControl;
      send(res, 200, JSON.stringify(st));
    });
  }
  if (pathname === '/api/havoice/settings' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      function done(r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); }
      if (body && typeof body.on === 'boolean') return haVoiceModule.setOn(body.on, done);
      if (body && typeof body.pipeline === 'string') return haVoiceModule.setPipeline(body.pipeline, done);
      if (body && typeof body.mediaPlayer === 'string') return haVoiceModule.setMediaPlayer(body.mediaPlayer, done);
      if (body && typeof body.briefCard === 'boolean') return haVoiceModule.setBriefCard(body.briefCard, done);
      done({ ok: false, error: 'on, pipeline, mediaPlayer or briefCard expected' });
    });
  }
  // A key the sound system's volume bar took on webOS 11, sent on to the app under it (lib/volumeoverlay).
  if (pathname === '/api/volumeoverlay/key' && req.method === 'POST') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      if (body && body.unexpected === true) volumeOverlayModule.keyTaken();
      volumeOverlayModule.passKey(body && body.keyCode, function (r) { send(res, 200, JSON.stringify(r)); });
    });
  }
  // The levels for that bar's page while its window is up.
  if (pathname === '/api/volumeoverlay/levels' && req.method === 'GET') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    if (req.socket) { req.socket.setTimeout(0); req.socket.setNoDelay(true); }
    return volumeOverlayModule.attach(res);
  }
  // Glasshouse Home's input asking for Home, as the TV starts or brings it to the front (lib/homeinput).
  if (pathname === '/api/home/from-input' && req.method === 'POST') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    if (!homeModule) return send(res, 200, JSON.stringify({ ok: false, off: true }));
    return readJsonBody(req, res, function (body) {
      homeModule.openFromInput(function (r) { send(res, 200, JSON.stringify(r)); }, body);
    });
  }
  // The voice card's state, for the input bar's app that draws it where the key filter cannot (webOS 4).
  if (pathname === '/api/havoice/card' && req.method === 'GET') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return send(res, 200, JSON.stringify(haVoiceModule.cardState()));
  }
  if (pathname === '/api/havoice' && req.method === 'POST') {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    return readJsonBody(req, res, function (body) {
      var done = function (r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); };
      if (body && typeof body.press === 'number') return haVoiceModule.press(body.press, done);
      if (body && typeof body.release === 'number') return haVoiceModule.release(body.release, done);
      send(res, 400, JSON.stringify({ ok: false, error: 'press or release expected' }));
    });
  }

  if (pathname === '/api/services/toggle' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      servicesModule.toggleService(body && body.id, !!(body && body.disabled), function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/homescreen/banner' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (!postGuard(req, res, 'image/jpeg', true)) return;
    if (!homeScreenModule) return refuseUpload(req, res, 'home screen module unavailable', 503);
    return homeScreenModule.uploadBanner(req, function (r) {
      if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
      send(res, 200, JSON.stringify(r));
    });
  }

  if (pathname === '/api/homescreen' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!homeScreenModule) return send(res, 503, JSON.stringify({ ok: false, error: 'home screen module unavailable' }));
      function done(r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); }
      body = body || {};
      if (typeof body.allow === 'boolean') {
        var allowHome = body.allow;
        return writeSettings({ allowHomeLayout: allowHome }, function (err) {
          if (err) return done({ ok: false, error: 'could not save setting: ' + err.message });
          config.allowHomeLayout = allowHome;
          homeScreenModule.allowChanged(allowHome, done);
        });
      }
      if (body.restore === true) return homeScreenModule.restore(done);
      if (typeof body.part === 'string') return homeScreenModule.setPart(body.part, !!body.shown, done);
      if (typeof body.banner === 'string') return homeScreenModule.setBanner(body.banner, done);
      if (typeof body.input === 'string') return homeScreenModule.setInput(body.input, !!body.onHome, done);
      done({ ok: false, error: 'part, banner, input or restore expected' });
    });
  }

  // The question app (lib/ask.js), only from the TV and only with the
  // question's token. The card is worded in the TV's language: it shows over
  // the picture, not on a dashboard that says which it wants.
  if ((pathname === '/api/ask/current' || pathname === '/api/ask/answer' || pathname === '/api/ask/progress') && askModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
    if (pathname === '/api/ask/current' || pathname === '/api/ask/progress') {
      var askLang = tvLang();
      if (askLang) /** @type {any} */ (res).glasshouseLang = askLang;
      var askToken = String((u.query || {}).token || '');
      if (pathname === '/api/ask/progress') {
        return send(res, 200, JSON.stringify({ ok: true, progress: askModule.progressFor(askToken) }));
      }
      return send(res, 200, JSON.stringify({ ok: true, question: askModule.current(askToken),
        surfaceTone: homeModule && homeModule.surfaceTone ? homeModule.surfaceTone() : undefined,
        transparent: homeModule && homeModule.transparentBars ? homeModule.transparentBars() : undefined }));
    }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
    return readJsonBody(req, res, function (body) {
      var answerToken = String(body.token || '');
      var taken = askModule.answer(answerToken, String(body.choice || ''), String(body.how || ''));
      // The answer set something going that the card follows.
      send(res, 200, JSON.stringify({ ok: true, taken: taken, progress: !!askModule.progressFor(answerToken) }));
    });
  }

  // The camera app (lib/hacamera.js), only from the TV and only with the
  // card's token. The stream is Home Assistant's, asked for with the token
  // in config.json, which the page never sees.
  if (pathname.indexOf('/api/hacamera/') === 0 && haCameraModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
    // A file of the HLS stream, asked for by the TV's player with the card's
    // token in the path, as the playlists name their files relative to it.
    var hlsPath = /^\/api\/hacamera\/hls\/([0-9a-f]+)\/(.+)$/.exec(pathname);
    if (hlsPath) {
      var hlsFolder = haCameraModule.hlsFor(hlsPath[1]);
      if (!hlsFolder || !haEntityModule) return send(res, 404, JSON.stringify({ ok: false, error: 'no stream for this card' }));
      // Once a card, the first segment the player takes: the video runs.
      if (/^segment\//.test(hlsPath[2]) && haCameraModule.firstSegment(hlsPath[1])) {
        console.log('hacamera: ' + haCameraModule.cameraFor(hlsPath[1]) + ': playing Home Assistant\'s HLS video');
      }
      return haEntityModule.relayHls(hlsFolder, hlsPath[2], u.query || {}, req, res);
    }
    var camToken = String((u.query || {}).token || '');
    if (pathname === '/api/hacamera/current') {
      return send(res, 200, JSON.stringify({ ok: true, card: haCameraModule.current(camToken),
        surfaceTone: homeModule && homeModule.surfaceTone ? homeModule.surfaceTone() : undefined,
        transparent: homeModule && homeModule.transparentBars ? homeModule.transparentBars() : undefined }));
    }
    if (pathname === '/api/hacamera/stream') {
      var camEntity = haCameraModule.cameraFor(camToken);
      if (!camEntity) return send(res, 404, JSON.stringify({ ok: false, error: 'no camera for this card' }));
      if (!haEntityModule) return send(res, 503, JSON.stringify({ ok: false, error: 'Home Assistant API not set up' }));
      // Ended with its card, should the page be slow to close.
      var camWatch = setInterval(function () {
        if (haCameraModule.cameraFor(camToken) !== camEntity) { clearInterval(camWatch); res.end(); }
      }, 2000);
      res.on('close', function () { clearInterval(camWatch); });
      res.on('finish', function () { clearInterval(camWatch); });
      return haEntityModule.streamCamera(camEntity, req, res, function (err) {
        if (err) { clearInterval(camWatch); console.log('hacamera: ' + camEntity + ': ' + err); }
      }, function () {
        haCameraModule.noteMjpegFrame(camToken);
      });
    }
    // Home Assistant's HLS stream of the card's camera, the page's video once
    // it runs. The address handed back is this server's, under the card's token.
    if (pathname === '/api/hacamera/hls-start') {
      var hlsEntity = haCameraModule.cameraFor(camToken);
      if (!hlsEntity || !haEntityModule) return send(res, 200, JSON.stringify({ ok: false }));
      return haEntityModule.cameraHls(hlsEntity, function (err, folder) {
        if (err || haCameraModule.cameraFor(camToken) !== hlsEntity) {
          if (err) console.log('hacamera: ' + hlsEntity + ': no HLS stream: ' + err);
          return send(res, 200, JSON.stringify({ ok: false }));
        }
        haCameraModule.setHls(camToken, folder);
        console.log('hacamera: ' + hlsEntity + ': Home Assistant started its HLS stream');
        send(res, 200, JSON.stringify({ ok: true, url: '/api/hacamera/hls/' + camToken + '/master_playlist.m3u8' }));
      });
    }
    // How Home Assistant can play the card's camera: a camera it offers
    // WebRTC for plays that way first, as on its dashboard.
    if (pathname === '/api/hacamera/stream-types') {
      var typesEntity = haCameraModule.cameraFor(camToken);
      if (!typesEntity || !haEntityModule) return send(res, 200, JSON.stringify({ ok: false }));
      return haEntityModule.cameraStreamTypes(typesEntity, function (err, types) {
        if (err) console.log('hacamera: ' + typesEntity + ': no stream types: ' + err);
        send(res, 200, JSON.stringify(err ? { ok: false } : { ok: true, types: types }));
      });
    }
    // WebRTC, for a camera Home Assistant has no HLS stream for (a Ring live
    // view) or offers WebRTC for: the ICE servers, the page's offer, its
    // candidates, and a poll for Home Assistant's answer and candidates.
    if (pathname === '/api/hacamera/webrtc-config') {
      var cfgEntity = haCameraModule.cameraFor(camToken);
      if (!cfgEntity || !haEntityModule) return send(res, 200, JSON.stringify({ ok: false }));
      return haEntityModule.cameraWebRtcConfig(cfgEntity, function (err, result) {
        if (err) console.log('hacamera: ' + cfgEntity + ': no WebRTC client config: ' + err);
        send(res, 200, JSON.stringify(err ? { ok: false, error: err } : { ok: true, config: result || {} }));
      });
    }
    if (pathname === '/api/hacamera/webrtc-offer') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var offerToken = String(body.token || '');
        var offerEntity = haCameraModule.cameraFor(offerToken);
        if (!offerEntity || !haEntityModule || typeof body.offer !== 'string') return send(res, 200, JSON.stringify({ ok: false }));
        var rtc = haCameraModule.startWebRtc(offerToken, function (onEvent) {
          return haEntityModule.cameraWebRtc(offerEntity, body.offer, onEvent);
        });
        console.log('hacamera: ' + offerEntity + ': WebRTC offer sent to Home Assistant');
        send(res, 200, JSON.stringify({ ok: !!rtc }));
      });
    }
    if (pathname === '/api/hacamera/webrtc-candidate') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var candToken = String(body.token || '');
        var candRtc = haCameraModule.webRtcFor(candToken);
        var candEntity = haCameraModule.cameraFor(candToken);
        if (!candRtc || !body.candidate || typeof body.candidate !== 'object') return send(res, 200, JSON.stringify({ ok: false }));
        var sendIt = function () { haEntityModule.cameraWebRtcCandidate(candEntity, candRtc.sessionId, body.candidate); };
        if (candRtc.sessionId) sendIt(); else candRtc.early.push(sendIt);
        send(res, 200, JSON.stringify({ ok: true }));
      });
    }
    // Long poll: the events from 'from' on, or waits up to 10 s for one.
    if (pathname === '/api/hacamera/webrtc-events') {
      var evRtc = haCameraModule.webRtcFor(camToken);
      if (!evRtc) return send(res, 200, JSON.stringify({ ok: false, ended: true }));
      var from = Math.max(0, parseInt((u.query || {}).from, 10) || 0);
      var answered = false;
      var answerEvents = function () {
        if (answered) return;
        answered = true;
        send(res, 200, JSON.stringify({ ok: true, events: evRtc.events.slice(from), next: evRtc.events.length,
          ended: haCameraModule.webRtcFor(camToken) !== evRtc }));
      };
      if (evRtc.events.length > from) return answerEvents();
      var evTimer = setTimeout(answerEvents, 10000);
      return evRtc.waiting.push(function () { clearTimeout(evTimer); answerEvents(); });
    }
    if (pathname === '/api/hacamera/restart') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        send(res, 200, JSON.stringify({ ok: haCameraModule.restart(String(body.token || '')) }));
      });
    }
    if (pathname === '/api/hacamera/size') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var sized = haCameraModule.resize(String(body.token || ''), body.full === true);
        send(res, 200, JSON.stringify(sized ? { ok: true, video: sized.video } : { ok: false }));
      });
    }
    // Asked for by Glasshouse Home, with no card yet and so no token.
    if (pathname === '/api/hacamera/warm') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      haCameraModule.warm();
      return send(res, 200, JSON.stringify({ ok: true }));
    }
    if (pathname === '/api/hacamera/answer') {
      if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'POST only' }));
      return readJsonBody(req, res, function (body) {
        var taken = haCameraModule.answer(String(body.token || ''), String(body.choice || ''), String(body.how || ''));
        send(res, 200, JSON.stringify({ ok: true, taken: taken }));
      });
    }
  }

  return NOT_HANDLED;
}

module.exports = {
  init: init,
  handleAppsAndOverlaysRoute: handleAppsAndOverlaysRoute
};
