/*
 * lib/routes-system.js - Diagnostics, setup, remotes, stats, backup, settings, and control HTTP routes.
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var fs = require('fs');
var http = require('http');
var msg = require('./say').msg;
var shotAccess = require('./shotaccess');
var switchOff = require('./switchoff');
var path = require('path');
var url = require('url');
var devtools = require('./devtools');

var NOT_HANDLED = null;
var SETUP_PENDING = null;
/** @type {typeof import('./appdns') | null} */
var appDnsModule = null;
/** @type {typeof import('./network') | null} */
var networkModule = null;
var applyHaConfig = null;
var changesHaConnection = null;
var madeOnTv = null;
var refuseHaOnTv = null;
/** @type {typeof import('./audiolevels') | null} */
var audioLevelsModule = null;
var saverUpFn = function () { return false; };
var authed = null;
/** @type {typeof import('./backup') | null} */
var backupModule = null;
var checkAlwaysOnSupport = null;
/** @type {typeof import('./chime') | null} */
var chimeModule = null;
var clockHour12 = null;
/** @type {typeof import('./clock') | null} */
var clockModule = null;
var config = null;
var configFilePath = null;
var debugConfigured = null;
var doControl = null;
var fromTV = null;
var getSettingsPayload = null;
/** @type {typeof import('./history') | null} */
var historyModule = null;
/** @type {typeof import('./home') | null} */
var homeModule = null;
var hostPort = null;
var huesyncStatusFn = null;
var iptvModule = null;
/** @type {typeof import('./idlepoweroff') | null} */
var idlePowerOffModule = null;
var installBusyRefusal = null;
var isSetupEmulated = null;
var keyboardUpFn = null;
var lanOrigin = null;
/** @type {typeof import('./lgsettings') | null} */
var lgSettingsModule = null;
var localAddress4 = null;
/** @type {typeof import('./logs') | null} */
var logsModule = null;
var luna = null;
/** @type {typeof import('./lutslots') | null} */
var lutSlots = null;
var networkOpen = null;
/** @type {typeof import('./ntp') | null} */
var ntpModule = null;
/** @type {typeof import('./oled') | null} */
var oledModule = null;
/** @type {typeof import('./perfhistory') | null} */
var perfHistoryModule = null;
var piccapStatusFn = null;
var postGuard = null;
var holdsToken = null;
/** @type {typeof import('./power') | null} */
var powerModule = null;
/** @type {typeof import('./preload') | null} */
var preloadModule = null;
var prometheusEnabled = null;
/** @type {typeof import('./prometheus') | null} */
var prometheusModule = null;
/** @type {typeof import('./quickaccess') | null} */
var quickAccessModule = null;
var readJsonBody = null;
/** @type {typeof import('./recommended') | null} */
var recommendedModule = null;
/** @type {typeof import('./remotedetect') | null} */
var remoteDetectModule = null;
/** @type {typeof import('./remotekeys') | null} */
var remoteKeysModule = null;
var restartSoon = null;
/** @type {typeof import('./screencolour') | null} */
var screenColourModule = null;
/** @type {typeof import('./screenshots') | null} */
var screenshotsModule = null;
/** @type {typeof import('./screentime') | null} */
var screentimeModule = null;
var send = null;
/** @type {typeof import('./services') | null} */
var servicesModule = null;
var setNetworkAccess = null;
var setupState = null;
var simulatedSetupState = null;
/** @type {typeof import('./sshkeys') | null} */
var sshKeysModule = null;
var startHandoff = null;
var stopHandoff = null;
/** @type {typeof import('./storagescan') | null} */
var storageScanModule = null;
/** @type {typeof import('./sysinfo') | null} */
var sysinfoModule = null;
/** @type {typeof import('./syslog') | null} */
var syslogModule = null;
/** @type {typeof import('./telemetry') | null} */
var telemetryModule = null;
var usbPowerModule = null;
var tvApp = null;
var unlinkQuiet = null;
var updateSummary = null;
var validateSettings = null;
var versionStr = null;
var withoutNetworkIdentity = null;
var writeSettings = null;

