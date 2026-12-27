/*
 * lib/homeinput.js - Glasshouse Home as one of the TV's inputs, so the TV
 * starts on it
 *
 * LG's input manager (com.webos.service.eim) takes an app as an input of its
 * own: addDevice registers it as MVPD_IP-<app id>, and the app needs
 * supportGIP in its manifest for that. An input can be the TV's last input,
 * which the TV opens itself at every start: at a cold start, sam's
 * last_input_handler, or LG's boot cover, launches it before anything of
 * Glasshouse's runs. On an OLED42C24LA (webOS 9.2.2) the input's app opened
 * 18.6 s into a cold start and LG's Home was never on screen; on an
 * OLED65B8SLC (webOS 4.4.3) it was open by 32 s. Waking from Quick Start+
 * opened it too.
 *
 * The input's app (assets/home-input-app, com.tvweb.homeinput) shows the
 * Glasshouse mark until the server answers, then asks it to open Glasshouse
 * Home (home.js, openFromInput). It is an app of its own, not com.tvweb.home:
 * on webOS 7 and later home.js removes com.tvweb.home as left over from older
 * releases, and with it the input.
 *
 * Its app's title is blank ("title": " "). At a cold start LG's boot cover
 * shows the title of the app it opens, in large type over "Loading...", for
 * the 5 s or so the app takes to start: on an OLED65B8SLC (webOS 4.4.3), from
 * 18.9 s to 24.1 s. With the title blank only "Loading..." shows. The app is
 * hidden, and the input is named with setDeviceInfo, so the title is shown
 * nowhere else. noSplashOnLaunch keeps LG's launch window (com.webos.app.splash),
 * which also draws the title, off the screen at a wake.
 *
 * The TV's last input is whatever was used last, an HDMI input say, so it is
 * made the Home input again each time the screen goes off (keepLast), with
 * eim's setLastInput, which sets it without switching to it. Taken away, the
 * last input is put back to the last physical one eim kept beside it.
 *
 * It opens Glasshouse IPTV instead with Start on Glasshouse IPTV on
 * (lib/iptvstart), whether Glasshouse Home is on or off.
 *
 * Taken away whenever Glasshouse Home is switched off otherwise: on a B8 the view closes
 * itself while switched off, and the TV opened the input again 2.5 s later,
 * over and over. The watchdog takes it away too (tvwebctl, release_home), so a
 * server that does not come back leaves the TV starting on its last input as
 * before. That is in shell, with no node needed; the marker file says there is
 * one to take away. Where not even the watchdog runs, the input's app opens the
 * TV's Home after two minutes without an answer.
 *
 * Hide LG's Home (home.js) has the TV start on it too.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');

var APP = 'com.tvweb.homeinput';
var TYPE = 'MVPD_IP';
var DEVICE = TYPE + '-' + APP;
var EIM = 'com.webos.service.eim/';

var lunaFn = null;
var appFn = null;          // tvApp(action, cb) for assets/home-input-app
var labelFn = function () { return 'Glasshouse Home'; };
var keepFn = function () { return true; };
var removeAppFn = function () { return false; };
var markerFile = null;
var busy = false;
var queued = null;

function luna(uri, params, cb) {
  if (!lunaFn) return cb(null);
  lunaFn(uri, params, function (r) { cb(r || null); });
}

/*
 * The last physical input, as eim last reported one: after a cold start on
 * the Home input eim reports none ("" on an OLED65B8SLC, webOS 4.4.3) until
 * an HDMI input or the tuner is used, so taking the input away would have
 * nothing to put back. Kept here and on the marker's second line, as
 * "<id> <app id>", where tvwebctl reads it too. The B8 itself fell back to its
 * last HDMI input when the input was taken away; other versions may not.
 */
var physical = null;
function notePhysical(last) {
  if (!last || typeof last.physicalLastSourceId !== 'string' || typeof last.physicalLastSourceAppId !== 'string') return;
  var id = last.physicalLastSourceId, app = last.physicalLastSourceAppId;
  if (!/^[A-Za-z0-9_.-]+$/.test(id) || !/^[A-Za-z0-9_.-]+$/.test(app)) return;
  if (physical && physical.id === id && physical.app === app) return;
  physical = { id: id, app: app };
  if (added()) writeMarker(true);
}
function readPhysical() {
  try {
    var line = fs.readFileSync(markerFile, 'utf8').split('\n')[1] || '';
    var m = /^([A-Za-z0-9_.-]+) ([A-Za-z0-9_.-]+)$/.exec(line.trim());
    return m ? { id: m[1], app: m[2] } : null;
  } catch (e) { return null; }
}

function writeMarker(on) {
  if (!markerFile) return;
  try {
    if (on) fs.writeFileSync(markerFile, DEVICE + '\n' + (physical ? physical.id + ' ' + physical.app + '\n' : ''));
    else if (fs.existsSync(markerFile)) fs.unlinkSync(markerFile);
  } catch (e) { console.error('homeinput: could not ' + (on ? 'write ' : 'remove ') + markerFile + ': ' + e.message); }
}

