/*
 * lib/tuner-subtitles.js - the subtitles of a TV channel playing in the page's
 * own player (lib/iptv-tuner)
 *
 * The TV reads them from the broadcast and draws them itself, over the page's
 * picture, once asked, as for LG's Live TV. The page gives the stream it has
 * open, its <video>'s mediaId. The TV's calls name the same stream two ways:
 * broadcastId for the list and the choice, pipelineId for on and off.
 *
 * Strict ES5: runs on node 0.12.
 */
var layerFocus = require('./layerfocus');

var MEDIA_RE = /^[0-9A-Za-z-]{8,64}$/;
var SERVICE = 'com.webos.service.utp.subtitle/';
/*
 * The TV names a language in English, an internet channel by its broadcast
 * code (lib/iptv-tsaudio). The code goes to the page for both, so a language
 * chosen on one is taken on the other.
 */
var CODES = { albanian: 'alb', arabic: 'ara', basque: 'baq', bosnian: 'bos', bulgarian: 'bul', catalan: 'cat', croatian: 'hrv', czech: 'cze',
  danish: 'dan', dutch: 'dut', english: 'eng', estonian: 'est', finnish: 'fin', french: 'fre', gaelic: 'gla', galician: 'glg', german: 'ger',
  greek: 'gre', hebrew: 'heb', hungarian: 'hun', icelandic: 'ice', irish: 'gle', italian: 'ita', latvian: 'lav', lithuanian: 'lit',
  macedonian: 'mac', norwegian: 'nor', polish: 'pol', portuguese: 'por', romanian: 'rum', russian: 'rus', serbian: 'srp', slovak: 'slo',
  slovenian: 'slv', spanish: 'spa', swedish: 'swe', turkish: 'tur', ukrainian: 'ukr', welsh: 'wel' };
// LG's settings may have the other of a language's two codes.
var SAME = { sqi: 'alb', eus: 'baq', ces: 'cze', nld: 'dut', fra: 'fre', deu: 'ger', ell: 'gre', isl: 'ice', mkd: 'mac', ron: 'rum', scc: 'srp',
  scr: 'hrv', slk: 'slo', cym: 'wel' };
var SETTINGS = 'com.webos.service.settings/getSystemSettings';
// The apps with the subtitles' window layers, by their window group's name.
var APPS = ['com.tvweb.iptv', 'com.tvweb.home', 'com.webos.app.home'];
var lunaFn = null, keepFn = null, layered = false;

/** @param {{ luna: any, webosVersion?: string, keepWithOwner?: function(string, function(boolean): void): void }} opts */
function init(opts) {
  lunaFn = opts.luna;
  keepFn = opts.keepWithOwner || layerFocus.keepWithOwner;
  // Where the TV draws them in a layer of the app. webOS 4 draws them without.
  layered = parseInt(opts.webosVersion || '', 10) >= 5;
}

function track(s) {
  var name = String(s.subtitleLanguage || ''), own = String(s.translatedSubtitleLanguage || name), key = name.toLowerCase();
  return { id: s.subtitleId, lang: CODES.hasOwnProperty(key) ? CODES[key] : key.slice(0, 40),
    label: (own.charAt(0).toUpperCase() + own.slice(1)).slice(0, 40), hoh: s.isHearingImpaired === true, txt: s.isTeletext === true };
}

// cb({ ok, text: [{ id, lang, label, hoh, txt }] }): label is the language as the TV's own menus have it.
function list(media, cb) {
  if (!lunaFn || !MEDIA_RE.test(media)) return cb({ ok: false, text: [] });
  lunaFn(SERVICE + 'getSubtitleList', { broadcastId: media }, function (r) {
    var ok = !!(r && r.returnValue), all = ok && Array.isArray(r.subtitle) ? r.subtitle : [];
    cb({ ok: ok, text: all.filter(function (s) { return s && typeof s.subtitleId === 'number'; }).map(track) });
  });
}

// The one LG's Live TV would show, by the TV's own subtitle settings; null with them off, or no such language.
function byTvSettings(text, caption, option) {
  if (!caption || caption.captionEnable !== 'on' || !option) return null;
  var hoh = caption.hardOfHearing === 'on';
  var langs = [option.subtitleLanguageFirst, option.subtitleLanguageSecond].map(function (l) { return SAME.hasOwnProperty(l) ? SAME[l] : l; });
  for (var i = 0; i < langs.length; i++) {
    var its = text.filter(function (x) { return x.lang === langs[i]; });
    var exact = its.filter(function (x) { return x.hoh === hoh; });
    if (its.length) return (exact[0] || its[0]).id;
  }
  return null;
}

// As list, with own: the id byTvSettings has, for a page nobody has chosen on yet.
function listWithOwn(media, cb) {
  list(media, function (l) {
    l.own = null;
    if (!l.text.length) return cb(l);
    lunaFn(SETTINGS, { category: 'caption', keys: ['captionEnable', 'hardOfHearing'] }, function (c) {
      lunaFn(SETTINGS, { category: 'option', keys: ['subtitleLanguageFirst', 'subtitleLanguageSecond'] }, function (o) {
        l.own = byTvSettings(l.text, c && c.settings, o && o.settings);
        cb(l);
      });
    });
  });
}

// id: one from the list, or null for none. app: the one the channel plays in.
function show(media, id, app, cb) {
  if (!lunaFn || !MEDIA_RE.test(media) || (id !== null && (typeof id !== 'number' || !isFinite(id) || id % 1 !== 0 || id < 0))) return cb({ ok: false });
  function done(r) { cb({ ok: !!(r && r.returnValue) }); }
  if (id === null) return lunaFn(SERVICE + 'disableSubtitle', { pipelineId: media }, done);
  lunaFn(SERVICE + 'setSubtitle', { broadcastId: media, subtitleId: id }, function (r) {
    if (!r || !r.returnValue) return done(r);
    function on() { lunaFn(SERVICE + 'enableSubtitle', { pipelineId: media }, done); }
    if (!layered) return on();
    // Not without it: their window would have the remote, and the player no button.
    if (APPS.indexOf(app) === -1) return done(null);
    keepFn(app, function (ok) { if (ok) on(); else done(null); });
  });
}

module.exports = { init: init, list: list, listWithOwn: listWithOwn, show: show };
