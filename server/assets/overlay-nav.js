/*
 * assets/overlay-nav.js - shared routing and launch helper for Glasshouse's
 * unified overlay app (com.tvweb.overlay).
 * Strict ES5: runs in the TV's own browser.
 */
(function () {
  function queryParam(name) {
    var s = location.search || '';
    var m = new RegExp('[?&]' + name + '=([^&]*)').exec(s);
    if (!m) return '';
    try { return decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { return ''; }
  }

  function readParams() {
    var fromUrl = queryParam('params');
    if (fromUrl) {
      try {
        var parsed = JSON.parse(fromUrl);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (e) {}
    }
    try {
      var ps = /** @type {any} */ (window).PalmSystem;
      return JSON.parse((ps && ps.launchParams) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function modeFor(params, defaultMode) {
    var p = params && typeof params === 'object' ? params : {};
    var g = p.glasshouse;
    if (g === 'homebar' || g === 'habar' || g === 'settingsbar' || g === 'inputbar') return g;
    if (g === 'osd' || g === 'voice' || typeof p.level === 'number') return 'inputbar';
    if (g === 'bar') return defaultMode || 'homebar';
    return defaultMode || queryParam('default') || 'habar';
  }

  function route(params, selfMode, defaultMode) {
    var target = modeFor(params, defaultMode || selfMode);
    if (!target || target === selfMode) return false;
    var url = '/assets/' + target + '.html?t=' + Date.now();
    if (params && typeof params === 'object') {
      try { url += '&params=' + encodeURIComponent(JSON.stringify(params)); } catch (e) {}
    }
    var def = queryParam('default');
    if (def) url += '&default=' + encodeURIComponent(def);
    location.replace(url);
    return true;
  }

  function launch(payload, cb) {
    cb = cb || function () {};
    var x = new XMLHttpRequest();
    x.open('POST', '/api/overlay/launch', true);
    x.timeout = 4000;
    x.setRequestHeader('Content-Type', 'application/json');
    x.onload = function () {
      var r = null;
      try { r = JSON.parse(x.responseText); } catch (e) {}
      cb(r);
    };
    x.onerror = x.ontimeout = function () { cb(null); };
    x.send(JSON.stringify(payload || {}));
  }

  /** @type {any} */ (window).GlasshouseOverlay = {
    queryParam: queryParam,
    readParams: readParams,
    modeFor: modeFor,
    route: route,
    launch: launch
  };
})();
