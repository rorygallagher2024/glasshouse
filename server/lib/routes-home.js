/*
 * lib/routes-home.js - Home, IPTV, and package install HTTP routes.
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var appSwitcher = require('./app-switcher');
var evenrate = require('./evenrate');
var allocBuffer = require('./util').allocBuffer;
var fs = require('fs');
var msg = require('./say').msg;
var names = require('./names');
var path = require('path');
var previewMute = require('./preview-mute');
var tunerSubtitles = require('./tuner-subtitles');
var say = require('./say');
var url = require('url');

var MAX_REPOS = null;
var authed = null;
/** @type {typeof import('./catalog') | null} */
var catalogModule = null;
var clockHour12 = null;
var clockModule = null;
var config = null;
/** @type {typeof import('./fetch') | null} */
var fetchLib = null;
var fromTV = null;
var holdsToken = null;
var handleUpload = null;
/** @type {typeof import('./home-launcher') | null} */
var homeLauncherModule = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
/** @type {typeof import('./home-picture') | null} */
var homePictureModule = null;
/** @type {typeof import('./homebar') | null} */
var homebarModule = null;
var installError = null;
var installReply = null;
/** @type {typeof import('./installer') | null} */
var installerModule = null;
var iptvSource = null;
var lgHomeLayoutAvailable = null;
var lgHomeOptions = null;
var postGuard = null;
/** @type {typeof import('./privacy') | null} */
var privacyModule = null;
var readJsonBody = null;
var refuseUpload = null;
/** @type {typeof import('./repo') | null} */
var repoModule = null;
var send = null;
var sendIconFile = null;
var sideloadRefused = null;
var sideloadVia = null;
/** @type {typeof import('./sideload') | null} */
var sideloadModule = null;
var tileHidingAvailable = null;
// Only the TV's Home page needs a wheel stream when webOS hides its cursor.
var wheelStream = null;
var writeSettings = null;

// A step of the Magic Remote's wheel, to the page holding the stream, if any.
function sendWheel(step) {
  if (wheelStream && !wheelStream.finished) wheelStream.write('data: ' + step + '\n\n');
}

function init(ctx) {
  ctx = ctx || {};
  if (ctx.MAX_REPOS !== undefined) MAX_REPOS = ctx.MAX_REPOS;
  if (ctx.authed !== undefined) authed = ctx.authed;
  if (ctx.catalogModule !== undefined) catalogModule = ctx.catalogModule;
  if (ctx.clockModule !== undefined) clockModule = ctx.clockModule;
  if (ctx.clockHour12 !== undefined) clockHour12 = ctx.clockHour12;
  if (ctx.config !== undefined) config = ctx.config;
  if (ctx.fetchLib !== undefined) fetchLib = ctx.fetchLib;
  if (ctx.fromTV !== undefined) fromTV = ctx.fromTV;
  if (ctx.holdsToken !== undefined) holdsToken = ctx.holdsToken;
  if (ctx.handleUpload !== undefined) handleUpload = ctx.handleUpload;
  if (ctx.homeLauncherModule !== undefined) homeLauncherModule = ctx.homeLauncherModule;
  if (ctx.homeModule !== undefined) homeModule = ctx.homeModule;
  if (ctx.homePictureModule !== undefined) homePictureModule = ctx.homePictureModule;
  if (ctx.homebarModule !== undefined) homebarModule = ctx.homebarModule;
  if (ctx.installError !== undefined) installError = ctx.installError;
  if (ctx.installReply !== undefined) installReply = ctx.installReply;
  if (ctx.installerModule !== undefined) installerModule = ctx.installerModule;
  if (ctx.iptvModule !== undefined) iptvSource = ctx.iptvModule;
  if (ctx.lgHomeLayoutAvailable !== undefined) lgHomeLayoutAvailable = ctx.lgHomeLayoutAvailable;
  if (ctx.lgHomeOptions !== undefined) lgHomeOptions = ctx.lgHomeOptions;
  if (ctx.postGuard !== undefined) postGuard = ctx.postGuard;
  if (ctx.privacyModule !== undefined) privacyModule = ctx.privacyModule;
  if (ctx.readJsonBody !== undefined) readJsonBody = ctx.readJsonBody;
  if (ctx.refuseUpload !== undefined) refuseUpload = ctx.refuseUpload;
  if (ctx.repoModule !== undefined) repoModule = ctx.repoModule;
  if (ctx.send !== undefined) send = ctx.send;
  if (ctx.sendIconFile !== undefined) sendIconFile = ctx.sendIconFile;
  if (ctx.sideloadRefused !== undefined) sideloadRefused = ctx.sideloadRefused;
  if (ctx.sideloadVia !== undefined) sideloadVia = ctx.sideloadVia;
  if (ctx.sideloadModule !== undefined) sideloadModule = ctx.sideloadModule;
  if (ctx.tileHidingAvailable !== undefined) tileHidingAvailable = ctx.tileHidingAvailable;
  if (ctx.writeSettings !== undefined) writeSettings = ctx.writeSettings;
}