function init(ctx) {
  ctx = ctx || {};
  if (ctx.NOT_HANDLED !== undefined) NOT_HANDLED = ctx.NOT_HANDLED;
  if (ctx.SETUP_PENDING !== undefined) SETUP_PENDING = ctx.SETUP_PENDING;
  if (ctx.appDnsModule !== undefined) appDnsModule = ctx.appDnsModule;
  if (ctx.networkModule !== undefined) networkModule = ctx.networkModule;
  if (ctx.applyHaConfig !== undefined) applyHaConfig = ctx.applyHaConfig;
  if (ctx.changesHaConnection !== undefined) changesHaConnection = ctx.changesHaConnection;
  if (ctx.madeOnTv !== undefined) madeOnTv = ctx.madeOnTv;
  if (ctx.refuseHaOnTv !== undefined) refuseHaOnTv = ctx.refuseHaOnTv;
  if (ctx.audioLevelsModule !== undefined) audioLevelsModule = ctx.audioLevelsModule;
  if (ctx.saverUp) saverUpFn = ctx.saverUp;
  if (ctx.authed !== undefined) authed = ctx.authed;
  if (ctx.backupModule !== undefined) backupModule = ctx.backupModule;
  if (ctx.checkAlwaysOnSupport !== undefined) checkAlwaysOnSupport = ctx.checkAlwaysOnSupport;
  if (ctx.clockHour12 !== undefined) clockHour12 = ctx.clockHour12;
  if (ctx.clockModule !== undefined) clockModule = ctx.clockModule;
  if (ctx.config !== undefined) config = ctx.config;
  if (ctx.configFilePath !== undefined) configFilePath = ctx.configFilePath;
  if (ctx.debugConfigured !== undefined) debugConfigured = ctx.debugConfigured;
  if (ctx.doControl !== undefined) doControl = ctx.doControl;
  if (ctx.fromTV !== undefined) fromTV = ctx.fromTV;
  if (ctx.holdsToken !== undefined) holdsToken = ctx.holdsToken;
  if (ctx.getSettingsPayload !== undefined) getSettingsPayload = ctx.getSettingsPayload;
  if (ctx.historyModule !== undefined) historyModule = ctx.historyModule;
  if (ctx.homeModule !== undefined) homeModule = ctx.homeModule;
  if (ctx.hostPort !== undefined) hostPort = ctx.hostPort;
  if (ctx.huesyncStatusFn !== undefined) huesyncStatusFn = ctx.huesyncStatusFn;
  if (ctx.iptvModule !== undefined) iptvModule = ctx.iptvModule;
  if (ctx.chimeModule !== undefined) chimeModule = ctx.chimeModule;
  if (ctx.idlePowerOffModule !== undefined) idlePowerOffModule = ctx.idlePowerOffModule;
  if (ctx.installBusyRefusal !== undefined) installBusyRefusal = ctx.installBusyRefusal;
  if (ctx.isSetupEmulated !== undefined) isSetupEmulated = ctx.isSetupEmulated;
  if (ctx.keyboardUpFn !== undefined) keyboardUpFn = ctx.keyboardUpFn;
  if (ctx.lanOrigin !== undefined) lanOrigin = ctx.lanOrigin;
  if (ctx.lgSettingsModule !== undefined) lgSettingsModule = ctx.lgSettingsModule;
  if (ctx.localAddress4 !== undefined) localAddress4 = ctx.localAddress4;
  if (ctx.logsModule !== undefined) logsModule = ctx.logsModule;
  if (ctx.luna !== undefined) luna = ctx.luna;
  if (ctx.lutSlots !== undefined) lutSlots = ctx.lutSlots;
  if (ctx.networkOpen !== undefined) networkOpen = ctx.networkOpen;
  if (ctx.ntpModule !== undefined) ntpModule = ctx.ntpModule;
  if (ctx.oledModule !== undefined) oledModule = ctx.oledModule;
  if (ctx.perfHistoryModule !== undefined) perfHistoryModule = ctx.perfHistoryModule;
  if (ctx.piccapStatusFn !== undefined) piccapStatusFn = ctx.piccapStatusFn;
  if (ctx.postGuard !== undefined) postGuard = ctx.postGuard;
  if (ctx.powerModule !== undefined) powerModule = ctx.powerModule;
  if (ctx.preloadModule !== undefined) preloadModule = ctx.preloadModule;
  if (ctx.prometheusEnabled !== undefined) prometheusEnabled = ctx.prometheusEnabled;
  if (ctx.prometheusModule !== undefined) prometheusModule = ctx.prometheusModule;
  if (ctx.quickAccessModule !== undefined) quickAccessModule = ctx.quickAccessModule;
  if (ctx.readJsonBody !== undefined) readJsonBody = ctx.readJsonBody;
  if (ctx.recommendedModule !== undefined) recommendedModule = ctx.recommendedModule;
  if (ctx.remoteDetectModule !== undefined) remoteDetectModule = ctx.remoteDetectModule;
  if (ctx.remoteKeysModule !== undefined) remoteKeysModule = ctx.remoteKeysModule;
  if (ctx.restartSoon !== undefined) restartSoon = ctx.restartSoon;
  if (ctx.screenColourModule !== undefined) screenColourModule = ctx.screenColourModule;
  if (ctx.screenshotsModule !== undefined) screenshotsModule = ctx.screenshotsModule;
  if (ctx.screentimeModule !== undefined) screentimeModule = ctx.screentimeModule;
  if (ctx.send !== undefined) send = ctx.send;
  if (ctx.servicesModule !== undefined) servicesModule = ctx.servicesModule;
  if (ctx.setNetworkAccess !== undefined) setNetworkAccess = ctx.setNetworkAccess;
  if (ctx.setupState !== undefined) setupState = ctx.setupState;
  if (ctx.simulatedSetupState !== undefined) simulatedSetupState = ctx.simulatedSetupState;
  if (ctx.sshKeysModule !== undefined) sshKeysModule = ctx.sshKeysModule;
  if (ctx.startHandoff !== undefined) startHandoff = ctx.startHandoff;
  if (ctx.stopHandoff !== undefined) stopHandoff = ctx.stopHandoff;
  if (ctx.storageScanModule !== undefined) storageScanModule = ctx.storageScanModule;
  if (ctx.sysinfoModule !== undefined) sysinfoModule = ctx.sysinfoModule;
  if (ctx.syslogModule !== undefined) syslogModule = ctx.syslogModule;
  if (ctx.telemetryModule !== undefined) telemetryModule = ctx.telemetryModule;
  if (ctx.tvApp !== undefined) tvApp = ctx.tvApp;
  if (ctx.usbPowerModule !== undefined) usbPowerModule = ctx.usbPowerModule;
  if (ctx.unlinkQuiet !== undefined) unlinkQuiet = ctx.unlinkQuiet;
  if (ctx.updateSummary !== undefined) updateSummary = ctx.updateSummary;
  if (ctx.validateSettings !== undefined) validateSettings = ctx.validateSettings;
  if (ctx.versionStr !== undefined) versionStr = ctx.versionStr;
  if (ctx.withoutNetworkIdentity !== undefined) withoutNetworkIdentity = ctx.withoutNetworkIdentity;
  if (ctx.writeSettings !== undefined) writeSettings = ctx.writeSettings;
}

