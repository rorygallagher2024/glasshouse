/*
 * lib/appvpn.js - a VPN for an app, through GlassTunnel
 *
 * GlassTunnel is an app of its own (github.com/Nougat00/GlassTunnel). It holds
 * the VPN profiles with their keys, keeps which app uses which, and changes the
 * VPN as apps come to the front. Glasshouse asks its Luna service for that list,
 * passes a choice made on the dashboard on to it, and has Glasshouse Home wait
 * for an app's VPN before it opens the app. Without GlassTunnel installed
 * nothing is asked, and the dashboard shows nothing.
 *
 * Strict ES5: runs on node 0.12.
 */
var util = require('./util');
var msg = require('./say').msg;

var SERVICE = 'io.github.nougat00.glasstunnel.service/';
var SERVICE_DIR = '/media/developer/apps/usr/palm/services/io.github.nougat00.glasstunnel.service';
// An app opened from Glasshouse Home waits this long at most for its VPN's server.
var LAUNCH_WAIT_MS = 1500;
var SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
var PROFILE_ID = /^[A-Za-z0-9_-]{1,80}$/;
// The only kind of address passed on for a browser to open.
var WEB_URL = /^https?:\/\/[^\s\x00-\x1f\x7f-\x9f]+$/i;

var luna = null;
var serviceDir = SERVICE_DIR;
var launchWaitMs = LAUNCH_WAIT_MS;
// Which app has which profile, as GlassTunnel last said.
var apps = {};

function init(opts) {
  luna = opts.luna;
  serviceDir = opts.serviceDir || SERVICE_DIR;
  launchWaitMs = opts.launchWaitMs || LAUNCH_WAIT_MS;
  apps = {};
}

function installed() { return util.existsQuiet(serviceDir); }

function has(appId) { return Object.prototype.hasOwnProperty.call(apps, appId); }

function profile(p) {
  return { id: p.id, name: p.name, networks: p.networks || [], state: p.state, used: !!p.used,
    wide: !!p.wide, down: p.down || 0, up: p.up || 0, error: p.problem || '' };
}

function noAnswer() { return msg('srv.vpn.noAnswer', 'GlassTunnel did not answer. Try again, or restart the TV.'); }

// GlassTunnel's reply as the dashboard gets it; an error is in the language asked for.
function answer(r) {
  if (!r || !r.profiles) return { ok: false, error: (r && r.error) || noAnswer() };
  apps = r.apps || {};
  var a = { ok: !r.error, profiles: r.profiles.map(profile), apps: apps, rest: r.active || '' };
  if (r.error) a.error = r.error;
  return a;
}

function ask(method, payload, lang, cb) {
  if (/^[A-Za-z-]{2,20}$/.test(lang || '')) payload.lang = lang;
  luna(SERVICE + method, payload, function (r) { cb(r, answer(r)); });
}

/*
 * null without GlassTunnel, else { ok, profiles, apps: { id: profile }, rest: profile },
 * rest being the one for all other apps. A profile has its id, name, networks,
 * state (off, ready, waiting, connected), whether it is used now, whether it
 * takes the TV's other traffic too (wide), the bytes down and up, and an error
 * where it cannot start.
 */
function status(lang, cb) {
  if (!installed()) return cb(null);
  ask('status', {}, lang, function (r, a) { cb(a); });
}

/*
 * A change asked for on the dashboard, answered as status is:
 *   app       id (of the app, or none for all other apps), profile (or none)
 *   add       also answers with url, a page of GlassTunnel's own that takes .conf files
 */
function change(body, lang, cb) {
  body = body || {};
  if (body.action === 'add') {
    return ask('upload', {}, lang, function (r, a) {
      if (a.ok && typeof r.url === 'string' && WEB_URL.test(r.url)) {
        a.url = r.url;
      } else if (a.ok) {
        a.ok = false;
        a.error = noAnswer();
      }
      cb(a);
    });
  }
  var app = String(body.id || ''), id = String(body.profile || '');
  if (body.action !== 'app' || (app && !SAFE_ID.test(app)) || (id && !PROFILE_ID.test(id))) {
    return cb({ ok: false, error: 'bad request' });
  }
  ask('assign', { app: app, id: id }, lang, function (r, a) { cb(a); });
}

/*
 * Before Glasshouse Home opens an app: calls back once its VPN is in use and
 * the server has answered, which one that is ready did before. At once for an
 * app without one, and after LAUNCH_WAIT_MS in any case.
 */
function beforeLaunch(appId, cb) {
  if (!has(appId) || !installed()) return cb();
  var gone = false;
  function go() {
    if (gone) return;
    gone = true;
    clearTimeout(limit);
    cb();
  }
  var limit = setTimeout(go, launchWaitMs);
  luna(SERVICE + 'prepare', { app: appId, wait: launchWaitMs }, go);
}

// Learns which apps have a VPN, for beforeLaunch.
function start() { status('', function () {}); }

module.exports = { init: init, installed: installed, start: start, status: status, change: change, beforeLaunch: beforeLaunch };
