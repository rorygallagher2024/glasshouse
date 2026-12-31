/*
 * home-kit.js - what Glasshouse adds to a custom launcher's start page
 *
 * The heartbeat: every 5 s the page tells the server it is up. A launcher
 * that stops sending it, or never loads, gives LG's Home its place back, as
 * Glasshouse Home's own view does. The reply also says when another launcher
 * has been chosen or uploaded, and the page reloads into it. onBeat hands a
 * launcher the reply's readings, so it never needs a heartbeat of its own.
 *
 * window.Glasshouse, for the launcher's own script. Its calls are the ones
 * docs/development/WRITING-LAUNCHERS.md describes, and stay as they are
 * across releases; the server's own routes behind them may not.
 *
 * Strict ES5: the TV's browser on webOS 3 and 4 is too old for more.
 */
(function () {
  var BEAT_MS = 5000;
  // Where Home is an app of its own (webOS 2 to 6): two minutes behind another
  // app, the page closes itself to give its memory back, as Glasshouse Home's
  // view does, and the server loads a fresh one ahead, which stays until it has
  // been shown. webOS 4.4 stops a covered page's timers, so there it stays.
  var CLOSE_BEHIND_MS = 120000;
  var unseen = loadedAhead();
  var launcher = null;
  var build = null;
  var covered = false;
  var coveredSince = 0;
  var coveredFns = [];
  var lists = null;
  var changedFns = [];
  var beatFns = [];
  // undefined until the launcher calls setIptv: only then does the heartbeat say.
  var iptvShowing;
  var beatTimer = null, beating = false, beatAgain = false;
  var settingsSeen = null, storeFns = [];

  // Launched by the server to have Home ready, rather than to show it (lib/home.js ensureHomePreload).
  function loadedAhead() {
    var tv = /** @type {any} */ (window), sys = tv.PalmSystem || tv.webOSSystem;
    try { return JSON.parse((sys && sys.launchParams) || '{}').preload === true; } catch (e) { return false; }
  }
  document.addEventListener('webOSRelaunch', function (/** @type {any} */ e) {
    if (!(e && e.detail && e.detail.preload)) unseen = false;
  });

  function request(method, url, body, cb) {
    var x = new XMLHttpRequest();
    x.open(method, url, true);
    x.timeout = 10000;
    if (body) x.setRequestHeader('Content-Type', 'application/json');
    x.onload = function () {
      var r = null;
      try { r = JSON.parse(x.responseText); } catch (e) {}
      if (x.status >= 200 && x.status < 300 && r && r.ok !== false) return cb(null, r);
      cb(new Error((r && r.error) || 'HTTP ' + x.status), r);
    };
    x.onerror = x.ontimeout = function () { cb(new Error('Glasshouse is not answering')); };
    x.send(body ? JSON.stringify(body) : null);
  }

  function done(cb) { return typeof cb === 'function' ? cb : function () {}; }

  // Read once, then kept in step by storage.set.
  var store = null;
  function loadStore(cb) {
    if (store) return cb(null, store);
    request('GET', '/api/home/store', null, function (err, r) {
      if (err) return cb(err);
      store = (r && r.values) || {};
      cb(null, store);
    });
  }

  // The B8 can withhold browser wheel events until the pointer appears.
  // Only launchers that opt in need the TV's local wheel stream.
  var wheelHandler = null, wheelStream = null, wheelDirection = 'horizontal';
  function wheelStep(step) {
    if (wheelHandler && !covered && !document.hidden && step) wheelHandler(step > 0 ? 1 : -1, wheelDirection);
  }
  function syncWheel() {
    var need = wheelHandler && !covered && !document.hidden && ('PalmSystem' in window) && window.EventSource;
    if (!need && wheelStream) { wheelStream.close(); wheelStream = null; }
    if (!need || wheelStream) return;
    var stream = wheelStream = new EventSource('/api/home/wheel');
    stream.onmessage = function (e) {
      if (stream === wheelStream) wheelStep(Number(e.data));
    };
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) unseen = false;
    syncWheel();
  });
  document.addEventListener('onwheel' in document ? 'wheel' : 'mousewheel', function (/** @type {any} */ e) {
    if (!wheelHandler || covered || document.hidden) return;
    e.preventDefault();
    if (!wheelStream || wheelStream.readyState !== 1) wheelStep(e.deltaY !== undefined ? e.deltaY : -e.wheelDelta);
  });

  function setCovered(now) {
    if (now === covered) return;
    covered = now;
    syncWheel();
    for (var i = 0; i < coveredFns.length; i++) {
      try { coveredFns[i](covered); } catch (e) {}
    }
  }

  function weatherView(w) {
    function number(n) { return typeof n === 'number' ? n : null; }
    return { condition: w.condition || '', temp: w.temp, city: w.city || '', unit: w.unit || null,
      high: number(w.high), low: number(w.low), rain: number(w.rain) };
  }

  // The readings a launcher may rely on, in the shape WRITING-LAUNCHERS.md gives.
  function beatView(r) {
    var w = r.weather;
    var lines = [];
    for (var i = 0; i < (r.info || []).length; i++) {
      var l = r.info[i] || {};
      lines.push({ icon: l.icon || '', label: l.label || '',
        value: l.value !== undefined ? String(l.value) : l.v !== undefined ? String(l.v) : '',
        unit: l.unit || '', before: l.before || '' });
    }
    var board = null;
    if (r.board) {
      board = { title: r.board.title || '', lines: [] };
      for (var j = 0; j < (r.board.lines || []).length; j++) {
        var b = r.board.lines[j] || {};
        board.lines.push({ icon: b.icon || '', label: b.label || '', value: b.value || '' });
      }
    }
    var rb = r.remoteBattery;
    return {
      covered: !!r.covered,
      saver: !!r.saver,
      screenOff: !!r.screenOff,
      weather: w ? weatherView(w) : null,
      info: lines,
      board: board,
      news: (r.news || []).slice(0),
      remoteBattery: rb ? { level: typeof rb.level === 'number' ? rb.level : null, step: rb.step || null, low: !!rb.low } : null
    };
  }

  function beat() {
    clearTimeout(beatTimer);
    beatTimer = null;
    if (beating) { beatAgain = true; return; }
    beating = true;
    var body = { focused: document.hasFocus(), visible: document.visibilityState || '' };
    if (typeof iptvShowing === 'boolean') body.iptv = iptvShowing;
    request('POST', '/api/home/beat', body, function (err, r) {
      beating = false;
      if (beatAgain) { beatAgain = false; beat(); }
      else beatTimer = setTimeout(beat, BEAT_MS);
      if (err || !r) return;
      if (launcher === null) launcher = r.launcher || '';
      else if ((r.launcher || '') !== launcher) {
        return location.replace(r.launcher ? '/home/launcher/' : '/assets/home.html');
      }
      // A new release of Glasshouse: loaded again, so this script is the release's own.
      if (build === null) build = r.build || '';
      else if (r.build && r.build !== build) return location.reload();
      if (r.standalone && r.enabled === false) return window.close();
      wheelDirection = r.wheelDirection || 'horizontal';
      setCovered(!!r.covered);
      // Apps installed or removed, a device named over HDMI-CEC, channels retuned.
      if (lists !== null && r.layoutVersion !== lists) {
        for (var i = 0; i < changedFns.length; i++) {
          try { changedFns[i](); } catch (e) {}
        }
      }
      lists = r.layoutVersion;
      // The owner changed the launcher's settings on the dashboard: read the store again.
      if (settingsSeen !== null && (r.launcherSettings || '') !== settingsSeen) {
        store = null;
        loadStore(function (err) {
          if (err) return;
          for (var sf = 0; sf < storeFns.length; sf++) {
            try { storeFns[sf](); } catch (e) {}
          }
        });
      }
      settingsSeen = r.launcherSettings || '';
      coveredSince = r.covered && !r.saver && !unseen ? (coveredSince || new Date().getTime()) : 0;
      if (r.standalone && coveredSince && new Date().getTime() - coveredSince > CLOSE_BEHIND_MS) return window.close();
      if (beatFns.length) {
        var view = beatView(r);
        for (var k = 0; k < beatFns.length; k++) {
          try { beatFns[k](view); } catch (e) {}
        }
      }
    });
  }

  var KINDS = { app: 'app', input: 'dev', channel: 'ch' };
  var LAYOUT_KINDS = { app: 'app', input: 'dev' };

  // The IPTV lineup as iptv.channels() gives it: missing channels left out,
  // and no lineup at all (Glasshouse without IPTV) an empty one.
  function iptvLineup(cb) {
    request('GET', '/api/iptv/lineup', null, function (err, r) {
      if (err) return r && r.error === 'not found' ? cb(null, { channels: [], favourites: [] }) : cb(err, null);
      var list = [];
      for (var i = 0; i < (r.channels || []).length; i++) {
        var c = r.channels[i];
        if (!c || c.missing) continue;
        list.push({ id: c.id, number: c.number || '', title: c.name || '', group: c.group || '', logo: c.logo || null,
          favourite: c.fav === true, radio: c.radio === true, locked: c.locked === true,
          playable: !c.unplayable && !c.pending });
      }
      cb(null, { channels: list, favourites: r.favourites || [] });
    });
  }

  /** @type {any} */ (window).Glasshouse = {
    version: 8,

    onWheel: function (fn) {
      wheelHandler = typeof fn === 'function' ? fn : null;
      syncWheel();
    },

    /*
     * cb(err, { wheelDirection, clockHour12, apps: [{ id, title, icon, hidden, folder }],
     *           inputs: [{ id, title, port, tuner, unused, hidden }] }), in the
     * order arranged on the Home tab. hidden: hidden there, or an input with
     * nothing plugged in where the Home tab leaves those out. folder: put in
     * More apps there, for a launcher that has a place for them.
     */
    catalogue: function (cb) {
      cb = done(cb);
      request('GET', '/api/home/catalogue', null, function (err, c) {
        if (err) return cb(err);
        var layout = c.layout || {};
        var hidden = layout.hidden || {}, hiddenRows = layout.hiddenRows || [];
        var hiddenApps = hidden.app || [], hiddenInputs = hidden.dev || [], folder = layout.folder || [];
        var appsOff = hiddenRows.indexOf('app') !== -1, inputsOff = hiddenRows.indexOf('dev') !== -1;
        var order = c.order || {};
        function inOrder(list, ids) {
          if (!ids || !ids.length) return list.slice();
          var byId = {}, out = [], i;
          for (i = 0; i < list.length; i++) byId[list[i].id] = list[i];
          for (i = 0; i < ids.length; i++) if (byId[ids[i]]) { out.push(byId[ids[i]]); delete byId[ids[i]]; }
          for (i = 0; i < list.length; i++) if (byId[list[i].id]) out.push(list[i]);
          return out;
        }
        var apps = [], inputs = [], i;
        var appList = inOrder(c.apps || [], order.app);
        for (i = 0; i < appList.length; i++) {
          var a = appList[i];
          apps.push({ id: a.id, title: a.title, icon: a.icon || null,
            hidden: appsOff || hiddenApps.indexOf(a.id) !== -1, folder: folder.indexOf(a.id) !== -1 });
        }
        var devList = inOrder(c.devices || [], order.dev);
        // The names the server gives in English, in the TV's language.
        var words = c.text || {};
        for (i = 0; i < devList.length; i++) {
          var d = devList[i];
          var unused = d.unused === true;
          var title = !d.defaultName && (d.kind === 'allinputs' && words.allInputs || d.kind === 'screenshare' && words.screenShare) || d.name;
          inputs.push({ id: d.id, title: title, port: d.port || 0, tuner: d.tuner === true, unused: unused,
            hidden: inputsOff || hiddenInputs.indexOf(d.id) !== -1 || (unused && layout.hideUnused === true) });
        }
        wheelDirection = layout.wheelDirection || 'horizontal';
        cb(null, { apps: apps, inputs: inputs, wheelDirection: wheelDirection, clockHour12: c.clockHour12 === true });
      });
    },

    // cb(err, [{ id, number, title, radio }]), or an empty list where the TV has no tuner.
    channels: function (cb) {
      cb = done(cb);
      request('GET', '/api/home/channels', null, function (err, r) {
        if (err) return cb(err);
        var out = [];
        for (var i = 0; i < (r.channels || []).length; i++) {
          var ch = r.channels[i];
          out.push({ id: ch.id, number: ch.number, title: ch.name, radio: ch.radio === true });
        }
        cb(null, out);
      });
    },

    /*
     * Hide or show one app or input in Glasshouse Home's shared layout, so the
     * launcher and the dashboard's Home tab stay in step. kind: 'app' or 'input'.
     */
    setHidden: function (kind, id, hidden, cb) {
      cb = done(cb);
      if (!LAYOUT_KINDS[kind]) return cb(new Error('kind must be app or input'));
      var key = id == null ? '' : String(id);
      if (!key) return cb(new Error('id is required'));
      request('POST', '/api/home/hidden', { kind: LAYOUT_KINDS[kind], id: key, hidden: !!hidden }, function (err) { cb(err || null); });
    },

    /*
     * Arrange apps or inputs in Glasshouse Home's shared layout and switch that
     * row to custom order ("Your order" on the dashboard). kind: 'app' or 'input'.
     */
    setOrder: function (kind, ids, cb) {
      cb = done(cb);
      if (!LAYOUT_KINDS[kind]) return cb(new Error('kind must be app or input'));
      if (!Array.isArray(ids)) return cb(new Error('ids must be an array'));
      var row = LAYOUT_KINDS[kind], list = [], i;
      for (i = 0; i < ids.length; i++) {
        if (typeof ids[i] === 'string' && ids[i]) list.push(ids[i]);
      }
      var order = {}, sort = {};
      order[row] = list;
      sort[row] = 'custom';
      request('POST', '/api/home/layout', { order: order, sort: sort }, function (err) { cb(err || null); });
    },

    /*
     * kind: 'app', 'input' or 'channel', with an id from catalogue() or
     * channels(), or 'iptv' with one from iptv.channels(). An IPTV channel
     * plays in the Glasshouse IPTV app, which asks for the PIN where one is locked.
     */
    open: function (kind, id, cb) {
      cb = done(cb);
      if (kind === 'iptv') {
        return request('POST', '/api/iptv/play', { id: String(id) }, function (err) { cb(err || null); });
      }
      if (!KINDS[kind]) return cb(new Error('kind must be app, input, channel or iptv'));
      request('POST', '/api/home/open', { kind: KINDS[kind], id: String(id) }, function (err) { cb(err || null); });
    },

    /*
     * IPTV, as set up on the dashboard's IPTV tab. channels(cb) answers the
     * lineup in its numbered order, favourites(cb) the starred channels in the
     * order of Home's IPTV row, each as { id, number, title, group, logo,
     * favourite, radio, locked, playable }, and an empty list without IPTV.
     * guide(cb) opens the IPTV guide.
     */
    iptv: {
      channels: function (cb) {
        cb = done(cb);
        iptvLineup(function (err, lu) { cb(err, lu ? lu.channels : []); });
      },
      favourites: function (cb) {
        cb = done(cb);
        iptvLineup(function (err, lu) {
          if (err) return cb(err, []);
          var byId = {}, out = [];
          for (var i = 0; i < lu.channels.length; i++) byId[lu.channels[i].id] = lu.channels[i];
          for (var j = 0; j < lu.favourites.length; j++) if (byId[lu.favourites[j]]) out.push(byId[lu.favourites[j]]);
          cb(null, out);
        });
      },
      guide: function (cb) {
        cb = done(cb);
        request('POST', '/api/iptv/open', {}, function (err) { cb(err || null); });
      }
    },

    // LG's Home, until something else is opened or Home is pressed again.
    lgHome: function (cb) {
      cb = done(cb);
      request('POST', '/api/home/open', { kind: 'lg' }, function (err) { cb(err || null); });
    },

    iconUrl: function (appId) { return '/api/home/icon?id=' + encodeURIComponent(appId); },

    // fn(true) while another app, an input or the screen saver is over Home; fn(false) when Home is back.
    onCovered: function (fn) { if (typeof fn === 'function') coveredFns.push(fn); },

    isCovered: function () { return covered; },

    // fn() when what catalogue() or channels() answer may have changed, to ask again.
    onChanged: function (fn) { if (typeof fn === 'function') changedFns.push(fn); },

    /*
     * fn(view) after each heartbeat, every 5 s: { covered, saver, screenOff,
     * weather, info, board, news, remoteBattery }, as WRITING-LAUNCHERS.md gives them.
     */
    onBeat: function (fn) { if (typeof fn === 'function') beatFns.push(fn); },

    /*
     * Whether the launcher's own IPTV guide or player is showing, so Home
     * Assistant's media player shows IPTV as the source. Said with every
     * heartbeat from then on, and at once when it changes.
     */
    setIptv: function (showing) {
      var now = !!showing;
      if (now === iptvShowing) return;
      iptvShowing = now;
      beat();
    },

    // fn() when Home is pressed with the launcher on screen, or it is opened again from an app.
    onHome: function (fn) { if (typeof fn === 'function') document.addEventListener('webOSRelaunch', function () { fn(); }); },

    /*
     * Cached weather from Glasshouse Home's weather setting:
     * cb(err, { condition, temp, city, unit, high, low, rain }) or cb(null, null) where weather is not set up or not yet loaded.
     */
    weather: function (cb) {
      cb = done(cb);
      request('GET', '/api/home/weather', null, function (err, r) {
        if (err) {
          // /api/home/weather answers { ok: false } with HTTP 200 when unconfigured.
          if (r && r.ok === false && !r.error) return cb(null, null);
          return cb(err, null);
        }
        if (!r || !r.ok) return cb(null, null);
        cb(null, weatherView(r));
      });
    },

    /*
     * Home Assistant entities configured in Glasshouse (scoped strictly to the
     * entities the owner added to the Home Assistant bar).
     */
    ha: {
      // cb(err, [{ id, name, domain, state, active, valueText, subText, adjustable, readOnly, ... }])
      entities: function (cb) {
        cb = done(cb);
        request('GET', '/api/ha/bar/state', null, function (err, r) {
          if (err) {
            if (r && r.configured === false) return cb(null, []);
            return cb(err, []);
          }
          if (!r || !r.configured || !r.tiles) return cb(null, []);
          var out = [];
          for (var i = 0; i < r.tiles.length; i++) {
            var t = r.tiles[i];
            if (!t || !t.id) continue;
            out.push({
              id: t.id,
              name: t.label || t.id,
              domain: t.domain || '',
              state: t.state || '',
              active: !!t.active,
              valueText: t.valueText || '',
              subText: t.subText || '',
              adjustable: !!t.adjustable,
              readOnly: !!t.readOnly,
              pct: typeof t.pct === 'number' ? t.pct : null,
              currentTemp: typeof t.currentTemp === 'number' ? t.currentTemp : null,
              targetTemp: typeof t.targetTemp === 'number' ? t.targetTemp : null,
              tempUnit: t.tempUnit || '',
              minTemp: typeof t.minTemp === 'number' ? t.minTemp : null,
              maxTemp: typeof t.maxTemp === 'number' ? t.maxTemp : null,
              step: typeof t.step === 'number' ? t.step : null,
              hasTemp: !!t.hasTemp,
              hasColor: !!t.hasColor,
              colorMode: typeof t.colorMode === 'string' ? t.colorMode : '',
              rgb: Array.isArray(t.rgb) && t.rgb.length === 3 ? t.rgb : null,
              hs: Array.isArray(t.hs) && t.hs.length === 2 ? t.hs : null,
              kelvin: typeof t.kelvin === 'number' ? t.kelvin : null,
              minKelvin: typeof t.minKelvin === 'number' ? t.minKelvin : null,
              maxKelvin: typeof t.maxKelvin === 'number' ? t.maxKelvin : null,
              deviceClass: t.deviceClass || '',
              media: t.media && typeof t.media === 'object' ? t.media : null,
              error: t.error || ''
            });
          }
          cb(null, out);
        });
      },

      // act(id, [action], [value], cb): action defaults to 'toggle'.
      act: function (id, action, value, cb) {
        if (typeof action === 'function') { cb = action; action = 'toggle'; value = undefined; }
        else if (typeof value === 'function') { cb = value; value = undefined; }
        cb = done(cb);
        var payload = { id: String(id || ''), action: String(action || 'toggle') };
        if (value !== undefined) payload.value = value;
        request('POST', '/api/ha/bar/act', payload, function (err, r) {
          cb(err || null, r || null);
        });
      },

      // Opens Glasshouse's native Home Assistant control bar overlay on the TV.
      openBar: function (cb) {
        cb = done(cb);
        request('POST', '/api/ha/bar/open', {}, function (err) { cb(err || null); });
      }
    },

    /*
     * Values kept by Glasshouse for this launcher, which survive a power-on
     * where the page's own localStorage and IndexedDB may not (#1427). Up to
     * 256 KB of JSON in all. get(key, cb) answers cb(err, value), undefined
     * where nothing is kept; set(key, value, cb) keeps a JSON value, null
     * removing it; all(cb) answers cb(err, { key: value }). Settings the
     * launcher declares in launcher.json are kept here too, under their keys.
     */
    storage: {
      get: function (key, cb) {
        cb = done(cb);
        loadStore(function (err, values) { cb(err || null, values ? values[key] : undefined); });
      },
      set: function (key, value, cb) {
        cb = done(cb);
        request('POST', '/api/home/store', { key: String(key), value: value === undefined ? null : value }, function (err) {
          if (!err && store) {
            if (value === null || value === undefined) delete store[key];
            else store[key] = JSON.parse(JSON.stringify(value));
          }
          cb(err || null);
        });
      },
      all: function (cb) {
        cb = done(cb);
        loadStore(function (err, values) { cb(err || null, values ? JSON.parse(JSON.stringify(values)) : {}); });
      },
      // fn() once the values are read again after the owner changes the launcher's settings on the dashboard.
      onChange: function (fn) { if (typeof fn === 'function') storeFns.push(fn); }
    }
  };

  beat();
})();
