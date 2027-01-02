/*
 * lib/routes-media.js - Audio, media, screensaver, art, community, picture, game, and privacy HTTP routes.
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var msg = require('./say').msg;
var names = require('./names');
var say = require('./say');
var url = require('url');

var NOT_HANDLED = null;
/** @type {typeof import('./addons') | null} */
var addonsModule = null;
/** @type {typeof import('./art') | null} */
var artModule = null;
/** @type {typeof import('./audio') | null} */
var audioModule = null;
var authed = null;
/** @type {typeof import('./btaudio') | null} */
var btAudioModule = null;
/** @type {typeof import('./catalog') | null} */
var catalogModule = null;
/** @type {typeof import('./clock') | null} */
var clockModule = null;
var config = null;
/** @type {typeof import('./controls') | null} */
var controlsModule = null;
var doControl = null;
var fromTV = null;
/** @type {typeof import('./game') | null} */
var gameModule = null;
var getSonosLast = null;
var handleSonos = null;
var handleBose = null;
var handleSoundSystem = null;
/** @type {typeof import('./soundsystem')} */
var soundSystem = require('./soundsystem');
var handleSoundbar = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
var hostAllowed = null;
var holdsToken = null;
/** @type {typeof import('./inputbanner') | null} */
var inputBannerModule = null;
/** @type {typeof import('./inputbar') | null} */
var inputBarModule = null;
/** @type {typeof import('./lgsettings') | null} */
var lgSettingsModule = null;
/** @type {typeof import('./inputtype') | null} */
var inputTypeModule = null;
/** @type {typeof import('./saved-pictures')} */
var savedPicturesModule = null;
var testCardsModule = null;
var tvLang = null;
/** @type {typeof import('./local-connectivity') | null} */
var localConnectivityModule = null;
var lunaFn = null;
/** @type {typeof import('./news') | null} */
var newsModule = null;
var noSignalStatus = null;
/** @type {typeof import('./nosignal') | null} */
var nosignal = null;
var nowPlayingModule = require('./nowplaying');
var postGuard = null;
/** @type {typeof import('./privacy') | null} */
var privacyModule = null;
var readJsonBody = null;
var readSonos = null;
var refuseUpload = null;
/** @type {typeof import('./scopes') | null} */
/** @type {typeof import('./remotekeys') | null} */
var remoteKeysModule = null;
var scopesModule = null;
/** @type {typeof import('./screensavers') | null} */
var screensaversModule = null;
var send = null;
var sendIconFile = null;
var sideloadRefused = null;
var sideloadVia = null;
/** @type {typeof import('./signal') | null} */
var signalModule = null;
/** @type {typeof import('./sonos') | null} */
var sonos = null;
/** @type {typeof import('./soundbar') | null} */
var soundbar = null;
var soundbarEvents = null;
/** @type {typeof import('./telemetry') | null} */
var telemetryModule = null;

