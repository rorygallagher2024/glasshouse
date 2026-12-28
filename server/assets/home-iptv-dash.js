/*
 * home-iptv-dash.js - MPEG-DASH channels in Home's player, with their DRM.
 *
 * Three ways, by the DRM the server found for the channel (lib/iptv-drm):
 *
 *   none        the TV's own DASH player, chosen with mediaOption's
 *               mediaTransportType: an MPD's type alone does not choose it
 *               on every TV, and an address without .mpd never does.
 *   PlayReady   the same player, with a client of LG's DRM service
 *               (luna://com.webos.service.drm) loaded first: its licence
 *               server and custom data are sent to the client, whose id goes
 *               in mediaOption. The TV's DASH player takes no EME MediaKeys.
 *   Widevine,   Shaka Player (assets/vendor, its ES5 DASH-only build, for
 *   ClearKey    webOS 4's Chromium 53) through Media Source and EME, loaded
 *               on the first channel that needs it.
 *
 * As webos-iptv-player does (github.com/lennylxx/webos-iptv-player,
 * docs/mpeg-dash.md), whose order of calls to the DRM service this keeps.
 *
 * Strict ES5: the TV's browser on webOS 3 and 4 parses nothing newer.
 */
(function (root) {
  var SHAKA_SRC = '/assets/vendor/shaka-player.dash.js';
  var DRM_SERVICE = 'luna://com.webos.service.drm/';
  var PLAYREADY_SYSTEM_ID = 'urn:dvb:casystemid:19219';
  var PLAYREADY_MESSAGE = 'application/vnd.ms-playready.initiator+xml';
  // An unload the DRM service never answers holds the next channel no longer than this.
  var UNLOAD_WAIT_MS = 3000;
  var KEYS_MS = 8000;
  // Shaka's error category for DRM, and the codes that no reconnect mends.
  var SHAKA_NETWORK = 1;
  var SHAKA_DRM = 6;
  // Shaka's NetworkingEngine.RequestType by number: manifest, segment, licence, app, timing, certificate, key.
  var REQUEST_LETTERS = 'mslatck';
  var SHAKA_BAD_HTTP_STATUS = 1001;
  var SHAKA_KEY_SYSTEM_UNAVAILABLE = 6001;
  var SHAKA_LICENSE_REQUEST_FAILED = 6007;
  var SHAKA_LICENSE_REJECTED = 6008;
  var SHAKA_NO_LICENSE_SERVER = 6012;
  var LABELS = { playready: 'PlayReady', widevine: 'Widevine', clearkey: 'ClearKey' };

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  // scheme://host:port of an http(s) address, the port always given; '' for anything else.
  function urlOrigin(u) {
    var m = /^(https?):\/\/(?:[^\/?#@]*@)?(\[[^\]]*\]|[^\/?#:]*)(?::(\d*))?(?:[\/?#]|$)/i.exec(String(u || ''));
    if (!m || !m[2]) return '';
    var scheme = m[1].toLowerCase();
    return scheme + '://' + m[2].toLowerCase() + ':' + (m[3] ? parseInt(m[3], 10) : scheme === 'https' ? 443 : 80);
  }
  // The TV itself: localhost, ::1, ::, 127/8 and 0/8, also IPv4-mapped or written in decimal, hex or octal.
  function loopbackHost(host) {
    var h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (!h) return false;
    if (h === 'localhost' || /\.localhost$/.test(h)) return true;
    if (/^0*(?::0*){1,7}:0*1?$/.test(h) || h === '::1' || h === '::') return true;
    if (h.indexOf('::ffff:') === 0) {
      h = h.slice(7);
      var mapped = /^([0-9a-f]{1,4}):[0-9a-f]{1,4}$/.exec(h);
      if (mapped) { var hi = parseInt(mapped[1], 16) >> 8; return hi === 127 || hi === 0; }
    }
    if (!/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){0,3}$/.test(h)) return false;
    var parts = h.split('.'), p = parts[0];
    var n = p.indexOf('0x') === 0 ? parseInt(p, 16) : p.length > 1 && p.charAt(0) === '0' ? parseInt(p, 8) : parseInt(p, 10);
    // One number is the whole address; a dotted one starts with its first byte.
    var top = parts.length === 1 ? Math.floor(n / 16777216) : n;
    return top === 127 || top === 0;
  }
  /*
   * A licence request Home never sends: to the TV itself or to the page's own
   * origin, where it would reach Glasshouse's API as the page. The server
   * drops such licence addresses from playlists (lib/iptv-drm); this catches
   * one from an MPD, or a redirect. Only http(s): Shaka asks data: for keys it was given.
   */
  function refusedLicence(u, pageOrigin) {
    if (!/^https?:/i.test(String(u || ''))) return false;
    var o = urlOrigin(u);
    if (!o) return true;
    if (pageOrigin && o === pageOrigin) return true;
    return loopbackHost(o.slice(o.indexOf('://') + 3, o.lastIndexOf(':')));
  }

  function xmlText(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  var INITIATOR = '<?xml version="1.0" encoding="utf-8"?><PlayReadyInitiator xmlns="http://schemas.microsoft.com/DRM/2007/03/protocols/">';
  // An empty LA_URL leaves the client the address in the content's own PlayReady header.
  function licenseMessage(url) {
    return INITIATOR + '<LicenseServerUriOverride><LA_URL>' + xmlText(url || '') + '</LA_URL></LicenseServerUriOverride></PlayReadyInitiator>';
  }
  function customDataMessage(data) {
    return INITIATOR + '<SetCustomData><CustomData>' + xmlText(data) + '</CustomData></SetCustomData></PlayReadyInitiator>';
  }

  // The <source> type that has the TV's own player read an MPD; clientId: a PlayReady client's.
  function sourceType(clientId) {
    var opt = { mediaTransportType: 'MPEG-DASH' };
    if (clientId) opt.option = { drm: { type: 'playready', clientId: clientId } };
    return 'video/mp4;mediaOption=' + encodeURIComponent(JSON.stringify(opt));
  }

  // Base64url by hand: the page has btoa and atob, but Node before 16, which the tests run on, has neither.
  var B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function hexToBase64Url(hex) {
    var bytes = [], out = '';
    for (var i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    for (var j = 0; j < bytes.length; j += 3) {
      var n = (bytes[j] << 16) | ((bytes[j + 1] || 0) << 8) | (bytes[j + 2] || 0);
      out += B64URL.charAt(n >> 18 & 63) + B64URL.charAt(n >> 12 & 63);
      if (j + 1 < bytes.length) out += B64URL.charAt(n >> 6 & 63);
      if (j + 2 < bytes.length) out += B64URL.charAt(n & 63);
    }
    return out;
  }
  function base64ToHex(s) {
    var t = String(s || '');
    if (/^[0-9a-f]{32}$/i.test(t)) return t.toLowerCase();
    if (!/^[A-Za-z0-9+\/_-]{22}(?:==)?$/.test(t)) return null;
    var digits = t.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'), bits = 0, held = 0, hex = '';
    for (var i = 0; i < digits.length; i++) {
      held = (held << 6) | B64URL.indexOf(digits.charAt(i));
      bits += 6;
      if (bits >= 8) { bits -= 8; hex += ('0' + (held >> bits & 255).toString(16)).slice(-2); }
    }
    return hex.length === 32 ? hex : null;
  }
  /*
   * The keys in a ClearKey licence server's answer, { kid: key } in hex: a
   * W3C JWK set, one with hex IDs and keys, or a plain { kid: key } map, as
   * IPTV servers send all three. Null when it holds none or a bad one.
   */
  function licenseKeys(answer) {
    if (!answer || typeof answer !== 'object') return null;
    var out = {}, n = 0, i, kid, key;
    if (own(answer, 'keys')) {
      if (Object.prototype.toString.call(answer.keys) !== '[object Array]') return null;
      for (i = 0; i < answer.keys.length; i++) {
        var item = answer.keys[i];
        if (!item || (item.kty !== undefined && item.kty !== 'oct')) return null;
        kid = base64ToHex(item.kid);
        key = base64ToHex(item.k);
        if (!kid || !key) return null;
        out[kid] = key;
        n++;
      }
    } else {
      for (var id in answer) {
        if (!own(answer, id)) continue;
        kid = base64ToHex(id);
        key = base64ToHex(answer[id]);
        if (!kid || !key) return null;
        out[kid] = key;
        n++;
      }
    }
    return n ? out : null;
  }

  // Why a Shaka error is the channel's for good (no licence for this TV, or none at all), or '' when a reconnect may mend it.
  function shakaPermanent(e) {
    if (!e || e.category !== SHAKA_DRM) return '';
    if (e.code === SHAKA_KEY_SYSTEM_UNAVAILABLE) return 'no-key-system';
    if (e.code === SHAKA_LICENSE_REJECTED) return 'licence-rejected';
    if (e.code === SHAKA_NO_LICENSE_SERVER) return 'no-licence-server';
    if (e.code === SHAKA_LICENSE_REQUEST_FAILED) {
      var net = e.data && e.data[0];
      var status = net && net.code === SHAKA_BAD_HTTP_STATUS && net.data ? net.data[1] : 0;
      if (status === 401 || status === 403) return 'licence-' + status;
    }
    return '';
  }
  function shakaDetail(e) {
    if (!e || typeof e !== 'object') return 'error';
    var net = e.code === SHAKA_LICENSE_REQUEST_FAILED && e.data ? e.data[0] : e;
    var status = net && net.code === SHAKA_BAD_HTTP_STATUS && net.data && typeof net.data[1] === 'number' ? '-' + net.data[1] : '';
    // Which request failed, from Shaka's RequestType (data[2] on a network error): the address itself stays out of the log.
    var type = net && net.category === SHAKA_NETWORK && net.data ? REQUEST_LETTERS.charAt(net.data[2]) : '';
    return 'shaka-' + (typeof e.code === 'number' ? e.code : 0) + status + (type ? '-' + type : '');
  }

  /*
   * deps (all optional, for the tests): bridge() a new PalmServiceBridge or
   * null, appId(), loadScript(src, cb(ok)), shaka() the loaded namespace,
   * xhr() a new XMLHttpRequest, document.
   */
  function createDashPlayer(deps) {
    deps = deps || {};
    var doc = deps.document || root.document;
    // The page's own origin, where a licence request is never sent.
    var pageOrigin = urlOrigin(deps.origin !== undefined ? deps.origin : root.location && root.location.href);
    // Each open and each release bumps it: a reply for an earlier one is let go.
    var gen = 0;
    var label = '';
    // The Shaka player playing, and how many are still being destroyed.
    var player = null, destroying = 0, idleWaiting = [];
    var shakaLoad = { state: 0, waiting: [] };
    // The PlayReady client: its id, the rights-error subscription, the ids of the messages sent to it, unloads in flight.
    var pr = { clientId: '', rights: null, sent: {}, unloading: 0, unloaded: [] };
    // Bridges waiting for a reply: one nothing refers to can be collected before it answers.
    var calls = [];

    function bridge() {
      if (deps.bridge) return deps.bridge();
      var B = root.PalmServiceBridge;
      if (typeof B !== 'function') return null;
      try { return new B(); } catch (e) { return null; }
    }
    function appId() {
      if (deps.appId) return deps.appId();
      var id = root.PalmSystem && root.PalmSystem.identifier;
      return id ? String(id).split(' ')[0] : '';
    }

    // A call to the DRM service; reply(r) once, or at each reply while subscribed. Returns its cancel.
    function luna(method, params, reply, subscribed) {
      var b = bridge(), done = false;
      var cancel = function () {
        if (!b) return;
        var i = calls.indexOf(b);
        if (i !== -1) calls.splice(i, 1);
        b.onservicecallback = null;
        try { b.cancel(); } catch (e) {}
        b = null;
      };
      if (!b) { reply({ returnValue: false, errorText: 'no-bridge' }); return cancel; }
      calls.push(b);
      b.onservicecallback = function (msg) {
        if (done) return;
        var r;
        try { r = JSON.parse(msg); } catch (e) { r = null; }
        if (!r || typeof r !== 'object') r = { returnValue: false, errorText: 'reply' };
        if (!subscribed) { done = true; cancel(); }
        reply(r);
      };
      try { b.call(DRM_SERVICE + method, JSON.stringify(params)); } catch (e) {
        cancel();
        reply({ returnValue: false, errorText: 'call' });
      }
      return cancel;
    }

    // ------------------------------------------------------------ PlayReady

    function unloadClient() {
      var id = pr.clientId;
      pr.clientId = '';
      pr.sent = {};
      if (pr.rights) pr.rights();
      pr.rights = null;
      if (!id) return;
      unload(id);
    }
    function unload(id) {
      pr.unloading++;
      var settled = false, timer = null;
      var settle = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pr.unloading--;
        if (pr.unloading) return;
        var w = pr.unloaded;
        pr.unloaded = [];
        w.forEach(function (f) { f(); });
      };
      timer = setTimeout(settle, UNLOAD_WAIT_MS);
      luna('unload', { clientId: id }, settle);
    }
    // The service can hand a new load the id an unload still in flight is about to delete: a load waits for them.
    function afterUnloads(cb) {
      if (!pr.unloading) return cb();
      pr.unloaded.push(cb);
    }

    // cb(error, clientId) for a client ready to play, its licence server and custom data sent.
    function preparePlayReady(conf, mine, h, cb) {
      unloadClient();
      afterUnloads(function () {
        if (!mine()) return;
        luna('load', { drmType: 'playready', appId: appId() }, function (r) {
          // Superseded while it loaded: the client goes too.
          if (!mine()) { if (r.clientId) unload(r.clientId); return; }
          if (r.returnValue === false || !r.clientId) return cb('load-' + (r.errorCode || r.errorText || 'failed'));
          var id = pr.clientId = r.clientId;
          pr.sent = {};
          pr.rights = luna('getRightsError', { clientId: id, subscribe: true }, function (e) {
            // Only about this client's content: the service sends the errors of every client.
            if (!mine() || typeof e.errorState !== 'number' || !e.contentId || !own(pr.sent, e.contentId)) return;
            h.failed(true, 'rights-' + e.errorState);
          }, true);
          var msgs = [licenseMessage(refusedLicence(conf.license, pageOrigin) ? '' : conf.license)];
          if (conf.customData) msgs.push(customDataMessage(conf.customData));
          var next = function (i) {
            if (!mine()) return;
            if (i >= msgs.length) return cb(null, id);
            luna('sendDrmMessage', { clientId: id, msgType: PLAYREADY_MESSAGE, msg: msgs[i], drmSystemId: PLAYREADY_SYSTEM_ID }, function (s) {
              if (!mine()) return;
              if (s.returnValue === false || (s.resultCode !== undefined && s.resultCode !== 0)) return cb('message-' + (s.resultCode !== undefined ? s.resultCode : s.errorCode || 'failed'));
              if (s.msgId) pr.sent[s.msgId] = true;
              next(i + 1);
            });
          };
          next(0);
        });
      });
    }

    // ------------------------------------------------------------ Shaka

    function loadScript(src, cb) {
      if (deps.loadScript) return deps.loadScript(src, cb);
      var el = doc.createElement('script');
      el.onload = function () { cb(true); };
      el.onerror = function () { cb(false); };
      el.src = src;
      doc.head.appendChild(el);
    }
    function shakaNow() { return deps.shaka ? deps.shaka() : root.shaka; }
    // cb(shaka) once it is loaded and this TV's browser can play through it, else cb(null).
    function withShaka(cb) {
      if (shakaLoad.state === 2) return cb(shakaNow());
      if (shakaLoad.state < 0) return cb(null);
      shakaLoad.waiting.push(cb);
      if (shakaLoad.state === 1) return;
      shakaLoad.state = 1;
      loadScript(SHAKA_SRC, function (ok) {
        var s = ok ? shakaNow() : null;
        try {
          // Its polyfills before anything else: Chromium 53 has EME's 2015 draft, and no Promise.prototype.finally.
          if (s && s.polyfill) s.polyfill.installAll();
          if (s && s.Player.isBrowserSupported && !s.Player.isBrowserSupported()) s = null;
        } catch (e) { s = null; }
        shakaLoad.state = s ? 2 : -1;
        var w = shakaLoad.waiting;
        shakaLoad.waiting = [];
        w.forEach(function (f) { f(s); });
      });
    }

    function destroyShaka() {
      var p = player;
      player = null;
      if (!p) return;
      destroying++;
      var settled = false;
      var done = function () {
        if (settled) return;
        settled = true;
        destroying--;
        if (destroying) return;
        var w = idleWaiting;
        idleWaiting = [];
        w.forEach(function (f) { f(); });
      };
      try {
        var r = p.destroy();
        if (r && r.then) r.then(done, done);
        else done();
      } catch (e) { done(); }
    }

    /*
     * cb once no Shaka player is being destroyed: its destroy empties the
     * <video> it had, which would end whatever was opened in it meanwhile.
     */
    function whenIdle(cb) {
      if (!destroying) return cb();
      idleWaiting.push(cb);
    }

    function openShaka(v, url, conf, mine, h) {
      var system = conf.drm === 'clearkey' ? 'org.w3.clearkey' : 'com.widevine.alpha';
      withShaka(function (shaka) {
        if (!mine()) return;
        if (!shaka) return h.failed(true, 'no-shaka');
        var p;
        try { p = new shaka.Player(); } catch (e) { return h.failed(true, 'no-shaka'); }
        player = p;
        var drm = { preferredKeySystems: [system], servers: {} };
        if (conf.license) drm.servers[system] = conf.license;
        if (conf.keys) drm.clearKeys = conf.keys;
        var config = { drm: drm, streaming: { bufferingGoal: 30, rebufferingGoal: 2 } };
        var headers = conf.headers || null, licenceOrigin = urlOrigin(conf.license), refused = '';
        var net = p.getNetworkingEngine ? p.getNetworkingEngine() : null;
        var types = shaka.net && shaka.net.NetworkingEngine && shaka.net.NetworkingEngine.RequestType;
        // The licence request fails, and the channel with it, for a reason no reconnect mends.
        var refuse = function (why) {
          if (!refused && mine() && player === p) { refused = why; h.failed(true, why); }
          throw new Error(why);
        };
        if (net && types) {
          net.registerRequestFilter(function (type, request) {
            if (type !== types.LICENSE) return;
            var uris = request.uris || [], i;
            for (i = 0; i < uris.length; i++) if (refusedLicence(uris[i], pageOrigin)) refuse('licence-refused');
            // A licence's headers on licence requests only, and only to the licence server they were set for:
            // never the stream's own requests, nor a licence address the MPD names elsewhere.
            if (!headers || !licenceOrigin || !uris.length) return;
            for (i = 0; i < uris.length; i++) if (urlOrigin(uris[i]) !== licenceOrigin) return;
            for (var k in headers) if (own(headers, k)) request.headers[k] = headers[k];
          });
          // The browser follows a redirect itself, headers and all: the page cannot stop it, only refuse what
          // comes back from another origin, or from the TV itself.
          if (net.registerResponseFilter) {
            net.registerResponseFilter(function (type, response) {
              if (type !== types.LICENSE || !response.uri) return;
              if (refusedLicence(response.uri, pageOrigin)) refuse('licence-refused');
              if (headers && licenceOrigin && urlOrigin(response.originalUri || conf.license) === licenceOrigin && urlOrigin(response.uri) !== licenceOrigin) {
                refuse('licence-redirected');
              }
            });
          }
        }
        var fail = function (e) {
          if (!mine() || player !== p || refused) return;
          var why = shakaPermanent(e);
          h.failed(!!why, why || shakaDetail(e));
        };
        try {
          if (!p.configure(config)) return h.failed(true, 'shaka-config');
        } catch (e) { return h.failed(true, 'shaka-config'); }
        p.addEventListener('error', function (ev) {
          var e = ev && ev.detail;
          if (e && e.severity === shaka.util.Error.Severity.CRITICAL) fail(e);
        });
        h.engine('shaka');
        p.attach(v).then(function () {
          if (!mine() || player !== p) return;
          return p.load(url).then(function () {
            if (!mine() || player !== p) return;
            var info = p.getDrmInfo ? p.getDrmInfo() : null;
            label = info && info.keySystem === 'org.w3.clearkey' ? LABELS.clearkey : info && info.keySystem ? LABELS.widevine : '';
            if (label) h.event('drm-ready', { drm: label });
            h.playNow();
          });
        }).then(null, fail);
      });
    }

    /*
     * A ClearKey licence server for an MPD that names only other systems:
     * Shaka would pick one of those, so the server is asked for the MPD's
     * default KIDs here, as a CDM would ({"kids": [...], "type": "temporary"},
     * with the licence's headers), and Shaka plays with the keys it sends.
     * cb(keys or null); a key is needed for every KID.
     */
    function fetchKeys(conf, mine, cb) {
      if (refusedLicence(conf.license, pageOrigin)) return cb(null);
      var x;
      try { x = deps.xhr ? deps.xhr() : new root.XMLHttpRequest(); } catch (e) { return cb(null); }
      var finished = false;
      var end = function (keys) {
        if (finished) return;
        finished = true;
        if (mine()) cb(keys);
      };
      try {
        x.open('POST', conf.license, true);
        x.timeout = KEYS_MS;
        var headers = conf.headers || {}, typed = false;
        for (var k in headers) {
          if (!own(headers, k)) continue;
          if (k.toLowerCase() === 'content-type') typed = true;
          x.setRequestHeader(k, headers[k]);
        }
        if (!typed) x.setRequestHeader('Content-Type', 'application/json');
        x.onload = function () {
          var keys = null;
          // Redirected to another origin, or to the TV itself: not keys from the server they were asked of.
          if (x.responseURL && (urlOrigin(x.responseURL) !== urlOrigin(conf.license) || refusedLicence(x.responseURL, pageOrigin))) return end(null);
          try { keys = x.status >= 200 && x.status < 300 ? licenseKeys(JSON.parse(x.responseText)) : null; } catch (e) { keys = null; }
          for (var i = 0; keys && i < conf.keyIds.length; i++) if (!own(keys, conf.keyIds[i])) keys = null;
          end(keys);
        };
        x.onerror = x.ontimeout = function () { end(null); };
        x.send(JSON.stringify({ kids: conf.keyIds.map(hexToBase64Url), type: 'temporary' }));
      } catch (e) { end(null); }
    }

    // ------------------------------------------------------------ open

    function openNative(v, url, clientId, h) {
      if (v.getAttribute && v.getAttribute('src') !== null) v.removeAttribute('src');
      var s = doc.createElement('source');
      s.setAttribute('src', url);
      s.setAttribute('type', sourceType(clientId));
      v.appendChild(s);
      v.load();
      h.playNow();
    }

    /*
     * Plays url, a DASH channel's MPD, in v. dash: what the server found of
     * its DRM ({ drm, license, headers, keys, customData, keyIds, clearKey,
     * ignored }). h: engine(name) for the engine that plays it, 'native' or
     * 'shaka'; playNow(); event(name, detail) for the server's log;
     * failed(permanent, detail), permanent where a reconnect would not help.
     */
    function open(v, url, dash, h) {
      release();
      var my = gen;
      var mine = function () { return my === gen; };
      var conf = dash || {};
      var said = false;
      var once = h.failed;
      // One failure for each open: a rights error and a failed message both report.
      h = { engine: h.engine, playNow: h.playNow, event: h.event, failed: function (permanent, detail) {
        if (said || !mine()) return;
        said = true;
        once(permanent, detail);
      } };
      if (conf.ignored && conf.ignored.length) h.event('drm-ignored', { drm: conf.drm, detail: String(conf.ignored.length) });
      whenIdle(function () {
        if (!mine()) return;
        if (!conf.drm) {
          h.engine('native');
          return openNative(v, url, '', h);
        }
        if (conf.drm === 'playready') {
          h.engine('native');
          return preparePlayReady(conf, mine, h, function (err, id) {
            if (!mine()) return;
            if (err) return h.failed(true, err);
            label = LABELS.playready;
            h.event('drm-ready', { drm: label });
            openNative(v, url, id, h);
          });
        }
        if (conf.drm === 'widevine') return openShaka(v, url, conf, mine, h);
        if (conf.drm === 'clearkey') {
          if (conf.license && !conf.keys && !conf.clearKey && conf.keyIds && conf.keyIds.length) {
            return fetchKeys(conf, mine, function (keys) {
              h.event('drm-keys', { drm: LABELS.clearkey, detail: keys ? 'ok' : 'failed' });
              var use = conf;
              if (keys) use = { drm: 'clearkey', keys: keys };
              openShaka(v, url, use, mine, h);
            });
          }
          return openShaka(v, url, conf, mine, h);
        }
        h.failed(true, 'unsupported');
      });
    }

    // Lets the stream's player and DRM client go; the <video> itself is the caller's to empty.
    function release() {
      gen++;
      label = '';
      destroyShaka();
      unloadClient();
    }

    /*
     * A live stream's window in Shaka, { start, end } in the <video>'s seconds, or
     * null. Its seekable is only what Media Source holds on the TV's Chromium (53
     * on webOS 4, before setLiveSeekableRange), half a minute of a DVR window.
     */
    function seekRange() {
      var p = player;
      try {
        if (!p || destroying || (p.isLive && !p.isLive())) return null;
        var r = p.seekRange && p.seekRange();
        return r && isFinite(r.start) && isFinite(r.end) && r.end > r.start ? { start: r.start, end: r.end } : null;
      } catch (e) { return null; }
    }

    return {
      open: open,
      release: release,
      whenIdle: whenIdle,
      seekRange: seekRange,
      // The DRM playing, as its maker names it, or ''.
      label: function () { return label; }
    };
  }

  var api = {
    create: createDashPlayer,
    sourceType: sourceType,
    licenseKeys: licenseKeys,
    licenseMessage: licenseMessage,
    urlOrigin: urlOrigin,
    refusedLicence: refusedLicence
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  /** @type {any} */ (root).TVWebHomeIptvDash = api;
})(this);