function handleInstallRoute(req, res, u, pathname) {
  if (!config.allowControl) return installError(res, msg('srv.controlsOff', 'controls disabled in config'), 403);

  if (pathname === '/api/apps/catalog' && req.method === 'GET') {
    return repoModule.getCatalog(!!(u.query && u.query.force), function (r) {
      send(res, 200, JSON.stringify(r));
    });
  }
  if (pathname === '/api/apps/install/status' && req.method === 'GET') {
    var st = installerModule.status();
    st.ok = true;
    st.writable = !!config.allowControl;
    var via = sideloadVia(req);
    st.sideload = via !== null;
    st.sideloadVia = via;
    st.sideloadAsk = sideloadModule ? sideloadModule.state() : '';
    return send(res, 200, JSON.stringify(st));
  }
  if (req.method !== 'POST') return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));

  if (pathname === '/api/apps/install/fetch') {
    return readJsonBody(req, res, function (body) {
      if (typeof body.id !== 'string' || !body.id) return installError(res, msg('srv.install.idRequired', 'an app id is required'));
      var from = typeof body.repo === 'string' && body.repo ? body.repo : null;
      repoModule.findPackage(body.id, from, function (err, pkg) {
        if (err) return installError(res, err.message);
        installerModule.start({ source: 'catalog', pkg: pkg, auto: body.auto === true }, installReply(res));
      });
    });
  }
  if (pathname === '/api/apps/install/url') {
    if (!sideloadVia(req)) return sideloadRefused(res);
    return readJsonBody(req, res, function (body) {
      var err = fetchLib.validateUrl(body.url);
      if (err) return installError(res, err);
      var sha = body.sha256;
      if (sha !== undefined && sha !== null && sha !== '' && !/^[0-9a-f]{64}$/i.test(String(sha))) {
        return installError(res, msg('srv.install.badHash', 'the sha256 hash must be 64 hexadecimal digits'));
      }
      installerModule.start({ source: 'url', url: body.url, sha256: sha || null }, installReply(res));
    });
  }
  if (pathname === '/api/apps/install/upload') {
    if (!sideloadVia(req)) return sideloadRefused(res);
    return handleUpload(req, res);
  }
  if (pathname === '/api/apps/install/confirm') {
    return readJsonBody(req, res, function (body) {
      installerModule.confirm({
        jobId: body.jobId, elevate: body.elevate === true, confirmRoot: body.confirmRoot,
        replaceStore: body.replaceStore === true
      }, installReply(res));
    });
  }
  if (pathname === '/api/apps/install/cancel') {
    return readJsonBody(req, res, function (body) {
      installerModule.cancel(body.jobId, function (err) {
        if (err) return installError(res, String(err));
        send(res, 200, JSON.stringify({ ok: true }));
      });
    });
  }
  if (pathname === '/api/apps/install/repos') {
    // A catalog is trusted to offer packages, as a URL install is, so adding
    // or removing one needs what a URL install needs.
    if (!sideloadVia(req)) return sideloadRefused(res);
    return readJsonBody(req, res, function (body) {
      var list = repoModule.repoUrls().slice(1);
      function save(next) {
        config.apps = config.apps || {};
        config.apps.repos = next;
        writeSettings({ apps: { repos: next } }, function (err) {
          if (err) return installError(res, err.message);
          repoModule.forget();
          send(res, 200, JSON.stringify({ ok: true, repos: next }));
        });
      }
      if (body.action === 'remove') {
        var at = list.indexOf(body.url);
        if (at < 0) return installError(res, msg('srv.repo.notAdded', 'that catalog is not one added here'));
        list.splice(at, 1);
        console.log('apps: catalog removed: ' + body.url);
        return save(list);
      }
      if (body.action !== 'add') return installError(res, msg('srv.repo.badAction', 'action must be add or remove'));
      if (list.length >= MAX_REPOS) {
        return installError(res, msg('srv.repo.tooMany', 'at most {n} catalogs can be added', { n: MAX_REPOS }));
      }
      repoModule.checkCatalog(body.url, function (err, found) {
        if (err) return installError(res, err.message);
        if (found === repoModule.DEFAULT_REPO || list.indexOf(found) >= 0) {
          return installError(res, msg('srv.repo.already', 'that catalog is already listed'));
        }
        list.push(found);
        console.warn('security: catalog added from dashboard: ' + found);
        save(list);
      });
    });
  }
  if (pathname === '/api/apps/install/sideload') {
    return readJsonBody(req, res, function (body) {
      var enable = body.enabled === true;
      if (!sideloadModule) return installError(res, 'not available', 503);
      // Not on the word of whoever can reach the port: the TV asks (lib/sideload.js).
      if (enable && !sideloadVia(req)) {
        return sideloadModule.request(String((req.connection && req.connection.remoteAddress) || ''), function (why) {
          if (why) return installError(res, why, 409);
          send(res, 200, JSON.stringify({ ok: true, asking: true, sideload: false, sideloadVia: null }));
        });
      }
      sideloadModule.save(enable, function (err) {
        if (err) return installError(res, err.message);
        send(res, 200, JSON.stringify({ ok: true, sideload: enable, sideloadVia: sideloadVia(req) }));
      });
    });
  }
  return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