function init(ctx) {
  ctx = ctx || {};
  if (ctx.NOT_HANDLED !== undefined) NOT_HANDLED = ctx.NOT_HANDLED;
  if (ctx.addonsModule !== undefined) addonsModule = ctx.addonsModule;
  if (ctx.artModule !== undefined) artModule = ctx.artModule;
  if (ctx.audioModule !== undefined) audioModule = ctx.audioModule;
  if (ctx.authed !== undefined) authed = ctx.authed;
  if (ctx.btAudioModule !== undefined) btAudioModule = ctx.btAudioModule;
  if (ctx.catalogModule !== undefined) catalogModule = ctx.catalogModule;
  if (ctx.clockModule !== undefined) clockModule = ctx.clockModule;
  if (ctx.config !== undefined) config = ctx.config;
  if (ctx.controlsModule !== undefined) controlsModule = ctx.controlsModule;
  if (ctx.doControl !== undefined) doControl = ctx.doControl;
  if (ctx.fromTV !== undefined) fromTV = ctx.fromTV;
  if (ctx.gameModule !== undefined) gameModule = ctx.gameModule;
  if (ctx.getSonosLast !== undefined) getSonosLast = ctx.getSonosLast;
  if (ctx.handleSonos !== undefined) handleSonos = ctx.handleSonos;
  if (ctx.handleBose !== undefined) handleBose = ctx.handleBose;
  if (ctx.handleSoundSystem !== undefined) handleSoundSystem = ctx.handleSoundSystem;
  if (ctx.handleSoundbar !== undefined) handleSoundbar = ctx.handleSoundbar;
  if (ctx.homeModule !== undefined) homeModule = ctx.homeModule;
  if (ctx.hostAllowed !== undefined) hostAllowed = ctx.hostAllowed;
  if (ctx.holdsToken !== undefined) holdsToken = ctx.holdsToken;
  if (ctx.inputBannerModule !== undefined) inputBannerModule = ctx.inputBannerModule;
  if (ctx.inputBarModule !== undefined) inputBarModule = ctx.inputBarModule;
  if (ctx.lgSettingsModule !== undefined) lgSettingsModule = ctx.lgSettingsModule;
  if (ctx.inputTypeModule !== undefined) inputTypeModule = ctx.inputTypeModule;
  if (ctx.savedPicturesModule !== undefined) savedPicturesModule = ctx.savedPicturesModule;
  if (ctx.testCardsModule !== undefined) testCardsModule = ctx.testCardsModule;
  if (ctx.tvLang !== undefined) tvLang = ctx.tvLang;
  if (ctx.localConnectivityModule !== undefined) localConnectivityModule = ctx.localConnectivityModule;
  if (ctx.lunaFn !== undefined) lunaFn = ctx.lunaFn;
  if (ctx.newsModule !== undefined) newsModule = ctx.newsModule;
  if (ctx.noSignalStatus !== undefined) noSignalStatus = ctx.noSignalStatus;
  if (ctx.nosignal !== undefined) nosignal = ctx.nosignal;
  if (ctx.postGuard !== undefined) postGuard = ctx.postGuard;
  if (ctx.privacyModule !== undefined) privacyModule = ctx.privacyModule;
  if (ctx.readJsonBody !== undefined) readJsonBody = ctx.readJsonBody;
  if (ctx.readSonos !== undefined) readSonos = ctx.readSonos;
  if (ctx.refuseUpload !== undefined) refuseUpload = ctx.refuseUpload;
  if (ctx.remoteKeysModule !== undefined) remoteKeysModule = ctx.remoteKeysModule;
  if (ctx.scopesModule !== undefined) scopesModule = ctx.scopesModule;
  if (ctx.screensaversModule !== undefined) screensaversModule = ctx.screensaversModule;
  if (ctx.send !== undefined) send = ctx.send;
  if (ctx.sendIconFile !== undefined) sendIconFile = ctx.sendIconFile;
  if (ctx.sideloadRefused !== undefined) sideloadRefused = ctx.sideloadRefused;
  if (ctx.sideloadVia !== undefined) sideloadVia = ctx.sideloadVia;
  if (ctx.signalModule !== undefined) signalModule = ctx.signalModule;
  if (ctx.sonos !== undefined) sonos = ctx.sonos;
  if (ctx.soundbar !== undefined) soundbar = ctx.soundbar;
  if (ctx.soundbarEvents !== undefined) soundbarEvents = ctx.soundbarEvents;
  if (ctx.telemetryModule !== undefined) telemetryModule = ctx.telemetryModule;
}

function preferredOutputChoices(ids, rows, current) {
  var choices = ids.filter(function (id) { return !names.wowcastOutput(id); }).map(function (id) {
    return { id: id, title: names.soundOutput(id).display };
  });
  var output = rows.filter(function (row) { return row.id === 'soundOutput'; })[0];
  // Keep a saved wireless preference visible and clearable if LG loses the pairing.
  ((output && output.choices) || []).forEach(function (choice) {
    if (names.wowcastOutput(choice.value)) {
      choices.push({ id: choice.value, title: choice.label, active: choice.active, reason: choice.reason });
    }
  });
  if (names.wowcastOutput(current) && !choices.some(function (choice) { return choice.id === current; })) {
    choices.push({ id: current, title: names.soundOutput(current).display, active: false });
  }
  return choices;
}