// Whether eim lists the input. cb(true, false, or null where it did not answer).
// cb(listed, its name): listed is null where eim did not answer.
function registered(cb) {
  luna(EIM + 'getAllInputStatus', {}, function (r) {
    if (!r || Object.prototype.toString.call(r.devices) !== '[object Array]') return cb(null);
    var found = r.devices.filter(function (d) { return d && d.id === DEVICE; })[0];
    cb(!!found, found ? found.label : null);
  });
}

function label() {
  var l = '';
  try { l = String(labelFn() || ''); } catch (e) { /* the default below */ }
  return l.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || 'Glasshouse Home';
}

/*
 * eim lists the input under its app's title, whatever label addDevice is
 * given; setDeviceInfo, which LG's own Edit inputs uses, names it. Named
 * after the launcher it opens, and renamed when that changes.
 */
function rename(cb, tries) {
  var name = label();
  tries = tries === undefined ? LIST_TRIES : tries;
  luna(EIM + 'setDeviceInfo', { id: DEVICE, label: name }, function (r) {
    if (r && r.returnValue) console.log('homeinput: the input is named ' + name);
    // Refused for a moment after the input is added (EIM.102, a C1 on webOS 6.5.3).
    else if (tries > 1) return setTimeout(function () { rename(cb, tries - 1); }, listWaitMs);
    else console.error('homeinput: the TV would not name the input ' + name);
    cb();
  });
}

function register(cb) {
  var name = label();
  luna(EIM + 'addDevice', {
    appId: APP,
    // eim crashes without pigImage, and before webOS 3 without mvpdIcon.
    pigImage: '',
    mvpdIcon: '',
    type: TYPE,
    showPopup: false,
    label: name,
    description: name
  }, function (r) { cb(!!(r && r.returnValue)); });
}

// The Home input as the TV's last input, without switching to it.
function keepLast(cb) {
  cb = cb || function () {};
  luna(EIM + 'getLastInput', {}, function (last) {
    notePhysical(last);
    if (last && last.lastSourceAppId === APP) return cb(true);
    luna(EIM + 'setLastInput', { type: TYPE, appId: APP }, function (r) { cb(!!(r && r.returnValue)); });
  });
}

// cb(true) where the TV's last input is the Home input, so that closing Home
// opens it again. false where it was never added or eim does not answer.
function isLast(cb) {
  if (!added()) return cb(false);
  luna(EIM + 'getLastInput', {}, function (last) {
    cb(!!last && last.lastSourceAppId === APP);
  });
}

// The last input back to the last physical one, where it is the Home input.
function restoreLast(cb) {
  luna(EIM + 'getLastInput', {}, function (last) {
    notePhysical(last);
    if (!last || last.lastSourceAppId !== APP) return cb(true);
    // None reported, and none seen since this server started: taken away,
    // the input leaves eim to choose, as the B8's did.
    if (!physical) return cb(true);
    luna(EIM + 'setLastInput', { type: physical.id, appId: physical.app }, function (r) { cb(!!(r && r.returnValue)); });
  });
}

function app(action, cb) {
  if (!appFn) return cb({ ok: false, error: 'no app installer' });
  appFn(action, function (r) { cb(r && typeof r === 'object' ? r : { ok: false }); });
}

// The app on the TV, installed where missing and its files refreshed where not.
// cb(on the TV, whether it was installed just now).
function ensureApp(cb) {
  app('status', function (st) {
    var there = !!(st && st.installed);
    app(there ? 'refresh' : 'install', function (r) {
      if (r.ok) return cb(true, !there || r.refreshed === true);
      app('status', function (now) { cb(!!(now && now.installed)); });
    });
  });
}

/*
 * eim answers addDevice before it lists the input, and lists none for an app
 * whose manifest sam has not read with supportGIP: on an OLED65B8SLC (webOS
 * 4.4.3) with the app copied in by hand, not until sam restarted. sam is not
 * restarted for it (the restart is what #366's black pictures had in
 * common), so the list is read again for a few seconds, and cb(true) only
 * once it lists the input.
 */
var LIST_TRIES = 6;
var LIST_WAIT_MS = 500;
var listWaitMs = LIST_WAIT_MS;
function listedSoon(cb, tries) {
  tries = tries === undefined ? LIST_TRIES : tries;
  registered(function (now) {
    if (now === true || tries <= 1) return cb(now);
    setTimeout(function () { listedSoon(cb, tries - 1); }, listWaitMs);
  });
}

/*
 * An app just installed can take its input with it: on an OLED65C17LB (webOS
 * 6.5.3) eim listed the input and dropped it about 1 s later, 1 time in 3. So
 * there it is looked for again after a while, and added again where it went.
 * cb(ok).
 */
var FRESH_WAIT_MS = 3000;
var freshWaitMs = FRESH_WAIT_MS;
function stillListed(fresh, cb) {
  if (!fresh) return cb(true);
  setTimeout(function () {
    registered(function (listed) {
      if (listed !== false) return cb(true);
      console.log('homeinput: the TV dropped the input as its app was installed; adding it again');
      register(function (ok) {
        if (!ok) return cb(false);
        listedSoon(function (now) { cb(now === true); });
      });
    });
  }, freshWaitMs);
}