function handleDiagnosticsAndSetupRoute(req, res, u, pathname) {
  if (pathname === '/api/hdmi') {
    return telemetryModule.hdmiInputs(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  if (pathname === '/api/usb' && usbPowerModule) {
    return usbPowerModule.connected(function (r) {
      var all = r.sockets.reduce(function (list, s) { return list.concat(s.devices); }, r.devices);
      // Only with a drive in is the TV asked for its own list of them, to eject from.
      if (!homeModule || !config.allowControl || !all.some(function (d) { return d.kind === 'drive'; })) return send(res, 200, JSON.stringify(r));
      homeModule.usbDrives(function (drives) {
        r.drives = drives;
        send(res, 200, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/usb/eject' && req.method === 'POST' && homeModule) {
    if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    return readJsonBody(req, res, function (body) {
      homeModule.ejectDrive(String(body && body.id || ''), function (r) { send(res, 200, JSON.stringify(r)); });
    });
  }

  if (pathname === '/api/servicemenu') {
    return oledModule.serviceMenuState(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  if (pathname === '/api/logs/power-timeouts') {
    if (!logsModule || typeof logsModule.getPowerTimeouts !== 'function') {
      return send(res, 503, JSON.stringify({ ok: false, error: 'logs module unavailable' }));
    }
    return logsModule.getPowerTimeouts({
      redact: u.query.redact === '1' || u.query.redact === 'true'
    }, function (err, result) {
      if (err) return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      send(res, 200, JSON.stringify(result));
    });
  }

  if (pathname === '/api/logs/debug' && req.method === 'POST' && logsModule) {
    if (!config.allowControl || debugConfigured) return send(res, 403, JSON.stringify({ ok: false }));
    return readJsonBody(req, res, function (body) {
      if (!body || !logsModule.setDebugMinutes(body.minutes, Date.now())) return send(res, 400, JSON.stringify({ ok: false }));
      console.log('logs: temporary debug logging ' + (body.minutes ? 'on for ' + body.minutes + ' min' : 'off'));
      send(res, 200, JSON.stringify({ ok: true, debugMs: logsModule.debugRemaining(Date.now()) }));
    });
  }

  if (pathname === '/api/logs') {
    if (!logsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'logs module unavailable' }));
    var sourcesParam = u.query.sources ? String(u.query.sources).split(',') : null;
    var limitParam = u.query.limit ? parseInt(u.query.limit, 10) : 100;
    var filterParam = u.query.filter ? String(u.query.filter) : '';
    var redactParam = u.query.redact === '1' || u.query.redact === 'true';
    return logsModule.getLogs({
      sources: sourcesParam,
      limit: limitParam,
      filter: filterParam,
      since: u.query.since ? String(u.query.since) : '',
      redact: redactParam
    }, function (err, result) {
      if (err) return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
      result.debugMs = logsModule.debugRemaining(Date.now());
      result.debugConfigured = debugConfigured;
      result.debugAllowed = !!config.allowControl;
      send(res, 200, JSON.stringify(result));
    });
  }

  if (pathname === '/api/screenshots' || pathname === '/api/screenshots/image') {
    if (!screenshotsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'screenshots module unavailable' }));
    var shotsOn = screenshotsModule.isEnabled();
    /*
     * A screenshot shows what was on the TV, perhaps someone else's: it is seen
     * on the TV itself, with a token or with explicit remote approval. Never by
     * anyone who can reach the port, nor with the password alone.
     * The switch itself shows nothing, so it follows controls like any other.
     */
    var localShots = fromTV(req);
    var manageShots = localShots || holdsToken(req);
    var approval = shotAccess.status(req);
    var shotsHere = manageShots || approval.allowed;
    if (pathname === '/api/screenshots' && req.method === 'POST') {
      return readJsonBody(req, res, function (body) {
        if (body && body.action === 'revoke' && localShots) {
          return done(shotAccess.revoke() ? { ok: true } : { ok: false, error: msg('srv.shots.failed', 'Could not revoke access.') });
        }
        if (!config.allowControl) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
        function done(r) { send(res, r.ok ? 200 : 400, JSON.stringify(r)); }
        // The switch shows nothing, so any dashboard with controls may change it.
        if (body && body.action === 'enable') {
          if (body.on !== true && !shotAccess.revoke()) return done({ ok: false, error: msg('srv.shots.failed', 'Could not revoke access.') });
          return screenshotsModule.setEnabled(body.on === true, done);
        }
        if (body && body.action === 'request' && !shotsHere && screenshotsModule.isEnabled()) {
          return shotAccess.request(req, function (err, code, cookie) {
            if (err) return done({ ok: false, error: err });
            send(res, 200, JSON.stringify({ ok: true, code: code }), null, cookie);
          });
        }
        if (!manageShots) return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.screenshots.notHere', 'Screenshots can be seen on the TV itself, or from here once the dashboard has a token') }));
        if (!screenshotsModule.isEnabled()) return done({ ok: false, error: msg('srv.screenshots.off', 'Screenshots are switched off') });
        if (body && body.action === 'delete') return screenshotsModule.remove(body.id, done);
        if (body && body.action === 'clear') return screenshotsModule.clear(done);
        done({ ok: false, error: 'enable, delete or clear expected' });
      });
    }
    if (pathname === '/api/screenshots' && req.method === 'GET' && (!shotsOn || !shotsHere)) {
      return send(res, 200, JSON.stringify({ ok: true, enabled: shotsOn, supported: true, here: shotsHere,
        code: approval.code, disablePending: screenshotsModule.isDisablePending(), writable: !!config.allowControl, screenshots: [] }));
    }
    if (!shotsOn || !shotsHere) return send(res, shotsOn ? 403 : 404, JSON.stringify({ ok: false, error: shotsOn ? msg('srv.screenshots.notHere', 'Screenshots can be seen on the TV itself, or from here once the dashboard has a token') : msg('srv.screenshots.off', 'Screenshots are switched off') }));
    if (pathname === '/api/screenshots/image' && (req.method === 'GET' || req.method === 'HEAD')) {
      return screenshotsModule.openImage(u.query.id, function (image) {
        if (!image.ok) return send(res, 404, JSON.stringify(image));
        if (res.finished || (req.connection && req.connection.destroyed)) return fs.close(image.fd, function () {});
        var headers = {
          'Content-Type': 'image/png', 'Content-Length': image.size,
          'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer'
        };
        if (req.method === 'HEAD') return fs.close(image.fd, function () { res.writeHead(200, headers); res.end(); });
        var stream = fs.createReadStream(image.path, { fd: image.fd, autoClose: true });
        stream.on('error', function () { res.destroy(); });
        res.on('close', function () { stream.destroy(); });
        res.writeHead(200, headers);
        stream.pipe(res);
      });
    }
    if (pathname === '/api/screenshots' && req.method === 'GET') {
      return screenshotsModule.list(function (r) {
        r.writable = !!config.allowControl;
        r.enabled = true;
        r.supported = true;
        r.here = true;
        r.canDelete = manageShots && !!config.allowControl;
        r.canRevoke = localShots && approval.active;
        send(res, r.ok ? 200 : 500, JSON.stringify(r));
      });
    }
    return send(res, 405, JSON.stringify({ ok: false, error: 'method not allowed' }));
  }

  if (pathname === '/api/setup/recommended' && recommendedModule) {
    var recDemo = isSetupEmulated(u.query);
    if (!fromTV(req) && !authed(u.query, req) && !recDemo) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (req.method === 'GET') {
      return checkAlwaysOnSupport(function (hasAR) {
        var rst = recommendedModule.status(recDemo, hasAR || recDemo);
        rst.writable = !!config.allowControl;
        send(res, 200, JSON.stringify(rst));
      });
    }
    if (req.method === 'POST') {
      if (!recDemo && !config.allowControl) {
        return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      }
      return readJsonBody(req, res, function (body) {
        var bDemo = recDemo || isSetupEmulated(u.query, body);
        if (body && body.dismiss) {
          if (bDemo) return send(res, 200, JSON.stringify({ ok: true, demo: true }));
          return recommendedModule.dismiss(function (r) { send(res, 200, JSON.stringify(r || { ok: true })); });
        }
        return checkAlwaysOnSupport(function (hasAR) {
          recommendedModule.apply(body && Array.isArray(body.ids) ? body.ids : null, function (r) {
            send(res, r && r.ok ? 200 : 500, JSON.stringify(r || { ok: false, error: 'failed' }));
          }, bDemo, hasAR || bDemo);
        });
      });
    }
    return send(res, 405, JSON.stringify({ ok: false, error: 'GET or POST' }));
  }

  // First-run setup and the TV's own settings. The TV only: see fromTV.
  if (pathname === '/api/setup') {
    var isDemo = isSetupEmulated(u.query);
    if (!fromTV(req) && !isDemo) return send(res, 403, JSON.stringify({ ok: false, error: 'only from the TV itself' }));
    if (req.method === 'GET') {
      /*
       * Setup offers Always-on only on a TV that has it (a C2 on webOS 9.2
       * does, a B8 on 4.4 does not). A B8 still answers for the alwaysOn value,
       * so whether the TV has the feature is telemetry's alwaysOnSupported.
       */
      return checkAlwaysOnSupport(function (has) {
        var st = setupState(isDemo, has || isDemo);
        if (!has && !isDemo) return send(res, 200, JSON.stringify(st));
        if (isDemo) {
          if (st.alwaysReady === undefined) st.alwaysReady = true;
          return send(res, 200, JSON.stringify(st));
        }
        luna('com.webos.service.settings/getSystemSettings',
             { category: 'general', keys: ['alwaysOn'] }, function (r) {
          var ar = r && r.returnValue !== false && r.settings && r.settings.alwaysOn;
          if (ar !== undefined && ar !== null) st.alwaysReady = ar === 'on' || ar === true;
          send(res, 200, JSON.stringify(st));
        });
      });
    }
    if (req.method !== 'POST') return send(res, 405, JSON.stringify({ ok: false, error: 'GET or POST' }));
    if (String(req.headers['content-type'] || '').toLowerCase().indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var stBody = '';
    req.on('data', function (d) { stBody += d; if (stBody.length > 1024) req.destroy(); });
    req.on('end', function () {
      var a = null;
      try { a = JSON.parse(stBody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      var actionDemo = isDemo || isSetupEmulated(u.query, a);
      if (actionDemo) {
        if (a.action === 'network') {
          simulatedSetupState.network = !!a.open;
          return send(res, 200, JSON.stringify({ ok: true, restarting: false, demo: true }));
        }
        if (a.action === 'alwaysReady') {
          simulatedSetupState.alwaysReady = !!a.on;
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        if (a.action === 'handoff') {
          var dummyUrl = (lanOrigin() || 'http://' + hostPort(localAddress4() || '192.168.1.131', config.port || 8080)) + '/?c=demo';
          return send(res, 200, JSON.stringify({ ok: true, url: dummyUrl, demo: true }));
        }
        if (a.action === 'handoffStop') {
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        if (a.action === 'recommended') {
          if (!recommendedModule) return send(res, 200, JSON.stringify({ ok: true, applied: [], failed: [], demo: true }));
          return checkAlwaysOnSupport(function (hasAR) {
            recommendedModule.apply(Array.isArray(a.ids) ? a.ids : null, function (r) {
              if (r && r.applied && r.applied.indexOf('alwaysReady') !== -1) simulatedSetupState.alwaysReady = true;
              send(res, 200, JSON.stringify(r));
            }, true, hasAR || true);
          });
        }
        if (a.action === 'recommendedDismiss') {
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        if (a.action === 'done') {
          return send(res, 200, JSON.stringify({ ok: true, demo: true }));
        }
        return send(res, 400, JSON.stringify({ ok: false, error: 'unknown action' }));
      }
      if (!config.allowControl && a.action !== 'done') {
        return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
      }
      if (a.action === 'network') {
        if (installBusyRefusal(res)) return;
        var open = !!a.open;
        if (open === networkOpen()) return send(res, 200, JSON.stringify({ ok: true, restarting: false }));
        return setNetworkAccess(open, function (err) {
          if (err) return send(res, 500, JSON.stringify({ ok: false, error: msg('srv.saveSettingFailed.plain', 'could not save the setting') }));
          console.log('setup: dashboard ' + (open ? 'opened to the network' : 'closed to this TV') + ', restarting');
          /*
           * Answer before restarting: the restart kills this process, and the
           * browser needs the result to know the save itself succeeded.
           */
          send(res, 200, JSON.stringify({ ok: true, restarting: true }));
          restartSoon(250, 'setup');
        });
      }
      if (a.action === 'alwaysReady') {
        return doControl('alwaysReady', !!a.on, function (r) {
          send(res, r && r.ok ? 200 : 500, JSON.stringify(r && r.ok ? { ok: true } : { ok: false, error: msg('srv.tvRefused', 'the TV would not change it') }));
        });
      }
      if (a.action === 'handoff') {
        return startHandoff(function (err, link) {
          if (err) return send(res, 500, JSON.stringify({ ok: false, error: err.message }));
          send(res, 200, JSON.stringify({ ok: true, url: link }));
        });
      }
      if (a.action === 'handoffStop') {
        stopHandoff();
        return send(res, 200, JSON.stringify({ ok: true }));
      }
      if (a.action === 'recommended' && recommendedModule) {
        return checkAlwaysOnSupport(function (hasAR) {
          recommendedModule.apply(Array.isArray(a.ids) ? a.ids : null, function (r) {
            send(res, r && r.ok ? 200 : 500, JSON.stringify(r || { ok: false, error: 'failed' }));
          }, false, hasAR);
        });
      }
      if (a.action === 'recommendedDismiss' && recommendedModule) {
        return recommendedModule.dismiss(function (r) {
          send(res, 200, JSON.stringify(r || { ok: true }));
        });
      }
      if (a.action === 'done') {
        unlinkQuiet(SETUP_PENDING);
        return send(res, 200, JSON.stringify({ ok: true }));
      }
      send(res, 400, JSON.stringify({ ok: false, error: 'unknown action' }));
    });
    return;
  }

  if (pathname === '/api/tvapp') {
    return tvApp('status', function (r) {
      if (r && r.ok) r.writable = config.allowControl;
      send(res, 200, JSON.stringify(r));
    });
  }

  // Stored picture-calibration files (size and checksum only), where the TV has them.
  if (pathname === '/api/lutslots') {
    return lutSlots.readSlots(function (r) {
      send(res, 200, JSON.stringify({ ok: true, available: !!r.available, slots: r.slots || [] }));
    });
  }

  // getExternalPqData as a modern LG answers it, from the stored slot files. The
  // reply carries table bytes, so it is behind auth and is not logged.
  if (pathname === '/api/externalpq/getExternalPqData' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return readJsonBody(req, res, function (body) {
      lutSlots.readTable(body && body.command, body && body.picMode, body && body.profileNo, body && body.colorSpace, function (r) {
        send(res, 200, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/oledcare') {
    return telemetryModule.collectStats(function (st) {
      var oledData = (st && st.oled) || {};
      send(res, 200, JSON.stringify({
        ok: true,
        isOled: !!(st && st.oled),
        available: !!(st && st.oled),
        // Whether this TV has the service the service menu goes through.
        serviceControls: oledModule.oledProtControllable(),
        writable: config.allowControl,
        // null where the TV says nothing; oled.js has the precedence.
        gsr: (oledData.gsr_enabled === undefined) ? null : oledData.gsr_enabled,
        tpc: (oledData.tpc_enabled === undefined) ? null : oledData.tpc_enabled,
        gsrStressCount: (oledData.gsr_stress_count === undefined) ? null : oledData.gsr_stress_count,
        screenShift: oledData.screen_shift || null,
        logoDimming: oledData.logo_dimming || null,
        // The panel's own wear figures, which belong beside the switches
        // that decide how hard it is worked.
        panelHours: (oledData.panel_hours === undefined) ? null : oledData.panel_hours,
        hoursUntilComp: (oledData.hours_until_comp === undefined) ? null : oledData.hours_until_comp,
        compInterval: (oledData.comp_interval_hours === undefined) ? 4 : oledData.comp_interval_hours,
        hoursUntilRefresher: (oledData.hours_until_refresher === undefined) ? null : oledData.hours_until_refresher,
        refresherInterval: (oledData.refresher_interval_hours === undefined) ? 2000 : oledData.refresher_interval_hours,
        compStatus: oledData.comp_status || null,
        refresherStatus: oledData.refresher_status || null,
        compCycles: (oledData.comp_cycles === undefined) ? null : oledData.comp_cycles,
        refresherCycles: (oledData.refresher_cycles === undefined) ? null : oledData.refresher_cycles,
        failureAlerts: (oledData.failure_alerts === undefined) ? null : oledData.failure_alerts
      }));
    });
  }

  // Watch time, by UTC hour, for the last days (35 unless asked, at most 400).
  if (pathname === '/api/history' && historyModule) {
    var historyDays = parseInt(u.query.days, 10);
    if (!(historyDays >= 1 && historyDays <= 400)) historyDays = 35;
    var historyNow = Date.now();
    var historyReply = historyModule.query(historyNow - historyDays * 86400000, historyNow);
    historyReply.ok = true;
    return send(res, 200, JSON.stringify(historyReply));
  }

  /*
   * The keys that may log in as root over SSH: GET lists them, POST adds one,
   * removes one or deletes the file. A key is a way in that outlasts this
   * server, so changing them needs the token itself, not only that there is
   * one: a password opens the rest of the dashboard without it. A request
   * from the TV itself is refused, with the token too: /api/caps gives it to
   * any app there, and a key added that way is root.
   */
  if (pathname === '/api/ssh' && sshKeysModule) {
    var sshNeedsToken = !holdsToken(req) || madeOnTv(req);
    if (req.method !== 'POST') {
      return sshKeysModule.status(function (r) {
        r.writable = !!config.allowControl && !sshNeedsToken;
        r.needsToken = !!config.allowControl && sshNeedsToken;
        // A key's comment is often its owner's address: only for whoever could change the keys.
        if (sshNeedsToken) {
          (r.keys || []).forEach(function (k) { delete k.comment; delete k.options; });
        }
        send(res, 200, JSON.stringify(r));
      });
    }
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (sshNeedsToken) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.ssh.needsToken', 'Changing SSH keys needs a token in config.json.') }));
    }
    return readJsonBody(req, res, function (body) {
      var sshReply = function (r) {
        if (r.ok) r.writable = true;
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
      };
      if (body.action === 'add') return sshKeysModule.add(body.key, sshReply);
      if (body.action === 'remove') return sshKeysModule.remove(String(body.fingerprint || ''), sshReply);
      if (body.action === 'deleteFile') return sshKeysModule.deleteFile(sshReply);
      send(res, 400, JSON.stringify({ ok: false, error: 'unknown action' }));
    });
  }
  // Screen-time limits: GET for the Advanced tab, POST to change any of the settings.
  if (pathname === '/api/screentime' && screentimeModule) {
    if (req.method !== 'POST') {
      var stReply = screentimeModule.status(Date.now());
      stReply.ok = true;
      stReply.writable = !!config.allowControl;
      return send(res, 200, JSON.stringify(stReply));
    }
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var st = screentimeModule.validate(body);
      if (st.error) return send(res, 400, JSON.stringify({ ok: false, error: st.error }));
      writeSettings({ screenTime: st.value }, function (err) {
        if (err) return send(res, 500, JSON.stringify({ ok: false, error: 'could not save setting: ' + err.message }));
        screentimeModule.apply(st.value);
        var stSaved = screentimeModule.status(Date.now());
        stSaved.ok = true;
        stSaved.writable = true;
        send(res, 200, JSON.stringify(stSaved));
      });
    });
  }

  // Power off when the remote isn't used (lib/idlepoweroff).
  if (pathname === '/api/idlepoweroff' && idlePowerOffModule) {
    if (req.method !== 'POST') {
      var ipReply = idlePowerOffModule.status();
      ipReply.ok = true;
      ipReply.writable = !!config.allowControl;
      return send(res, 200, JSON.stringify(ipReply));
    }
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      var ip = idlePowerOffModule.validate(body);
      if (ip.error) return send(res, 400, JSON.stringify({ ok: false, error: ip.error }));
      writeSettings({ idlePowerOff: ip.value }, function (err) {
        if (err) return send(res, 500, JSON.stringify({ ok: false, error: 'could not save setting: ' + err.message }));
        config.idlePowerOff = ip.value;
        idlePowerOffModule.apply();
        var ipSaved = idlePowerOffModule.status();
        ipSaved.ok = true;
        ipSaved.writable = true;
        send(res, 200, JSON.stringify(ipSaved));
      });
    });
  }

  // The Performance view's charts: the processor, memory, network and
  // temperature over the last 5 minutes, hour or day.
  // The System info view's fixed facts, and how the TV has been powered on.
  if (pathname === '/api/sysinfo' && sysinfoModule) {
    var si = {};
    var facts = sysinfoModule.read();
    for (var sk in facts) si[sk] = facts[sk];
    si.ok = true;
    si.flashWritten = sysinfoModule.flashWritten(Date.now());
    si.powerOns = powerModule && typeof powerModule.powerOns === 'function' ? powerModule.powerOns() : null;
    return send(res, 200, JSON.stringify(si));
  }
  // The colours on screen, for the dashboard's glow: colours only, no picture.
  if (pathname === '/api/screen-colour' && screenColourModule) {
    /*
     * PicCap and Hue Sync stream from the TV's capture hardware themselves, and
     * a capture of ours beside theirs could stall their stream. While either is
     * capturing, the glow waits. Their status is asked as the stats ask it for
     * the Ambient Light tab, from the same caches.
     */
    return piccapStatusFn(function (pc) {
      huesyncStatusFn(function (hs) {
        var busy = pc && pc.running ? 'piccap' : hs && hs.streaming ? 'huesync' : null;
        if (busy) return send(res, 200, JSON.stringify({ ok: false, busy: busy }));
        screenColourModule.read(function (c) { send(res, 200, JSON.stringify(c)); });
      });
    });
  }
  if (pathname === '/api/storage' && storageScanModule) {
    // A rescan only by POST, so a page load never forces one.
    return storageScanModule.query(req.method === 'POST', function (d) { send(res, 200, JSON.stringify(d)); });
  }
  if (pathname === '/api/tv-activity' && perfHistoryModule && (req.method === 'GET' || req.method === 'HEAD')) {
    return send(res, 200, JSON.stringify(perfHistoryModule.activity()));
  }
  if (pathname === '/api/perf' && perfHistoryModule) {
    return send(res, 200, JSON.stringify(perfHistoryModule.query(String(u.query.range || '5m'))));
  }

  if (pathname === '/api/cpu') {
    return telemetryModule.collectCpuProcesses(function (r) { send(res, 200, JSON.stringify(r)); });
  }

  if (pathname === '/api/processes') {
    var allProcesses = u.query.all === '1' || u.query.all === 'true';
    return telemetryModule.collectProcesses(allProcesses, function (r) { send(res, 200, JSON.stringify(r)); });
  }

  return NOT_HANDLED;
}

function handleRemotesAndSystemRoute(req, res, u, pathname, readOnly) {
  if (pathname === '/api/quickaccess' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!quickAccessModule) return send(res, 503, JSON.stringify({ ok: false, error: 'quick access module unavailable' }));
      var reply = function (r) { send(res, r && r.ok ? 200 : 400, JSON.stringify(r)); };
      if (body && body.reset === true) {
        return quickAccessModule.restore(function (ok) {
          reply(ok ? { ok: true } : { ok: false, error: msg('srv.quickAccess.saveFailed', 'The TV did not save the change') });
        });
      }
      // { key, lg: true }: the key as LG has it (#1539).
      if (body && body.lg === true) return quickAccessModule.resetQuickAccess(body.key, reply);
      quickAccessModule.setQuickAccess(body && body.key, body && body.id, reply);
    });
  }

  if (pathname === '/api/remote/available' && req.method === 'GET') {
    var remoteAvailable = function (available) {
      send(res, 200, JSON.stringify({ ok: true, available: available }));
    };
    var checkRemoteKeys = function () {
      if (!remoteKeysModule) return remoteAvailable(false);
      remoteKeysModule.isSupported(remoteAvailable);
    };
    if (!quickAccessModule) return checkRemoteKeys();
    return quickAccessModule.isSupported(function (supported) {
      if (supported) return remoteAvailable(true);
      checkRemoteKeys();
    });
  }

  // What the remote's keys do, on its own for the Home tab's Guide button choice.
  // The LG remotes in use with this TV, for the Remote tab.
  if (pathname === '/api/remotes' && req.method === 'GET') {
    if (!remoteDetectModule) return send(res, 200, JSON.stringify({ ok: true, remotes: [], devices: [] }));
    return remoteDetectModule.detect(function (r) {
      send(res, 200, JSON.stringify({ ok: true, remotes: r.remotes, devices: r.devices }));
    }, req.url.indexOf('fresh=1') !== -1);
  }
  if (pathname === '/api/remotekeys' && req.method === 'GET') {
    if (!remoteKeysModule) return send(res, 200, JSON.stringify({ ok: true, supported: false }));
    return remoteKeysModule.getRemoteKeys(function (rk) {
      // Whether a key can be set, so a page that asks for the keys alone still
      // knows if the tiles should be live.
      if (rk) rk.writable = !!config.allowControl;
      send(res, 200, JSON.stringify(rk || { ok: true, supported: false }));
    });
  }
  // How the volume shows on the TV, for the Audio tab.
  if (pathname === '/api/remotekeys/volume' && req.method === 'GET') {
    if (!remoteKeysModule) return send(res, 200, JSON.stringify({ ok: false }));
    return remoteKeysModule.getVolumeSettings(function (r) {
      r.writable = !!config.allowControl;
      send(res, 200, JSON.stringify(r));
    });
  }
  // The bar's page asks for it while a Brightness key is held.
  if (pathname === '/api/remotekeys/brightness' && req.method === 'GET') {
    if (!remoteKeysModule) return send(res, 200, JSON.stringify({ ok: false }));
    return remoteKeysModule.getBrightness(function (r) { send(res, 200, JSON.stringify(r)); });
  }
  if (pathname === '/api/remotekeys' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!remoteKeysModule) return send(res, 503, JSON.stringify({ ok: false, error: 'remote keys module unavailable' }));
      if (body && body.numberPad !== undefined) {
        // An LG Quick Access shortcut may have changed since the page was opened.
        var applyPad = function (qa) {
          remoteKeysModule.setNumberPad(body.numberPad, body.confirmed, function (r) {
            send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
          }, qa);
        };
        if (body.numberPad === true && quickAccessModule) return quickAccessModule.getQuickAccess(applyPad);
        return applyPad(null);
      }
      if (body && body.brightnessStep !== undefined) {
        return remoteKeysModule.setBrightnessStep(body.brightnessStep, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.soundOutputs !== undefined) {
        return doControl('soundOutputButton', body.soundOutputs, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.brightnessBarStyle !== undefined) {
        return remoteKeysModule.setBrightnessBarStyle(body.brightnessBarStyle, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.volumeStyle !== undefined) {
        return remoteKeysModule.setVolumeStyle(body.volumeStyle, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.overlayStyle !== undefined) {
        return remoteKeysModule.setOverlayStyle(body.overlayStyle, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        }, body.tvVolumeBar);
      }
      if (body && body.tvVolumeBar !== undefined) {
        return remoteKeysModule.setTvVolumeBar(body.tvVolumeBar, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.volumeHdrDim !== undefined) {
        return remoteKeysModule.setVolumeHdrDim(body.volumeHdrDim, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.frameCounter !== undefined) {
        return remoteKeysModule.setFrameCounter(body.frameCounter, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.speakerVolumeBar !== undefined) {
        return remoteKeysModule.setSpeakerVolumeBar(body.speakerVolumeBar, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.reset === true) {
        return remoteKeysModule.resetKeys(function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      if (body && body.remotes !== undefined) {
        return remoteKeysModule.setRemoteSelection(body.remotes && body.remotes.mode, function (r) {
          send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
        });
      }
      remoteKeysModule.setRemoteKey(body && body.key, body && body.action, body && body.id, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      }, !!body && body.hold === true);
    });
  }

  if (pathname === '/api/preload/toggle' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!preloadModule) return send(res, 503, JSON.stringify({ ok: false, error: 'preload module unavailable' }));
      preloadModule.setPreloadOff(body && body.id, !!(body && body.off), function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  if (pathname === '/api/appdns' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    return readJsonBody(req, res, function (body) {
      if (!appDnsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'per-app DNS unavailable' }));
      appDnsModule.setAppDns(body && body.id, body && body.servers, function (r) {
        send(res, r && r.ok ? 200 : 400, JSON.stringify(r));
      });
    });
  }

  // Whole-TV DNS configuration (lib/network.js). Separate from per-app DNS.
  // Kept off READ_ROUTES: network configuration stays closed to read-only tokens.
  if (pathname === '/api/network/dns' && req.method === 'GET') {
    if (!networkModule) return send(res, 503, JSON.stringify({ ok: false, error: msg('srv.dns.unavailable', 'DNS settings are unavailable') }));
    return networkModule.getStatus(function (r) {
      r = r || { ok: false };
      r.writable = !!config.allowControl;
      send(res, r.ok ? 200 : 500, JSON.stringify(r));
    });
  }

  if (pathname === '/api/network/dns/dismiss' && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (!networkModule) return send(res, 503, JSON.stringify({ ok: false, error: msg('srv.dns.unavailable', 'DNS settings are unavailable') }));
    return send(res, 200, JSON.stringify(networkModule.dismissCriticalError()));
  }

  if ((pathname === '/api/network/dns' || pathname === '/api/network/dns/automatic') && req.method === 'POST') {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (!networkModule) return send(res, 503, JSON.stringify({ ok: false, error: msg('srv.dns.unavailable', 'DNS settings are unavailable') }));
    return readJsonBody(req, res, function (body) {
      body = body || {};
      var done = function (r) {
        var code = r && r.ok ? 200 : (r && r.busy ? 409 : 400);
        send(res, code, JSON.stringify(r));
      };
      if (pathname === '/api/network/dns/automatic' || body.mode === 'automatic') {
        return networkModule.restoreAutomaticDns(done);
      }
      if (body.mode === 'custom' || Array.isArray(body.servers) || typeof body.servers === 'string') {
        return networkModule.setCustomDns(body.servers, done);
      }
      send(res, 400, JSON.stringify({ ok: false, error: msg('srv.dns.badMode', 'specify mode automatic or custom with servers') }));
    });
  }

  // While switched off the endpoint does not exist: it falls through to the 404.
  if (pathname === '/api/prometheus/metrics' && prometheusEnabled()) {
    return telemetryModule.collectStats(function (s) {
      var forwarded = syslogModule ? syslogModule.getCounters() : null;
      var clock = ntpModule ? ntpModule.getStatus() : null;
      var watched = historyModule && historyModule.status().running ? historyModule.totals() : null;
      send(res, 200, prometheusModule.render(s, versionStr, forwarded, clock, watched), 'text/plain; version=0.0.4; charset=utf-8');
    });
  }

  // The sound output's levels, for the Music Highway screen saver, which
  // asks several times a second while it shows, and the wireframe and
  // waveform radio screens, which are told of a screen saver
  // over them and not given them then.
  if (pathname === '/api/audio/levels' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorised' }));
    if (!audioLevelsModule) return send(res, 503, JSON.stringify({ ok: false, error: 'audio levels not available' }));
    var wave = u.query.for === 'wave';
    if ((wave || u.query.for === 'radio') && saverUpFn()) return send(res, 200, JSON.stringify({ ok: false, saver: true }));
    return send(res, 200, JSON.stringify(wave ? audioLevelsModule.wave(parseInt(u.query.since, 10)) : audioLevelsModule.read(u.query.for === 'radio')));
  }

  if (pathname === '/api/stats') {
    return telemetryModule.collectStats(function (s) {
      // PicCap's capture and Hue Sync's streaming, where installed, for the
      // Ambient Light tab.
      piccapStatusFn(function (pc) {
        huesyncStatusFn(function (hs) {
          var keyboardUp = keyboardUpFn();
          // Network device scans, Glasshouse's beside LG's Auto device detection: on unless held down.
          var scans = servicesModule && servicesModule.available('iconnectivity') ? !servicesModule.isDisabled('iconnectivity') : undefined;
          // The station playing, for the line under the web dashboard's header.
          var radio = iptvModule && iptvModule.radioPlaying ? iptvModule.radioPlaying() : null;
          if (!pc && !hs && !radio && !clockModule && keyboardUp === null && scans === undefined && !switchOff.supported() && u.query.with !== 'settings') {
            return send(res, 200, JSON.stringify(readOnly ? withoutNetworkIdentity(s) : s));
          }
          // Copied, since s is telemetry's cache.
          var copy = {};
          for (var k in s) copy[k] = s[k];
          if (clockModule) copy.clockHour12 = clockHour12();
          if (radio) copy.radio = radio;
          copy.switchOffPicture = switchOff.state(s.lgLogo);
          if (pc) { pc.writable = config.allowControl === true; copy.piccapCapture = pc; }
          if (hs) { hs.writable = config.allowControl === true; copy.huesyncStreaming = hs; }
          if (scans !== undefined) copy.deviceScans = scans;
          // For the Control tab's keyboard box.
          if (keyboardUp !== null) copy.keyboardUp = keyboardUp;
          if (u.query.with !== 'settings') {
            return send(res, 200, JSON.stringify(readOnly ? withoutNetworkIdentity(copy) : copy));
          }
          // The TV dashboard's System page, which reads one endpoint, also
          // lists the sound, SIMPLINK, timer, accessibility and subtitle settings, and the service menu's.
          lgSettingsModule.collect(['sound', 'hdmi', 'devices', 'timers', 'accessibility', 'subtitles'], function (ls) {
            copy.lgSettings = ls.rows;
            oledModule.serviceMenuState(function (menu) {
              copy.serviceMenu = menu;
              send(res, 200, JSON.stringify(readOnly ? withoutNetworkIdentity(copy) : copy));
            });
          });
        });
      });
    });
  }

  /* Reports what is known, and never checks on its own: the dashboard polls
     this, and a poll that reached GitHub would be a request per viewer. */
  if (pathname === '/api/update') {
    if (u.query.debugger === '1') {
      return devtools.inspect(function (listeners) {
        var summary = updateSummary();
        summary.debuggerListeners = listeners;
        send(res, 200, JSON.stringify(summary));
      });
    }
    return send(res, 200, JSON.stringify(updateSummary()));
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    return send(res, 200, JSON.stringify(getSettingsPayload()));
  }

  // The apps a restored backup listed that this TV still lacks, for the Apps tab.
  if (pathname === '/api/backup/apps' && req.method === 'GET' && backupModule) {
    return backupModule.pendingApps(function (apps) { send(res, 200, JSON.stringify({ ok: true, apps: apps })); });
  }
  if (pathname === '/api/backup/apps/clear' && req.method === 'POST' && backupModule) {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    backupModule.clearPendingApps();
    return send(res, 200, JSON.stringify({ ok: true, apps: [] }));
  }

  // A daily backup kept on the TV, by name, saved by the browser as a file.
  if (pathname === '/api/backup/saved' && req.method === 'GET' && backupModule) {
    var savedBackup = backupModule.readSaved(String(u.query.name || ''));
    if (savedBackup === null) return send(res, 404, JSON.stringify({ ok: false, error: 'no such backup' }));
    return send(res, 200, savedBackup);
  }

  // A backup of the TV's settings, saved by the browser as a file.
  if (pathname === '/api/backup' && req.method === 'GET' && backupModule) {
    return backupModule.create(function (b) { send(res, 200, JSON.stringify(b)); });
  }

  /*
   * Restoring one changes LG's settings, so it is held to what saving the
   * dashboard's settings is: controls on, JSON, and from this origin.
   */
  if (pathname === '/api/backup' && req.method === 'POST' && backupModule) {
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    if (String(req.headers['content-type'] || '').toLowerCase().indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var borigin = req.headers.origin;
    if (borigin && String(borigin).replace(/^https?:\/\//, '') !== String(req.headers.host || '')) {
      return send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
    }
    var bbody = '';
    req.on('data', function (d) {
      bbody += d;
      if (bbody.length > 65536) req.destroy();
    });
    req.on('end', function () {
      var b = null;
      try { b = JSON.parse(bbody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      if (installBusyRefusal(res)) return;
      backupModule.restore(b, function (r) {
        send(res, r.ok ? 200 : 400, JSON.stringify(r));
        if (r.restart) restartSoon(250, 'backup');
      });
    });
    return;
  }

  if (pathname === '/api/settings' && req.method === 'POST') {
    if (!authed(u.query, req)) return send(res, 401, JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (!config.allowControl) {
      return send(res, 403, JSON.stringify({ ok: false, error: msg('srv.controlsOff', 'controls disabled in config') }));
    }
    var sctype = String(req.headers['content-type'] || '').toLowerCase();
    if (sctype.indexOf('application/json') !== 0) {
      return send(res, 415, JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
    var sorigin = req.headers.origin;
    if (sorigin && String(sorigin).replace(/^https?:\/\//, '') !== String(req.headers.host || '')) {
      return send(res, 403, JSON.stringify({ ok: false, error: 'cross-origin request refused' }));
    }
    var sbody = '';
    req.on('data', function (d) {
      sbody += d;
      if (sbody.length > 8192) req.destroy();
    });
    req.on('end', function () {
      var j = null;
      try { j = JSON.parse(sbody); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      var v = validateSettings(j);
      if (v.errors.length) {
        return send(res, 400, JSON.stringify({ ok: false, error: v.errors.join('; ') }));
      }
      if (changesHaConnection(v.value.homeAssistant) && madeOnTv(req)) return refuseHaOnTv(res);
      if (installBusyRefusal(res)) return;
      writeSettings(v.value, function (err) {
        if (err) {
          return send(res, 500, JSON.stringify({ ok: false, error: 'could not write ' + configFilePath + ': ' + err.message }));
        }
        applyHaConfig(v.value.homeAssistant);
        console.log('config: saved to ' + configFilePath + ', restarting to apply');
        send(res, 200, JSON.stringify({ ok: true, restarting: true }));
        restartSoon(250, 'settings');
      });
    });
    return;
  }

  // The chime with notifications, for the Appearance tab; switched by the notificationSound command.
  if (pathname === '/api/notification-sound' && req.method === 'GET' && chimeModule) {
    var chime = chimeModule;
    return chime.available(function (yes) {
      send(res, 200, JSON.stringify({ ok: true, on: chime.enabled(), available: yes, writable: !!config.allowControl }));
    });
  }

  if (pathname === '/api/control' && req.method === 'POST') {
    if (!postGuard(req, res, 'application/json', false)) return;
    var body = '';
    req.on('data', function (d) {
      body += d;
      if (body.length > 4096) req.destroy();   // do not buffer junk
    });
    req.on('end', function () {
      var j = null;
      try { j = JSON.parse(body); } catch (e) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      if (!j || typeof j !== 'object') {
        return send(res, 400, JSON.stringify({ ok: false, error: 'malformed JSON' }));
      }
      // A command from the dashboard is someone using the TV.
      if (idlePowerOffModule) idlePowerOffModule.used();
      doControl(j.action, j.value, function (r) {
        // Here and not in doControl: Glasshouse's own notices stay silent.
        if (j.action === 'toast' && r && r.ok && chimeModule) chimeModule.play(j.value && j.value.sound);
        send(res, 200, JSON.stringify(r));
      });
    });
    return;
  }

  return NOT_HANDLED;
}

module.exports = {
  init: init,
  handleDiagnosticsAndSetupRoute: handleDiagnosticsAndSetupRoute,
  handleRemotesAndSystemRoute: handleRemotesAndSystemRoute
};