function handleAudioAndMediaRoute(req, res, u, pathname, readOnly) {
  if (pathname === '/api/audio/sonos') return handleSonos(req, res);
  if (pathname === '/api/audio/system') return handleSoundSystem(req, res);
  if (pathname === '/api/audio/bose') return handleBose(req, res);
  if (pathname === '/api/audio/soundbar') return handleSoundbar(req, res);
  if (pathname === '/api/audio/soundbar/events') return soundbarEvents(req, res);

  // Add-on API level 1: the output and formats, without names or addresses.
  if (pathname === '/api/audio/now' && req.method === 'GET' && audioModule) {
    return audioModule.now(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  if (pathname === '/api/audio' && audioModule) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      function sendAudioResult(result) {
        if (readOnly && result.sonos && typeof result.sonos === 'object') {
          // A Sonos id embeds its MAC; network identity stays with the main token.
          var safeResult = {};
          for (var resultKey in result) {
            if (Object.prototype.hasOwnProperty.call(result, resultKey)) safeResult[resultKey] = result[resultKey];
          }
          var safeSonos = {};
          for (var sonosKey in result.sonos) {
            if (Object.prototype.hasOwnProperty.call(result.sonos, sonosKey) && sonosKey !== 'id') {
              safeSonos[sonosKey] = result.sonos[sonosKey];
            }
          }
          safeResult.sonos = safeSonos;
          result = safeResult;
        }
        return send(res, 200, JSON.stringify(result));
      }
      function sendWithSoundSettings(result) {
        lgSettingsModule.collect(['sound', 'equaliser', 'hdmi'], function (settings) {
          var mode = settings.rows.filter(function (row) { return row.id === 'soundMode'; })[0];
          if (mode && mode.soundbarMode) {
            mode.title = msg('srv.lgs.soundMode.soundbar', 'Sound mode (Sound Bar)');
            mode.desc = msg('srv.lgs.soundMode.soundbar.desc', 'Selects the sound mode of the connected LG soundbar. Support depends on the soundbar model and audio format.');
          }
          result.lgSettings = settings.rows;
          result.inputs = telemetryModule.inputNameMap;
          result.outputPreference = config.audioOutputPreference || '';
          result.pauseHeadphones = config.audioPauseHeadphones === true;
          var offered = telemetryModule && telemetryModule.getSoundOutputs ? telemetryModule.getSoundOutputs() : [];
          result.outputPreferenceChoices = preferredOutputChoices(offered, settings.rows, result.outputPreference);
          var target = soundSystem.sonosTarget(config);
          if (u.query.sonos === '1' && target && target.id) {
            // Only the first read after pairing is waited for.
            if (!getSonosLast() || getSonosLast().id !== target.id) {
              return readSonos(target, function () {
                if (getSonosLast() && getSonosLast().id === target.id) result.sonos = getSonosLast();
                sendAudioResult(result);
              });
            }
            result.sonos = getSonosLast();
            readSonos(target);
          }
          sendAudioResult(result);
        });
      }
      var writable = !!config.allowControl;
      // The web dashboard shows settings while the slower ARC read is pending.
      if (u.query.with === 'settings-only') return sendWithSoundSettings({
        ok: true, writable: writable, soundTestAvailable: audioModule.soundTestAvailable()
      });
      return audioModule.status(function (r) {
        r.writable = writable;
        if (u.query.with === 'settings') return sendWithSoundSettings(r);
        sendAudioResult(r);
      });
    }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    return readJsonBody(req, res, function (body) {
      if (body && (body.outputPreference !== undefined || body.pauseHeadphones !== undefined)) {
        var pause = body.pauseHeadphones !== undefined;
        return controlsModule.doControl(pause ? 'audioPauseHeadphones' : 'audioOutputPreference', pause ? body.pauseHeadphones : body.outputPreference, function (r) {
          send(res, r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (!hostAllowed(req)) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.audio.hostRefused', 'Use the TV address to change the DTS override.') }));
      audioModule.setOverride(body && body.enabled, function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
    });
  }

  // Paired Bluetooth audio devices: read when the Audio tab opens or is
  // refreshed, and connected or disconnected on request. Never polled.
  if (pathname === '/api/audio/bluetooth') {
    if (!btAudioModule) return send(res, 503, JSON.stringify({ ok: false, error: 'bluetooth audio module unavailable' }));
    if (req.method === 'GET') {
      return btAudioModule.list(function (r) {
        r.writable = !!config.allowControl;
        send(res, r.ok ? 200 : 502, JSON.stringify(r));
      });
    }
    if (req.method === 'POST') {
      if (!config.allowControl) {
        return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      }
      return readJsonBody(req, res, function (body) {
        btAudioModule.act(body.action, body.address, function (status, r) {
          send(res, status, JSON.stringify(r));
        });
      });
    }
    return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
  }

  // The Inputs tab: the No Signal screen and where the input bar stands.
  if (pathname === '/api/inputs') {
    return send(res, 200, JSON.stringify({
      ok: true,
      writable: !!config.allowControl,
      noSignal: noSignalStatus(),
      inputBar: inputBarModule ? inputBarModule.summary() : null,
      inputBanner: inputBannerModule ? inputBannerModule.summary() : null
    }));
  }

  /* The News screen saver's headlines, from the feeds on the Home tab, with
     its note worded in the TV's menu language. */
  if (pathname === '/api/news' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!newsModule || !homeModule) return send(res, 503, JSON.stringify({ ok: false, error: 'news is not available' }));
    var newsLocale = clockModule && clockModule.qtLocale ? clockModule.qtLocale() : '';
    var newsLang = newsLocale ? say.langOfLocale(newsLocale) : res.glasshouseLang;
    var newsFeedList = homeModule.newsFeeds();
    return newsModule.headlines(newsFeedList, function (r) {
      /** @type {any} */ (r).speed = homeModule.newsSpeed();
      /** @type {any} */ (r).flipMs = homeModule.newsFlipMs();
      /** @type {any} */ (r).note = r.items.length ? ''
        : !newsFeedList.length ? msg('home.news.noFeeds', 'Add news feeds on the Screensaver tab')
        : msg('home.news.none', 'No headlines yet');
      /** @type {any} */ (res).glasshouseLang = newsLang;
      send(res, 200, JSON.stringify(r));
    });
  }

  // Each news feed's state for the dashboard: read now if it is due.
  if (pathname === '/api/news/status' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!newsModule || !homeModule) return send(res, 503, JSON.stringify({ ok: false, error: 'news is not available' }));
    return newsModule.status(homeModule.newsFeeds(), function (list) {
      send(res, 200, JSON.stringify({ ok: true, feeds: list }));
    });
  }

  /* The Now playing card in the screen saver (lib/nowplaying): what has just
     started, its cover, and the Screensaver tab's settings for it. */
  if (pathname === '/api/nowplaying' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return nowPlayingModule.poll(function (r) {
      if (r.item && homeModule && homeModule.surfaceTone) {
        r.surfaceTone = homeModule.surfaceTone();
        r.transparent = homeModule.transparentBars && homeModule.transparentBars();
      }
      send(res, 200, JSON.stringify(r));
    });
  }
  if (pathname === '/api/nowplaying/cover' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var npCover = nowPlayingModule.coverFor(String(u.query && u.query.id || ''));
    if (!npCover) return send(res, 404, JSON.stringify({ ok: false, error: 'no such cover' }));
    res.writeHead(200, { 'Content-Type': npCover.type, 'Content-Length': npCover.body.length, 'Cache-Control': 'no-store' });
    return res.end(npCover.body);
  }
  if (pathname === '/api/nowplaying/settings' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    var npStatus = nowPlayingModule.status();
    npStatus.writable = !!config.allowControl;
    return send(res, 200, JSON.stringify(npStatus));
  }
  if (pathname === '/api/nowplaying/settings' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      nowPlayingModule.save(body, function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
    });
  }

  // For a screen saver that plays video: whether an app holds the decoder (#1599).
  if (pathname === '/api/screensaver/video-busy' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return screensaversModule.videoBusyForSaver(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  // Liveness check polled by the fallback qml-runner wrapper so it closes if Glasshouse stops.
  if (pathname === '/api/screensaver/fallback-alive' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return send(res, 200, JSON.stringify(screensaversModule.fallbackAlive(u.query && u.query.id)));
  }

  // A screen saver's settings as they are now, polled by one on screen so that
  // a change shows on the TV while it is made.
  if (pathname === '/api/screensaver/choice' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    var choiceNow = screensaversModule.currentChoiceValue(String(u.query.saver || ''));
    if (choiceNow === null) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    return send(res, 200, JSON.stringify({ ok: true, choice: choiceNow }));
  }

  // Live No Signal mode polled by the mounted Screensaver.qml while active so
  // switching No Signal screens takes effect without restarting inputcommon.
  if (pathname === '/api/nosignal/live' && req.method === 'GET' && nosignal) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return send(res, 200, JSON.stringify(nosignal.live()));
  }

  /* The Art screen saver's pictures (lib/art). next is what the screen saver
     asks for each picture; image serves one, the owner's or one fetched. */
  // Whether Next or Previous was asked for, polled by the views on screen.
  if (pathname === '/api/art/command' && req.method === 'GET') {
    return send(res, 200, JSON.stringify(artModule.poll(String(u.query && u.query.view || ''))));
  }
  if (pathname === '/api/art/next' && req.method === 'GET') {
    var artDir = String(u.query && u.query.dir || '');
    return artModule.next(function (r) {
      r.locale = clockModule && clockModule.qtLocale ? clockModule.qtLocale() : '';
      if (r.ok) {
        r.image = '/api/art/image?id=' + encodeURIComponent(r.id) + (holdsToken(req) ? '&k=' + encodeURIComponent(config.token) : '');
      }
      send(res, 200, JSON.stringify(r));
    }, artDir === 'prev' ? 'prev' : 'next');
  }
  if (pathname === '/api/art/image' && req.method === 'GET') {
    var artFile = artModule.image(String(u.query && u.query.id || ''));
    if (!artFile) return send(res, 404, JSON.stringify({ ok: false, error: 'no such picture' }));
    return sendIconFile(req, res, artFile, function (status, error) {
      send(res, status, JSON.stringify({ ok: false, error: error }));
    }, 'image/jpeg');
  }
  // Media servers on the network, and one's folders, to add one to Art.
  if (pathname === '/api/art/servers' && req.method === 'GET') {
    return artModule.findServers(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  if (pathname === '/api/art/browse' && req.method === 'GET') {
    return artModule.browseFolder(String(u.query && u.query.udn || ''), String(u.query && u.query.id || '0'), function (r) {
      send(res, r.ok ? 200 : 400, JSON.stringify(r));
    });
  }
  if (pathname === '/api/art' && req.method === 'GET') {
    var artStatus = artModule.status();
    artStatus.writable = !!config.allowControl || fromTV(req);
    return send(res, 200, JSON.stringify(artStatus));
  }
  if ((pathname === '/api/art' || pathname === '/api/art/upload') && req.method === 'POST') {
    if (!config.allowControl && !fromTV(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (pathname === '/api/art/upload') {
      if (!postGuard(req, res, 'image/jpeg', true)) return;
      return artModule.upload(req, String(u.query && u.query.name || ''), function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        send(res, 200, JSON.stringify(r));
      });
    }
    return readJsonBody(req, res, function (body) {
      function done(r) { send(res, r && r.ok === false ? 400 : 200, JSON.stringify(r)); }
      if (body && body.removeAll === true) return artModule.remove(undefined, done);
      if (body && body.addFolder && typeof body.addFolder === 'object') {
        return artModule.addFolder(String(body.addFolder.udn || ''), String(body.addFolder.id || ''), String(body.addFolder.title || ''), done);
      }
      if (body && body.immich && typeof body.immich === 'object') return artModule.setImmich(body.immich, done);
      if (body && typeof body.removeFolder === 'string') return artModule.removeFolder(body.removeFolder, done);
      if (body && typeof body.go === 'string') return artModule.go(body.go, done);
      if (body && typeof body.remove === 'string') return artModule.remove(body.remove, done);
      if (body && body.label && typeof body.label === 'object') return artModule.setLabel(String(body.label.id || ''), body.label, done);
      artModule.save(body && body.settings, done);
    }, 4096);
  }

  if (pathname === '/api/screensaver/preview' && req.method === 'GET') {
    var prevHit = screensaversModule.previewFile(String((u.query && u.query.id) || ''));
    if (!prevHit) return send(res, 404, JSON.stringify({ ok: false, error: 'no preview' }));
    return sendIconFile(req, res, prevHit.file, function (status, error) {
      send(res, status, JSON.stringify({ ok: false, error: error }));
    }, prevHit.mime);
  }

  if (pathname === '/api/nosignal/preview' && req.method === 'GET') {
    var nsPrevHit = nosignal.previewFile(String((u.query && u.query.id) || ''));
    if (!nsPrevHit) return send(res, 404, JSON.stringify({ ok: false, error: 'no preview' }));
    return sendIconFile(req, res, nsPrevHit.file, function (status, error) {
      send(res, status, JSON.stringify({ ok: false, error: error }));
    }, nsPrevHit.mime);
  }

  if (pathname === '/api/screensaver') {
    var ssList = screensaversModule.screensaverList();
    if (catalogModule && catalogModule.previewUrl && ssList && ssList.modes) {
      for (var sm = 0; sm < ssList.modes.length; sm++) {
        var sMode = ssList.modes[sm];
        if (sMode && !sMode.preview && sMode.id && sMode.id.indexOf('user-') === 0) {
          var commPrev = catalogModule.previewUrl('screensaver', sMode.id.slice(5));
          if (commPrev) sMode.preview = commPrev;
        }
      }
    }
    ssList.noSignal = noSignalStatus();
    if (privacyModule && privacyModule.tvUpdatesBlocked) ssList.tvUpdatesBlocked = privacyModule.tvUpdatesBlocked();
    if (typeof screensaversModule.readIdleTimer === 'function') {
      return screensaversModule.readIdleTimer(function (idleTimer) {
        ssList.idleTimerMinutes = idleTimer;
        ssList.idleTimerChoices = idleTimer !== null ? screensaversModule.IDLE_TIMER_CHOICES : null;
        send(res, 200, JSON.stringify(ssList));
      });
    }
    return send(res, 200, JSON.stringify(ssList));
  }

  if (pathname === '/api/community' && req.method === 'GET' && catalogModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return catalogModule.list({
      kind: u.query && u.query.kind,
      refresh: u.query && u.query.refresh === '1',
      sideloadVia: sideloadVia(req)
    }, function (r) {
      send(res, r.ok ? 200 : 500, JSON.stringify(r));
    });
  }
  if ((pathname === '/api/community/install' || pathname === '/api/community/remove') && catalogModule) {
    if (!postGuard(req, res, 'application/json', true)) return;
    return readJsonBody(req, res, function (body) {
      var kind = body && body.kind;
      if (pathname === '/api/community/install') {
        if (body && typeof body.url === 'string' && body.url.trim()) {
          if (!sideloadVia(req)) return sideloadRefused(res);
          return catalogModule.installFromUrl(kind, body.url, function (r) {
            send(res, r.ok ? 200 : 400, JSON.stringify(r));
          });
        }
        return catalogModule.installFromCatalog(kind, body && body.id, function (r) {
          send(res, r.ok ? 200 : 400, JSON.stringify(r));
        }, body && body.permissions);
      }
      return catalogModule.remove(kind, body && body.id, function (r) {
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      });
    }, 4096);
  }

  /*
   * Add-ons (lib/addons.js). GET /api/addons lists the installed ones with
   * their settings and actions; GET /api/addons/settings?id= is what an add-on
   * reads its settings from (add-on API level 1); POST /api/addons/settings
   * saves them from the dashboard, and POST /api/addons/open opens one.
   */
  if (pathname === '/api/addons' && req.method === 'GET' && addonsModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return send(res, 200, JSON.stringify({ ok: true, api: addonsModule.API_LEVEL, addons: addonsModule.list(),
      writable: !!config.allowControl }));
  }
  if (pathname === '/api/addons/settings' && req.method === 'GET' && addonsModule) {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    var addonValues = addonsModule.values(u.query && u.query.id);
    if (!addonValues) return send(res, 404, JSON.stringify({ ok: false, error: msg('srv.addons.unknown', 'That add-on is not installed.') }));
    return send(res, 200, JSON.stringify({ ok: true, values: addonValues }));
  }
  /*
   * Add-on API level 2. GET /api/signal is what the picture's signal is.
   * GET /api/addons/scopes?addon=<id>&kind=<kinds> is a scope of the screen
   * for an add-on with its permission (scopes.permissionFor) while its window
   * is on screen (addons.allowed).
   */
  if (pathname === '/api/signal' && req.method === 'GET' && signalModule) {
    if (!fromTV(req) && !authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    return signalModule.read(function (r) { send(res, r.ok ? 200 : 503, JSON.stringify(r)); });
  }
  if (pathname === '/api/addons/scopes' && req.method === 'GET' && addonsModule && scopesModule && signalModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    var scopeAddon = u.query && typeof u.query.addon === 'string' ? u.query.addon : '';
    var scopeKind = u.query && typeof u.query.kind === 'string' ? u.query.kind : 'waveform';
    return addonsModule.allowed(scopeAddon, scopesModule.permissionFor(scopeKind), function (ok) {
      if (!ok) {
        return send(res, 403, JSON.stringify({ ok: false, reason: 'permission',
          error: msg('srv.addons.notAllowed', 'Only an add-on with that permission can do that, while it is on the screen.') }));
      }
      signalModule.read(function (sr) {
        var sig = sr.ok ? sr.signal : {};
        scopesModule.read(scopeKind, { hdr: sig.hdr, colorimetry: sig.colorimetry }, function (r) {
          send(res, r.ok ? 200 : r.reason === 'bad' ? 400 : 503, JSON.stringify(r));
        });
      });
    });
  }
  // Add-on API level 3: what Home Assistant sent the add-on asking (addons.receive), for one with the messages permission.
  if (pathname === '/api/addons/messages' && req.method === 'GET' && addonsModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    var messagesAddon = u.query && typeof u.query.addon === 'string' ? u.query.addon : '';
    return addonsModule.allowed(messagesAddon, 'messages', function (ok) {
      if (!ok) {
        return send(res, 403, JSON.stringify({ ok: false, reason: 'permission',
          error: msg('srv.addons.notAllowed', 'Only an add-on with that permission can do that, while it is on the screen.') }));
      }
      send(res, 200, JSON.stringify({ ok: true, messages: addonsModule.readMessages(messagesAddon) }));
    });
  }
  if ((pathname === '/api/addons/settings' || pathname === '/api/addons/open') && req.method === 'POST' && addonsModule) {
    if (!postGuard(req, res, 'application/json', false)) return;
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    return readJsonBody(req, res, function (body) {
      var addonId = body && typeof body.id === 'string' ? body.id : '';
      var addonDone = function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); };
      if (pathname === '/api/addons/open') {
        return addonsModule.open(addonId, body && typeof body.action === 'string' ? body.action : '', addonDone);
      }
      addonsModule.setSettings(addonId, body && body.settings, addonDone);
    }, 16384);
  }

  return NOT_HANDLED;
}

function handlePictureAndPrivacyRoute(req, res, u, pathname) {
  // LG's Game Optimizer settings, for the game input and genre in use, and
  // the picture mode, since LG applies them only in its Game Optimizer mode.
  if (pathname === '/api/game') {
    return lgSettingsModule.collect('game', function (g) {
      if (!g.rows.length) return send(res, 200, JSON.stringify({ ok: true, available: false }));
      lunaFn('com.webos.service.settings/getSystemSettings', { category: 'picture', keys: ['pictureMode'] }, function (p) {
        if (remoteKeysModule) return remoteKeysModule.getFrameCounter(function (counter) { answer(p, counter); });
        answer(p, { offered: false, corner: '' });
      });
      function answer(p, counter) {
        send(res, 200, JSON.stringify({
          ok: true, available: true, rows: g.rows, counter: counter, writable: !!config.allowControl,
          input: g.dimensions.other ? g.dimensions.other.gameInput : null,
          pictureMode: (p && p.settings && p.settings.pictureMode) || null
        }));
      }
    });
  }

  // For the counter drawn on the TV (lib/framecounter): the rate in a Game picture mode on an HDMI input, else 0.
  if (pathname === '/api/game/counter') {
    return gameModule.counter(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  /*
   * The Picture tabs: LG's picture settings for the picture on screen, and the
   * input, picture mode and dynamic range they belong to. Read fresh enough to
   * follow a change made with the remote while the tab is open.
   */
  if (pathname === '/api/picture/export') {
    if (req.method !== 'GET') return send(res, 405, JSON.stringify({ ok: false, error: 'GET required' }));
    return lgSettingsModule.exportPicture(function (r) {
      send(res, r.ok === false ? 503 : 200, JSON.stringify(r));
    });
  }

  // The card the test card app shows (lib/testcards.js), worded in the TV's language as it is on the TV.
  if (pathname === '/api/testcard' && testCardsModule) {
    if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV' }));
    var cardLang = tvLang();
    if (cardLang) /** @type {any} */ (res).glasshouseLang = cardLang;
    if (req.method !== 'POST') return testCardsModule.page(function (r) { send(res, 200, JSON.stringify(r)); });
    // The remote's keys on the page: another card, or none, or a new value for the card's setting.
    return readJsonBody(req, res, function (body) {
      var done = function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); };
      if ('show' in body) return testCardsModule.show(body.show === null ? null : String(body.show), done);
      if (!config.allowControl) return done({ ok: false, error: 'control is off' });
      testCardsModule.adjust(body.value, done);
    });
  }

  if (pathname === '/api/picture') {
    return lgSettingsModule.collect(['picture', 'aiPicture'], function (r) {
      // available false where the TV offers none: both dashboards then leave the tab out.
      var answer = { ok: true, available: r.rows.some(function (x) { return x.section === 'picture'; }), writable: !!config.allowControl, rows: r.rows,
        muteDim: config.muteDim === true,
        dimension: r.dimensions.picture || null, inputs: telemetryModule.inputNameMap };
      if (answer.available && answer.writable && testCardsModule) answer.testCards = testCardsModule.list();
      if (!answer.available || !savedPicturesModule) return send(res, 200, JSON.stringify(answer));
      savedPicturesModule.list(function (saved) {
        answer.saved = saved;
        send(res, 200, JSON.stringify(answer));
      });
    }, 4000);
  }

  // Rows of lgsettings.js for the dashboards: ?section=sound,devices.
  if (pathname === '/api/lgsettings') {
    var secs = String(u.query.section || '').split(',').filter(Boolean);
    return lgSettingsModule.collect(secs, function (r) {
      // The names the TV gives its inputs, for the HDMI table.
      r.inputs = telemetryModule.inputNameMap;
      if (!inputTypeModule || secs.indexOf('hdmi') === -1) return send(res, 200, JSON.stringify(r));
      inputTypeModule.status(function (types) {
        r.inputTypes = types;
        send(res, 200, JSON.stringify(r));
      });
    });
  }

  // Polled once a second while the Game tab is open; see game.js. The input's
  // pipeline keeps running, and reporting, behind an app, so a reading counts
  // only while that input is the app on screen.
  if (pathname === '/api/game/fps') {
    gameModule.frameRate();
    return lunaFn('com.webos.applicationManager/getForegroundAppInfo', {}, function (fg) {
      send(res, 200, JSON.stringify(gameModule.live((fg && fg.appId) || '', parseInt(u.query.since, 10))));
    });
  }

  /*
   * The owner's own hosts list for the ad blocker: { mode, text } uploads one,
   * { mode } changes how it is used, { clear: true } removes it. Larger than
   * /api/control takes, so a route of its own, held to the same rules.
   */
  if (pathname === '/api/adblock/custom' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (!postGuard(req, res, 'application/json', false)) return;
    var cbody = '';
    var ctoo = false;
    req.on('data', function (d) {
      cbody += d;
      if (cbody.length > 1048576) { ctoo = true; req.destroy(); }
    });
    req.on('end', function () {
      if (ctoo) return;
      var cj = null;
      try { cj = JSON.parse(cbody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      if (!cj || typeof cj !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      privacyModule.setCustomHosts(cj, function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
    });
    return;
  }

  if (pathname === '/api/local-connectivity') {
    var localCheck = localConnectivityModule;
    if (!localCheck || !localCheck.supported) return send(res, req.method === 'GET' ? 200 : 405, JSON.stringify({ supported: false, dnsOnly: !!(localCheck && localCheck.dnsOnly) }));
    if (req.method === 'GET' && u.query.details === '1') {
      return localCheck.connectionDetails().then(function (service) {
        send(res, 200, JSON.stringify({service:service}));
      });
    }
    function localReply() {
      localCheck.readNetwork().then(function (network) {
        var out = { writable: !!config.allowControl, network: network };
        var st = localCheck.status();
        var keys = Object.keys(st);
        for (var i = 0; i < keys.length; i++) out[keys[i]] = st[keys[i]];
        send(res, 200, JSON.stringify(out));
      });
    }
    if (req.method === 'GET') return localReply();
    if (req.method !== 'POST') return send(res, 405, '{}');
    if (!config.allowControl) return send(res, 403, '{}');
    return readJsonBody(req, res, function (body) {
      if (Object.keys(body).length === 1 && ('testUrl' in body || 'customUrl' in body)) {
        if (!localCheck.customSupported) return send(res, 405, '{}');
        var test = 'testUrl' in body;
        var url;
        try { url = localCheck.checkedUrl(test ? body.testUrl : body.customUrl); }
        catch (_) { return send(res, 400, JSON.stringify({ok:false,reason:'url'})); }
        if (test) return localCheck.testUrl(url).then(function (result) {
          send(res, 200, JSON.stringify(result));
        }).catch(function () { send(res, 502, '{}'); });
        var applying;
        try { applying = localCheck.set(true, url); }
        catch (_) { return send(res, 500, '{}'); }
        return Promise.resolve(applying).then(localReply, function () { send(res, 500, '{}'); });
      }
      if (body.check === true && Object.keys(body).length === 1) {
        return localCheck.forceCheck().then(function (code) {
          if (code === 200) return localReply();
          send(res, code, '{}');
        }).catch(function () { send(res, 502, '{}'); });
      }
      if (typeof body.enabled !== 'boolean' || Object.keys(body).length !== 1) return send(res, 400, '{}');
      var updating;
      try { updating = localCheck.set(body.enabled); }
      catch (e) { return send(res, 500, JSON.stringify({error:e.message})); }
      return Promise.resolve(updating).then(localReply, function (e) {
        send(res, 500, JSON.stringify({error: (e && e.message) || 'failed'}));
      });
    }, 4096);
  }

  if (pathname === '/api/privacy') {
    return privacyModule.collectPrivacy(function (pv) { send(res, 200, JSON.stringify(pv)); });
  }

  return NOT_HANDLED;
}

module.exports = {
  init: init,
  handleAudioAndMediaRoute: handleAudioAndMediaRoute,
  handlePictureAndPrivacyRoute: handlePictureAndPrivacyRoute
};