// An input just added can lose its name again without a word (the same C1), so it is looked at once more.
function checkName() {
  var t = setTimeout(function () {
    if (!added()) return;
    registered(function (listed, listedAs) {
      if (listed && listedAs !== label() && added()) rename(function () {});
    });
  }, freshWaitMs);
  if (t.unref) t.unref();
}

function addInput(cb) {
  ensureApp(function (installed, fresh) {
    if (!installed) return cb({ ok: false, error: 'the input\'s app could not be put on the TV' });
    registered(function (already, listedAs) {
      var then = function (ok) {
        if (!ok) return cb({ ok: false, error: 'the TV would not take the input' });
        writeMarker(true);
        if (!keepFn()) return cb({ ok: true });
        keepLast(function (kept) {
          if (!kept) console.error('homeinput: the TV would not make ' + label() + ' its last input');
          cb({ ok: true });
        });
      };
      var named = function () {
        stillListed(fresh, function (ok) {
          if (!ok) return then(false);
          rename(function () {
            then(true);
            if (fresh) checkName();
          });
        });
      };
      if (already && !fresh && listedAs === label()) return then(true);
      if (already) return named();
      register(function (ok) {
        if (!ok) return then(false);
        listedSoon(function (now) {
          // Never made the last input unless listed: the TV would start on
          // an input it does not have. Taken away again, in case eim lists
          // it later, and the setting is refused.
          if (now !== true) {
            console.error('homeinput: eim took the input but does not list it' + (now === null ? ' (no answer)' : ''));
            return luna(EIM + 'deleteDevice', { appId: APP }, function () { then(false); });
          }
          console.log('homeinput: ' + label() + ' added as an input');
          named();
        });
      });
    });
  });
}

function removeInput(cb) {
  restoreLast(function (restored) {
    if (!restored) console.error('homeinput: the last input could not be put back');
    registered(function (listed) {
      var then = function () {
        writeMarker(false);
        /*
         * The app stays, without a tile, until Glasshouse is uninstalled: on
         * an OLED65C17LB (webOS 6.5.3) removing it emptied the storage of the
         * pages the server serves too, and Glasshouse IPTV forgot the channel
         * last watched.
         */
        if (!removeAppFn()) return cb({ ok: true });
        app('status', function (st) {
          if (!st || !st.installed) return cb({ ok: true });
          app('remove', function () { cb({ ok: true }); });
        });
      };
      if (listed === false) return then();
      luna(EIM + 'deleteDevice', { appId: APP }, function () {
        console.log('homeinput: the input taken away');
        then();
      });
    });
  });
}

/*
 * The input there (on) or not. Calls made while one runs wait for it, and
 * only the last of them runs. cb({ ok, error }).
 */
function sync(on, cb) {
  cb = cb || function () {};
  if (busy) {
    if (queued) queued.cb({ ok: true, superseded: true });
    queued = { on: on, cb: cb };
    return;
  }
  busy = true;
  (on ? addInput : removeInput)(function (r) {
    busy = false;
    cb(r);
    var next = queued;
    queued = null;
    if (next) sync(next.on, next.cb);
  });
}

// The app of the last physical input seen, or ''.
function physicalApp() { return physical ? physical.app : ''; }

// Whether the input was added (the marker), for the watchdog and the status.
function added() {
  try { return !!markerFile && fs.existsSync(markerFile); } catch (e) { return false; }
}

/*
 * opts.luna: luna(uri, params, cb); opts.app: tvApp(action, cb) for
 * assets/home-input-app; opts.stateDir: where the marker is written, beside
 * the server, where tvwebctl looks for it; opts.keepOnAdd(): whether adding the
 * input makes it the last one at once; opts.removeApp(): whether taking it away
 * removes its app too.
 */
function init(opts) {
  opts = opts || {};
  lunaFn = opts.luna || null;
  appFn = typeof opts.app === 'function' ? opts.app : null;
  listWaitMs = typeof opts.listWaitMs === 'number' ? opts.listWaitMs : LIST_WAIT_MS;
  freshWaitMs = typeof opts.freshWaitMs === 'number' ? opts.freshWaitMs : FRESH_WAIT_MS;
  labelFn = typeof opts.label === 'function' ? opts.label : function () { return 'Glasshouse Home'; };
  keepFn = typeof opts.keepOnAdd === 'function' ? opts.keepOnAdd : function () { return true; };
  removeAppFn = typeof opts.removeApp === 'function' ? opts.removeApp : function () { return false; };
  markerFile = opts.stateDir ? path.join(opts.stateDir, 'home-input-on') : null;
  physical = markerFile ? readPhysical() : null;
  busy = false;
  queued = null;
}

module.exports = {
  init: init,
  sync: sync,
  keepLast: keepLast,
  restoreLast: restoreLast,
  physicalApp: physicalApp,
  isLast: isLast,
  added: added,
  APP: APP,
  DEVICE: DEVICE
};