function handleHomeRoute(req, res, u, pathname) {
  function reply(r) { send(res, r && r.ok === false ? 400 : 200, JSON.stringify(r)); }
  if (req.method === 'GET') {
    if (pathname === '/api/home/wheel') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
      if (wheelStream) wheelStream.end();
      wheelStream = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      if (req.socket) req.socket.setTimeout(0);
      res.on('close', function () { if (wheelStream === res) wheelStream = null; });
      return res.write('retry: 1500\n\n');
    }
    // ?with=catalogue,channels adds what the TV app's Home section lists, and
    // lghome LG's Home's own options, in one answer.
    if (pathname === '/api/home') {
      var wants = String((u.query && u.query['with']) || '').split(',');
      return homeModule.status(function (st) {
        st.writable = !!config.allowControl || fromTV(req);
        st.tvUpdatesBlocked = !!(privacyModule && privacyModule.tvUpdatesBlocked && privacyModule.tvUpdatesBlocked());
        st.launchers = homeLauncherModule ? homeLauncherModule.status() : null;
        if (st.launchers && st.launchers.launchers && catalogModule && catalogModule.entryInfo) {
          for (var li = 0; li < st.launchers.launchers.length; li++) {
            var ln = st.launchers.launchers[li];
            if (ln && ln.id && ln.id.indexOf('community-') === 0) {
              var info = catalogModule.entryInfo('launcher', ln.id.slice('community-'.length));
              if (!ln.preview && info.previewUrl) ln.preview = info.previewUrl;
              if (!ln.description && info.description) ln.description = info.description;
            }
          }
        }
        st.bar = homebarModule ? homebarModule.status() : null;
        st.launcherUpload = sideloadVia(req) !== null;
        // What the Home pane draws its colour previews' clock as.
        st.clockHour12 = clockHour12();
        // The Home tab also holds LG's Home's layout and hidden system apps, so
        // it is there wherever either is, Glasshouse Home or not (a B8).
        st.lgHomeAvailable = lgHomeLayoutAvailable() || tileHidingAvailable();
        // Open Home at power-on is on the Home tab too, wherever LG has it.
        if (st.lgHomeAvailable || st.homeAutoLaunch !== undefined) st.available = true;
        // Search's Jellyfin servers: their addresses and names, never their keys,
        // and whether the TV has the app their titles open in.
        homeModule.search.jellyfinSettings(function (jf) {
          st.searchJellyfin = jf;
          withLgHome(afterLgHome);
        });
        function afterLgHome() {
          if (wants.indexOf('catalogue') === -1) return reply(st);
          homeModule.catalogue(function (c) {
            st.catalogue = c;
            if (wants.indexOf('channels') === -1) return reply(st);
            homeModule.channelList(function (list) {
              st.channels = list;
              reply(st);
            });
          });
        }
        function withLgHome(next) {
          if (wants.indexOf('lghome') === -1 || !st.lgHomeAvailable) return next();
          lgHomeOptions(st.enabled, function (lg) {
            st.lgHome = lg;
            next();
          });
        }
      });
    }
    if (pathname === '/api/home/catalogue') {
      return homeModule.catalogueReply(function (c) {
        if (c && typeof c === 'object') c.clockHour12 = clockHour12();
        reply(c);
      }, { iptvOnly: !!(u.query && u.query.mode === 'iptv') });
    }
    if (pathname === '/api/home/channels') {
      return homeModule.channelList(function (list) { reply({ ok: true, channels: list, tuner: !!list }); });
    }
    // A custom launcher's own saved values (Glasshouse.storage).
    if (pathname === '/api/home/store' && homeLauncherModule) return homeLauncherModule.store(reply);
    if (pathname === '/api/home/guide') return homeModule.guide(function (g) { reply({ ok: true, guide: g }); });
    if (pathname === '/api/home/now') {
      // homeInFront: Glasshouse Bar, opened by a remote key, does nothing over Glasshouse Home (#1499).
      return homeModule.now(function (r) {
        if (r && typeof r === 'object' && typeof homeModule.viewInFront === 'function') {
          r.homeInFront = homeModule.viewInFront();
          // Its guide or a channel up: a Home press opens the Bar there (#1699).
          if (homeModule.showsTv && homeModule.showsTv()) r.homeTv = true;
          if (homeModule.barHomeTarget) r.barHome = homeModule.barHomeTarget();
        }
        if (r && u.query && u.query.inputbar === '1' && fromTV(req)) {
          r.previousCard = homeModule.previousInputBarCard();
        }
        reply(r);
      });
    }
    // Glasshouse Bar's page, as it opens: whether LG's Home is drawn under it, to be covered.
    if (pathname === '/api/home/bar-open') return reply({ ok: true, lgHomeUnder: homeModule.barOpened(), barHome: typeof homeModule.barHomeTarget === 'function' ? homeModule.barHomeTarget() : '', clockHour12: clockHour12(), showClock: typeof homeModule.barClock === 'function' ? homeModule.barClock() : true });
    if (pathname === '/api/home/wake-focus') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
      if (homeModule && homeModule.wakeFocusReported) homeModule.wakeFocusReported();
      return send(res, 200, JSON.stringify({ ok: true }));
    }
    if (pathname === '/api/home/weather') return homeModule.weather(reply);
    if (pathname === '/api/home/info') return homeModule.info(reply);
    if (pathname === '/api/home/weather/places') {
      return homeModule.weatherPlaces(String(u.query && u.query.q || ''), String(u.query && u.query.lang || ''), reply);
    }
    if (pathname === '/api/home/picture') {
      return homePictureModule.picture(String(u.query && u.query.kind || ''), Number(u.query && u.query.port), reply,
        String(u.query && u.query.app || ''));
    }
    if (pathname === '/api/home/rate') return evenrate.low(function (low) { reply({ ok: true, low: low }); });
    if (pathname === '/api/home/signal') return homePictureModule.signal(Number(u.query && u.query.port), reply);
    if (pathname === '/api/home/wallpaper') {
      var wallpaper = homeModule.wallpaperPath(String(u.query && u.query.slot || ''), String(u.query && u.query.id || ''));
      if (!wallpaper) return send(res, 404, JSON.stringify({ ok: false, error: 'no wallpaper uploaded' }));
      return sendIconFile(req, res, wallpaper, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, 'image/jpeg');
    }
    if (pathname === '/api/home/switcher' || pathname === '/api/home/switcher/image') {
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
      if (pathname === '/api/home/switcher') {
        // Home asks for its own view, which also offers the channel just left.
        var fromHome = !!(u.query && (u.query.home || u.query.back));
        if (!(u.query && u.query.back)) return homeModule.switcher(reply, fromHome);
        // Back on Home: the switcher, or word to close for the input behind.
        return homeModule.backLeaves(function (leave) {
          if (leave) return reply({ ok: true, leave: true });
          homeModule.switcher(reply, fromHome);
        });
      }
      var picture = appSwitcher.image(u.query && u.query.id);
      if (!picture) return send(res, 404, JSON.stringify({ ok: false }));
      return sendIconFile(req, res, picture, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, 'image/png', 'no-store');
    }
    // What was on screen in each app, so held to what screenshots are.
    if (pathname.indexOf('/api/home/recents') === 0 && !fromTV(req) && !holdsToken(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: 'from the TV only' }));
    }
    if (pathname === '/api/home/recents') return homeModule.recentApps.list(reply);
    if (pathname === '/api/home/recents/image') {
      var snapshot = homeModule.recentApps.imagePath(u.query && u.query.id);
      if (!snapshot) return send(res, 404, JSON.stringify({ ok: false, error: 'no picture' }));
      return sendIconFile(req, res, snapshot, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, /\.png$/i.test(snapshot) ? 'image/png' : 'image/jpeg', 'private, no-cache');
    }
    if (pathname === '/api/home/card-icon') {
      var cardPath = homeModule.cardIconPath(u.query && u.query.name);
      if (!cardPath) return send(res, 404, JSON.stringify({ ok: false, error: 'icon not found' }));
      return sendIconFile(req, res, cardPath, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, 'image/png');
    }
    if (pathname === '/api/home/nav-sound') {
      var navSound = homeModule.navSoundFile(u.query && u.query.name);
      if (!navSound) return send(res, 404, JSON.stringify({ ok: false, error: 'no sound' }));
      return sendIconFile(req, res, navSound.path, function (status, error) {
        send(res, status, JSON.stringify({ ok: false, error: error }));
      }, navSound.type, 'no-cache');
    }
    if (pathname === '/api/home/card-icons') {
      return reply({ ok: true, names: homeModule.cardIconNames() });
    }
    if (pathname === '/api/home/icon') {
      return homeModule.iconPath(u.query && u.query.id, function (iconPath) {
        if (!iconPath) return send(res, 404, JSON.stringify({ ok: false, error: 'icon not found' }));
        sendIconFile(req, res, iconPath, function (status, error) {
          send(res, status, JSON.stringify({ ok: false, error: error }));
        });
      });
    }
  }
  if (req.method === 'POST') {
    if (!config.allowControl && !fromTV(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (pathname === '/api/home/launcher/wallpaper' && homeLauncherModule) {
      if (!postGuard(req, res, 'image/jpeg', true)) return;
      return homeLauncherModule.setWallpaper(String(u.query && u.query.revision || ''), req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/wallpapers/upload') {
      if (!postGuard(req, res, 'image/jpeg', true)) return;
      return homeModule.uploadWallpaper(String(u.query && u.query.slot || ''), req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/card-icons/upload') {
      if (!postGuard(req, res, 'image/png', true)) return;
      return homeModule.uploadCardIcon(String(u.query && u.query.name || ''), req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/card-icons/remove') {
      return readJsonBody(req, res, function (body) {
        homeModule.removeCardIcon(String(body && body.name || ''), function (r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); });
      }, 1024);
    }
    if (pathname === '/api/home/nav-sound/upload') {
      if (!postGuard(req, res, 'application/octet-stream', true)) return;
      return homeModule.uploadNavSound(req, function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/nav-sound/remove') {
      return readJsonBody(req, res, function () { homeModule.removeNavSound(reply); }, 1024);
    }
    if (pathname === '/api/home/launcher/upload' && homeLauncherModule) {
      // It runs as the TV's Home app, so it is held to what a sideloaded package is.
      if (!sideloadVia(req)) return sideloadRefused(res);
      if (!postGuard(req, res, 'application/octet-stream', true)) return;
      return homeLauncherModule.upload(req, String(u.query && u.query.name || ''), function (r) {
        if (!r.ok) return refuseUpload(req, res, r.error, r.status || 400);
        reply(r);
      });
    }
    if (pathname === '/api/home/beat') {
      if (!postGuard(req, res, 'application/json', false)) return;
      return readJsonBody(req, res, function (body) {
        // The hour cycle the view's clock draws, which follows the TV's setting.
        var beatBody = homeModule.beat(body);
        beatBody.clockHour12 = clockHour12();
        if (fromTV(req) && clockModule && clockModule.qtLocale) beatBody.menuLocale = clockModule.qtLocale();
        // Which page belongs in Home's place: the page in it reloads when this changes.
        beatBody.launcher = homeLauncherModule ? homeLauncherModule.revision() : '';
        // Changes when the dashboard saves the launcher's settings, for Glasshouse.storage.onChange.
        if (homeLauncherModule) beatBody.launcherSettings = homeLauncherModule.settingsRevision();
        reply(beatBody);
      });
    }
    // A launcher's values, up to its store's cap in one go rather than the usual 8 KB.
    if (pathname === '/api/home/store' && homeLauncherModule) {
      return readJsonBody(req, res, function (body) { homeLauncherModule.setStore(body, reply); }, homeLauncherModule.MAX_STORE + 1024);
    }
    if (pathname === '/api/home/wallpapers') {
      return readJsonBody(req, res, function (body) { homeModule.setWallpapers(body, reply); }, 128 * 1024);
    }
    return readJsonBody(req, res, function (body) {
      if (pathname === '/api/home/switcher/close') {
        if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
        return appSwitcher.close(body && (body.ids || body.id), reply);
      }
      if (pathname === '/api/home/preview-mute') {
        if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false }));
        return previewMute.set(String(body && body.media || ''), !!body && body.muted === true, reply);
      }
      if (pathname === '/api/home/layout') return homeModule.setLayout(body, reply);
      if (pathname === '/api/home/hidden') return homeModule.setHidden(body, reply);
      if (pathname === '/api/home/hide-lg-home') return homeModule.setHideLgHome(body, reply);
      if (pathname === '/api/home/keep-lg-auto-launch') return homeModule.setKeepLgAutoLaunch(body, reply);
      if (pathname === '/api/home/start-on-home') return homeModule.setStartOnHome(body, reply);
      if (pathname === '/api/home/close-to-last-input') return homeModule.setCloseToLastInput(body, reply);
      if (pathname === '/api/home/start-on-iptv') return homeModule.setStartOnIptv(body, reply);
      // Glasshouse Bar leaves LG's Home its place, so it is switched off. On
      // takeover TVs, enable Glasshouse Home first so the Home key is not
      // briefly handed back to LG's Home before takeover mounts it.
      function swapBar() {
        if (typeof homeModule.isStandalone === 'function' && !homeModule.isStandalone()) {
          return homeModule.enable(function (r) {
            if (!r.ok) return reply(r);
            homebarModule.disable(function (br) {
              if (!br.ok) return homeModule.disable(function () { reply(br); });
              reply(r);
            });
          });
        }
        return homebarModule.disable(function (r) { if (!r.ok) return reply(r); homeModule.enable(reply); });
      }
      if (pathname === '/api/home/enable') {
        if (!homebarModule || !homebarModule.enabled()) return homeModule.enable(reply);
        // Chosen in the Bar's place: the Home button opens it, not the Bar an earlier choice puts first, which the dashboard hides meanwhile.
        if (homeModule.opensBarFirst()) return homeModule.setLayout({ homeOpensBar: false }, function (r) { if (!r.ok) return reply(r); swapBar(); });
        return swapBar();
      }
      if (pathname === '/api/home/bar' && homebarModule) {
        return body && body.on ? homebarModule.enable(reply) : homebarModule.disable(reply);
      }
      if (pathname === '/api/home/disable') return homeModule.disable(reply);
      if (pathname === '/api/home/open') return homeModule.open(body, reply);
      if (pathname === '/api/home/idle-saver') return homeModule.startIdleSaver(reply);
      if (pathname === '/api/home/launcher' && homeLauncherModule) {
        if (body.accent !== undefined) return homeLauncherModule.setAccent(body.revision, body.accent, reply);
        if (body.settings !== undefined) return homeLauncherModule.setSettings(body.revision, body.settings, reply);
        if (typeof body.restoreWallpaper === 'string') return homeLauncherModule.setWallpaper(body.restoreWallpaper, null, reply);
        if (typeof body.address === 'string') {
          if (!sideloadVia(req)) return sideloadRefused(res);
          return homeLauncherModule.setAddress(body.address, reply);
        }
        if (typeof body.remove === 'string') return homeLauncherModule.remove(body.remove, reply);
        if (typeof body.choose === 'string' || body.choose === false) return homeLauncherModule.choose(body.choose, reply);
        return reply({ ok: false, error: 'address, remove or choose expected' });
      }
      if (pathname === '/api/home/search') return homeModule.search.find(body && body.query, reply);
      if (pathname === '/api/home/search/open') return homeModule.search.open(body, reply);
      if (pathname === '/api/home/search/jellyfin') return homeModule.search.jellyfin.save(body, reply);
      if (pathname === '/api/home/recents') {
        var recentApps = homeModule.recentApps, recentId = body && typeof body.id === 'string' ? body.id : '';
        if (body && body.action === 'open') return recentApps.open(recentId, reply);
        if (body && body.action === 'close') return recentApps.close(recentId, reply);
        if (body && body.action === 'closeAll') return recentApps.closeAll(reply);
        return reply({ ok: false, error: 'action must be open, close or closeAll' });
      }
      send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    });
  }
  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

function pipeIptvFile(req, res, file, type) {
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    function go(contentType) {
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': st.size, 'Cache-Control': 'private, max-age=3600' });
      if (req.method === 'HEAD') return res.end();
      var stream = fs.createReadStream(file);
      stream.on('error', function () { res.end(); });
      stream.pipe(res);
    }
    if (type) return go(type);
    fs.open(file, 'r', function (e, fd) {
      if (e) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
      var head = allocBuffer(12);
      fs.read(fd, head, 0, 12, 0, function () {
        fs.close(fd, function () {});
        var t = head[0] === 0x89 && head[1] === 0x50 ? 'image/png' : head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
          : head.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
        if (!t) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
        go(t);
      });
    });
  });
}

