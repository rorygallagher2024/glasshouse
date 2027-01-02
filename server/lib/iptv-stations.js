/*
 * lib/iptv-stations.js - internet radio stations the owner picks one by one
 *
 * An internet radio source is a list read from Radio Browser: the most played
 * stations of a country, or those picked here. The picked ones are asked for by
 * their Radio Browser ids in one address, so lib/iptv-worker.js reads them as
 * it does a country's, and a station that moves to a new link is followed.
 *
 * Strict ES5: runs on node 0.10.
 */
'use strict';

var parse = require('./iptv-parse');

var HOST = 'https://de1.api.radio-browser.info';
var MAX = 200;
var FOUND_MAX = 50;
var ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function text(v, max) {
  return String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// The stations of a request as { id, name }, each once, or null where the list is empty, too long or holds something else.
function chosen(list) {
  if (!Array.isArray(list) || !list.length || list.length > MAX) return null;
  var seen = {}, out = [];
  for (var i = 0; i < list.length; i++) {
    var id = String(list[i] && list[i].id || '').toLowerCase(), name = text(list[i] && list[i].name, 120);
    if (!ID_RE.test(id) || !name) return null;
    if (!seen[id]) out.push({ id: id, name: name });
    seen[id] = true;
  }
  return out;
}

function url(list) {
  return HOST + '/json/stations/byuuid?uuids=' + list.map(function (s) { return s.id; }).join(',');
}

// A station's key in its source (lib/iptv-worker.js radioBrowserPlaylist makes the same one).
function key(id) { return 'r' + id.replace(/-/g, '').slice(0, 12); }

/*
 * Stations whose name holds q, the most played first, in the country cc where
 * one is given: { stations: [{ id, name, country, place, codec, bitrate }], more }.
 */
function search(q, cc, getJson, cb) {
  q = text(q, 80);
  cc = /^[a-z]{2}$/i.test(cc || '') ? cc.toUpperCase() : '';
  if (q.length < 2) return cb({ ok: true, stations: [], more: false });
  if (!getJson) return cb({ ok: false, error: 'offline' });
  getJson(HOST + '/json/stations/search?name=' + encodeURIComponent(q) + (cc ? '&countrycode=' + cc : '') +
    '&limit=' + (FOUND_MAX + 1) + '&order=clickcount&reverse=true&hidebroken=true', function (err, doc) {
    if (err) return cb({ ok: false, error: err.message });
    var list = Array.isArray(doc) ? doc : [], out = [];
    list.slice(0, FOUND_MAX).forEach(function (s) {
      var id = String(s && s.stationuuid || '').toLowerCase(), name = text(s && s.name, 120), rate = parseInt(s && s.bitrate, 10) || 0;
      if (!ID_RE.test(id) || !name || !/^https?:\/\//i.test(text(s.url_resolved || s.url, 2048))) return;
      out.push({ id: id, name: name, country: /^[A-Za-z]{2}$/.test(s.countrycode || '') ? s.countrycode.toUpperCase() : '', place: text(s.state, 60),
        codec: parse.codec(s.codec) || '', bitrate: rate >= 8 && rate <= 2048 ? rate : 0 });
    });
    cb({ ok: true, stations: out, more: list.length > FOUND_MAX });
  });
}

module.exports = { MAX: MAX, chosen: chosen, url: url, key: key, search: search };