function pipeRange(req, res, file, type) {
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) return send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    var m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    var from = 0, to = st.size - 1, partial = false;
    if (m && (m[1] || m[2]) && st.size > 0) {
      if (m[1]) { from = parseInt(m[1], 10); if (m[2]) to = Math.min(to, parseInt(m[2], 10)); }
      else from = Math.max(0, st.size - parseInt(m[2], 10));
      if (!(from <= to)) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + st.size });
        return res.end();
      }
      partial = true;
    }
    var head = { 'Content-Type': type, 'Content-Length': st.size ? to - from + 1 : 0, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (partial) head['Content-Range'] = 'bytes ' + from + '-' + to + '/' + st.size;
    res.writeHead(partial ? 206 : 200, head);
    if (req.method === 'HEAD' || !st.size) return res.end();
    var stream = fs.createReadStream(file, { start: from, end: to });
    stream.on('error', function () { res.end(); });
    res.on('close', function () { try { stream.destroy(); } catch (e) {} });
    stream.pipe(res);
  });
}

function handleIptvRoute(req, res, u, pathname) {
  /** @type {typeof import('./iptv')} */
  var iptvModule = iptvSource;
  if (iptvSource.activate && pathname !== '/api/iptv/nowplaying' && pathname !== '/api/iptv/logo') iptvModule = iptvSource.activate();
  function reply(r) { send(res, r && r.ok === false ? 400 : 200, JSON.stringify(r)); }
  var qs = u.query || {};
  if (req.method === 'GET' || req.method === 'HEAD') {
    // Dashboard reads must never call radioMeta, which can open a station connection.
    if (pathname === '/api/iptv/nowplaying') return reply({ ok: true, nowPlaying: iptvModule.nowPlaying() });
    if (pathname === '/api/iptv/playlists') {
      var st = iptvModule.status();
      // Whether this page may change anything: the POSTs below say the same.
      st.writable = !!(config.allowControl || fromTV(req));
      st.canOpen = !!(homeModule && homeModule.canOpenInternetTv && homeModule.canOpenInternetTv());
      st.tvOn = !homeModule || !homeModule.tvAwake || homeModule.tvAwake();
      st.nowPlaying = iptvModule.nowPlaying ? iptvModule.nowPlaying() : null;
      return reply(st);
    }
    if (pathname === '/api/iptv/app') {
      if (!homeModule || !homeModule.iptvAppStatus) return reply({ ok: true, supported: false, installed: false });
      return homeModule.iptvAppStatus(reply);
    }
    if (pathname === '/api/iptv/groups') return iptvModule.groups(String(qs.pl || ''), reply);
    if (pathname === '/api/iptv/browse') {
      return iptvModule.browse(String(qs.pl || ''), qs.group === undefined ? null : String(qs.group), +qs.page || 0, reply, +qs.size || 0, String(qs.quality || ''), String(qs.region || ''));
    }
    if (pathname === '/api/iptv/lineup') {
      reply(iptvModule.lineup());
      // Read again behind the answer when its copy is old: a change tells the page to ask again.
      return iptvModule.freshenTuner();
    }
    if (pathname === '/api/iptv/radio') return iptvModule.radioStations({ q: String(qs.q || ''), cc: String(qs.cc || ''), pl: String(qs.pl || '') }, reply);
    // Channels of the lineup that look to be one on several sources, for the owner to combine.
    if (pathname === '/api/iptv/same') return reply(iptvModule.sameSuggestions());
    // Where a channel's programmes come from, the entries to choose another from, and the channels that have none.
    if (pathname === '/api/iptv/guidestate') return reply(iptvModule.guideState(String(qs.id || '')));
    if (pathname === '/api/iptv/guidelist') return iptvModule.guideList(String(qs.id || ''), String(qs.q || ''), +qs.from || 0, reply);
    if (pathname === '/api/iptv/guidegaps') return reply(iptvModule.guideGaps());
    if (pathname === '/api/iptv/health') return reply({ ok: true, health: iptvModule.healthStatus() });
    // Home's search: channels and programmes from the guide, never a link.
    if (pathname === '/api/iptv/find') return iptvModule.find(String(qs.q || ''), reply);
    // Home's Sport row: the events the lineup's event channels are named after.
    if (pathname === '/api/iptv/events') return reply(iptvModule.events());
    if (pathname === '/api/iptv/reminders') return reply({ ok: true, reminders: iptvModule.reminders() });
    if (pathname === '/api/iptv/recordings') return reply(iptvModule.recordings());
    if (pathname === '/api/iptv/recording') {
      // A recording's file from the stick, for Home's player, which seeks in it by byte range.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      var recFile = iptvModule.recordingFile(String(qs.rid || ''), String(qs.part || '1'));
      if (!recFile) return send(res, 404, JSON.stringify({ ok: false, error: 'no recording' }));
      return pipeRange(req, res, recFile, 'video/mp2t');
    }
    if (pathname === '/api/iptv/search') return iptvModule.search(String(qs.pl || ''), String(qs.q || ''), String(qs.group || ''), reply, String(qs.quality || ''),
      { page: +qs.page || 0, size: +qs.size || 0, region: String(qs.region || '') });
    if (pathname === '/api/iptv/guide') {
      if (qs.tv) return iptvModule.tunerGuide(String(qs.tv).split(','), reply);
      if (typeof qs.pl === 'string' && typeof qs.key === 'string') {
        return iptvModule.currentProgramme(qs.pl, qs.key, function (now) { reply({ ok: true, now: now }); });
      }
      var nn = iptvModule.nowNext();
      return reply({ ok: true, guide: nn.guide, nextChange: nn.nextChange });
    }
    if (pathname === '/api/iptv/logo') {
      var logo = iptvModule.logoPath(String(qs.pl || ''), String(qs.id || ''));
      if (!logo) return send(res, 404, JSON.stringify({ ok: false, error: 'no logo' }));
      return pipeIptvFile(req, res, logo, null);
    }
    if (pathname === '/api/iptv/schedule') {
      if (qs.pl === iptvModule.tunerId) {
        // Read from the TV's own listings, which may have none yet: an empty list, asked for again later.
        return iptvModule.tunerSchedule(String(qs.key || ''), String(qs.day || ''), function (list) {
          if (!list) return send(res, 404, JSON.stringify({ ok: false, error: 'no schedule' }));
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(list));
        });
      }
      var day = iptvModule.schedule(String(qs.pl || ''), String(qs.key || ''), String(qs.day || ''));
      if (!day) return send(res, 404, JSON.stringify({ ok: false, error: 'no schedule' }));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(day, 'utf8'), 'Cache-Control': 'private, max-age=3600' });
      return res.end(req.method === 'HEAD' ? '' : day);
    }
    if (pathname === '/api/iptv/stream') {
      // The play URL carries the login on Xtream: for the TV's own Home only.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      // full=1: the full-screen player, which may play a recording it can pause (lib/iptv-timeshift);
      // as=hls, ts or transcode: another kind of stream for the channel, for this play only;
      // audio=PID or lang=ISO 639: a tuner channel's sound track (lib/iptv-tsaudio);
      // sounds=1 with lang or name, and at and of: an HLS channel's (lib/iptv-hls pickSound).
      return iptvModule.playUrl(String(qs.pl || ''), String(qs.key || ''), qs.full === '1', function (stream) {
        if (!stream) return send(res, 404, JSON.stringify({ ok: false, error: 'no-stream' }));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        if (stream.error) return res.end(JSON.stringify({ ok: false, error: stream.error }));
        res.end(JSON.stringify({ ok: true, url: stream.url, fallback: stream.fallback, format: stream.format, hdhomerun: stream.hdhomerun, account: stream.account, maxConnections: stream.maxConnections,
          switchable: stream.switchable, timeshift: stream.timeshift === true, pauseOnDemand: stream.pauseOnDemand === true, relay: stream.relay || null, tracks: stream.tracks || null,
          sounds: stream.sounds || null, sound: stream.sound,
          output: stream.output || null, outputs: stream.outputs || null, radio: stream.radio === true, bitrate: stream.bitrate || 0, codec: stream.codec || '',
          // A DASH channel's DRM (lib/iptv-drm): its licence address, headers and keys go to the TV's own page only, as its link does.
          dash: stream.dash || null }));
      }, qs.as === 'hls' || qs.as === 'ts' || qs.as === 'transcode' ? qs.as : '', { audio: qs.audio, lang: qs.lang, sounds: qs.sounds === '1', name: qs.name, at: qs.at, of: qs.of }, qs.retry === '1', { page: Number(qs.page), n: Number(qs.n) });
    }
    if (pathname === '/api/iptv/tune') {
      // Whether the tuner channel in the page's player shows a picture: { picture: true, false or null, audioOnly, width, height }.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.tunerPicture(String(qs.media || ''), function (p) { reply({ ok: true, picture: p.picture, audioOnly: p.audioOnly === true, width: p.width || 0, height: p.height || 0 }); });
    }
    if (pathname === '/api/iptv/tune/subs') {
      // The subtitles of the TV channel in the page's player: { text: [{ id, lang, label, hoh, txt }] }, and with own=1 the one the TV's settings pick.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return (qs.own === '1' ? tunerSubtitles.listWithOwn : tunerSubtitles.list)(String(qs.media || ''), reply);
    }
    if (pathname === '/api/iptv/tracks') {
      // A tuner channel's sound tracks, as the relay read them: { audio: [{ pid, lang, codec, ad }], chosen }.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      var tracks = iptvModule.tracks(String(qs.pl || ''), String(qs.key || ''));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(tracks ? { ok: true, audio: tracks.audio, chosen: tracks.chosen, text: tracks.text || [] } : { ok: false, error: 'not-yet' }));
    }
    if (pathname === '/api/iptv/subs') {
      // A tuner channel's teletext subtitles after since, with the relay's clock (lib/iptv-teletext).
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      var subs = iptvModule.subtitles(String(qs.pl || ''), String(qs.key || ''), String(qs.page || ''), parseInt(qs.since, 10) || 0);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(subs ? { ok: true, cues: subs.cues, base: subs.base, latest: subs.latest, run: subs.run } : { ok: false, error: 'not-yet' }));
    }
    if (pathname === '/api/iptv/radiometa') {
      // ICY Now Playing metadata (Artist - Track) for an internet radio station (lib/iptv-icy).
      if (!fromTV(req) && !authed(qs, req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.radioMeta(String(qs.pl || ''), String(qs.key || ''), function (meta) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(meta || { ok: true, supported: false, raw: '', artist: '', title: '', bitrate: 0 }));
      });
    }
    if (pathname === '/api/iptv/catchup') {
      // A programme from the channel's archive: its address carries the login, as the play link's does.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.catchupUrl(String(qs.pl || ''), String(qs.key || ''), Number(qs.start), Number(qs.end), function (stream) {
        if (!stream) return send(res, 404, JSON.stringify({ ok: false, error: 'no-archive' }));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, url: stream.url, format: stream.format, account: stream.account, maxConnections: stream.maxConnections,
          dash: stream.dash || null, open: stream.open === true }));
      });
    }
    if (pathname === '/api/iptv/relay') {
      // A channel's stream, with a tuner's login or for Home's own player: for the TV's own Home only, like the play link.
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.relay(String(qs.pl || ''), String(qs.key || ''), req, res, qs.as === 'hls' || qs.as === 'ts' || qs.as === 'transcode' ? qs.as : '',
        iptvModule.soundPick({ audio: qs.audio, lang: qs.lang }));
    }
    if (pathname.indexOf('/api/iptv/hls/') === 0) {
      // A secure channel's playlist or piece, for the player of webOS 2, or a channel's playlist in one sound track (lib/iptv-hls).
      if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
      return iptvModule.secureHls(pathname.slice('/api/iptv/hls/'.length), res);
    }
    if (pathname === '/api/iptv/timeshift') {
      if (qs.pl === undefined) return iptvModule.timeshiftStatus(reply);
      var ts = iptvModule.timeshiftStats(String(qs.pl || ''), String(qs.key || ''));
      return reply(ts ? { ok: true, behind: ts.behind, capacity: ts.capacity, kept: ts.kept } : { ok: true, behind: null, capacity: null, kept: null });
    }
  }
  if (req.method === 'POST') {
    if (!config.allowControl && !fromTV(req)) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    // A lineup edit can name up to 2,000 channels with their names and groups.
    return readJsonBody(req, res, function (body) {
      if (pathname === '/api/iptv/playlists') return iptvModule.playlistsAction(body, reply);
      if (pathname === '/api/iptv/selection') return iptvModule.setSelection(body, reply);
      if (pathname === '/api/iptv/lineup') return iptvModule.setLineup(body, reply);
      if (pathname === '/api/iptv/reminder') return reply(iptvModule.setReminder(body));
      if (pathname === '/api/iptv/record') {
        if (body && body.action === 'remove') return reply(iptvModule.removeRecording(body));
        if (body && body.action === 'stop') return reply(iptvModule.stopRecording(body));
        if (body && body.action === 'series') return iptvModule.setSeries(body, reply);
        if (body && body.action === 'margins') return reply(iptvModule.setRecordMargins(body));
        return iptvModule.addRecording(body, reply);
      }
      // Clearing the PIN is the dashboards' alone: Home, on the TV, may only check it or set the first.
      if (pathname === '/api/iptv/pin') return reply(iptvModule.pinAction(body, !fromTV(req)));
      if (pathname === '/api/iptv/lease') return reply(iptvModule.lease(body && body.on === true, body && body.full === true, body && body.open === true, body && body.radio === true, body && body.channel, body && { page: body.page, n: body.n }));
      if (pathname === '/api/iptv/event') return reply(iptvModule.streamEvent(body));
      if (pathname === '/api/iptv/output') return reply(iptvModule.setOutput(body));
      if (pathname === '/api/iptv/timeshift') return reply(iptvModule.setTimeshift(body));
      if (pathname === '/api/iptv/pause') {
        if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
        return iptvModule.pauseLive(body, reply);
      }
      if (pathname === '/api/iptv/tsfirst') return reply(iptvModule.setTsFirst(body));
      if (pathname === '/api/iptv/tuner') return iptvModule.setTuner(body, reply);
      if (pathname === '/api/iptv/tune') {
        // It moves the TV's tuner to a channel in the page's own <video>: for the TV's own pages only.
        if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
        return iptvModule.tuneHere(body, reply);
      }
      if (pathname === '/api/iptv/tune/subs') {
        // Which of them the TV draws, id null for none.
        if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
        return tunerSubtitles.show(String(body && body.media || ''), body ? body.id : null, String(body && body.app || ''), reply);
      }
      if (pathname === '/api/iptv/watched') {
        if (!fromTV(req)) return send(res, 403, JSON.stringify({ ok: false, error: 'forbidden' }));
        return homeModule.watched(body && body.id, reply);
      }
      if (pathname === '/api/iptv/events') return reply(iptvModule.setEvents(body));
      if (pathname === '/api/iptv/check') return iptvModule.checkStream(String(body && body.pl || ''), String(body && body.key || ''), reply);
      if (pathname === '/api/iptv/health') return iptvModule.checkLineup(reply);
      if (pathname === '/api/iptv/open') {
        if (!iptvModule.hasPlaylists()) return reply({ ok: false, error: msg('srv.iptv.noPlaylists', 'no playlists added') });
        var launcherOn = !!(homeLauncherModule && homeLauncherModule.status().chosen);
        if (!homeModule || !homeModule.openInternetTv) {
          return reply({ ok: false, error: msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
        }
        return homeModule.openInternetTv(reply, { standalone: launcherOn, dashboard: !fromTV(req) });
      }
      if (pathname === '/api/iptv/play') {
        var playPl = String((body && body.pl) || '');
        var playKey = String((body && body.key) || '');
        if ((!playPl || !playKey) && body && typeof body.id === 'string') {
          var cut = body.id.indexOf(':');
          if (cut > 0) { playPl = body.id.slice(0, cut); playKey = body.id.slice(cut + 1); }
        }
        var chId = playPl + ':' + playKey;
        var luPlay = iptvModule.lineup();
        // By any of its sources, and played from the one the owner chose.
        var chPlay = (luPlay && luPlay.channels || []).filter(function (c) {
          return c.id === chId || (c.sources || []).some(function (s) { return s.id === chId; });
        })[0];
        if (chPlay) { playPl = chPlay.pl; playKey = chPlay.key; }
        if (!chPlay) return reply({ ok: false, error: msg('srv.iptv.unknownChannel', 'channel not in lineup') });
        // One of the TV's own channels opens in LG's Live TV, unless Glasshouse is to play it. The player asks for LG's itself with lg.
        if (chPlay.tuner && ((body && body.lg === true) || !iptvModule.tunerPlaysHere(playKey))) return iptvModule.openTuner(playKey, body && body.token, reply);
        if (chPlay.unplayable) return reply({ ok: false, error: msg('srv.iptv.unplayableChannel', 'This channel cannot be played on the TV') });
        var launcherOnPlay = !!(homeLauncherModule && homeLauncherModule.status().chosen);
        if (!homeModule || !homeModule.playChannel) {
          return reply({ ok: false, error: msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
        }
        return homeModule.playChannel(playPl, playKey, reply, { standalone: launcherOnPlay });
      }
      if (pathname === '/api/iptv/stop') {
        var station = iptvModule.radioPlaying();
        // Stopped on the TV a moment ago: nothing left to do.
        if (!station) return reply({ ok: true, playing: false });
        if (!homeModule || !homeModule.stopRadio) return reply({ ok: false, error: msg('srv.home.notInUse', 'Glasshouse Home is not in use') });
        return homeModule.stopRadio(station.id, reply);
      }
      if (pathname === '/api/iptv/app') {
        if (!homeModule || !homeModule.iptvAppAction) return reply({ ok: false, error: msg('srv.iptv.appUnsupported', 'not supported on this TV') });
        return homeModule.iptvAppAction(String(body && body.action || ''), reply);
      }
      send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
    // A radio source can carry 200 stations with their names.
    }, pathname === '/api/iptv/lineup' ? 524288 : pathname === '/api/iptv/playlists' ? 65536 : 8192);
  }
  send(res, 404, JSON.stringify({ ok: false, error: 'not found' }));
}

module.exports = {
  init: init,
  sendWheel: sendWheel,
  handleInstallRoute: handleInstallRoute,
  handleHomeRoute: handleHomeRoute,
  handleIptvRoute: handleIptvRoute
};
