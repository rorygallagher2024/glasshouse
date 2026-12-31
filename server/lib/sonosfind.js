/*
 * lib/sonosfind.js - Sonos soundbars on the local network
 *
 * Every Sonos speaker answers an SSDP search with its ID, which the soundbar's
 * own description then confirms, with the model and room. A paired soundbar that
 * the router gave another address is found again by that ID.
 *
 * Strict ES5: runs on node 0.10 and 0.12.
 */
'use strict';

var dgram = require('dgram');
var util = require('./util');
/** @type {typeof import('./sonos')} */
var sonos = require('./sonos');

var GROUP = '239.255.255.250', PORT = 1900;
var SEARCH = util.toBuffer(['M-SEARCH * HTTP/1.1', 'HOST: ' + GROUP + ':' + PORT, 'MAN: "ssdp:discover"', 'MX: 1',
  'ST: urn:schemas-upnp-org:device:ZonePlayer:1', '', ''].join('\r\n'));
var WAIT_MS = 3000;
// Wi-Fi drops multicast now and then, so the question is asked again.
var ASK_AT_MS = [0, 500, 1500];
var AGAIN_MS = 15000;
var AGAIN_MAX_MS = 300000;
var MAX_SPEAKERS = 32;       // the most one Sonos system holds

var searchedAt = null, againMs = AGAIN_MS, lookedFor = null;

// The ID in an answer, or null for one that is not a Sonos speaker's.
function parse(packet) {
  var hit = /^HTTP\/1\.1 200[\s\S]*?\r?\nUSN:[ \t]*(uuid:RINCON_[A-F0-9]{12}01400)(?:::|\r?\n)/i.exec(packet.toString('utf8'));
  return hit ? hit[1] : null;
}

// onSpeaker({ host, id }) once for each that answers, until onEnd() or the function returned is called.
function search(onSpeaker, onEnd) {
  var socket, ended = false, timers = [], seen = {}, count = 0;
  function stop() {
    if (ended) return;
    ended = true;
    timers.forEach(clearTimeout);
    try { socket.close(); } catch (e) {}
  }
  function finish() {
    if (ended) return;
    stop();
    onEnd();
  }
  function ask() {
    if (!ended) socket.send(SEARCH, 0, SEARCH.length, PORT, GROUP, function () {});
  }
  try { socket = dgram.createSocket('udp4'); } catch (e) { onEnd(); return stop; }
  socket.on('error', finish);
  socket.on('message', function (packet, from) {
    if (ended || !util.isPrivateIPv4(from.address)) return;
    var id = parse(packet), key = id + ' ' + from.address;
    if (!id || seen[key] || count >= MAX_SPEAKERS) return;
    seen[key] = true;
    count++;
    onSpeaker({host: from.address, id: id});
  });
  socket.bind(0, function () {
    ASK_AT_MS.forEach(function (ms) { timers.push(setTimeout(ask, ms)); });
  });
  timers.push(setTimeout(finish, WAIT_MS));
  return stop;
}

// done([{ host, id, model, room }]): the soundbars, without the household's other speakers.
function soundbars(done) {
  var found = [], left = 1;
  function part() { if (--left === 0) done(found); }
  search(function (speaker) {
    left++;
    sonos.identify(speaker.host, function (err, device) {
      if (!err && device.id === speaker.id) found.push(device);
      part();
    });
  }, part);
}

// done(device) with the soundbar of this ID as soon as it answers, or done(null).
function find(id, done) {
  var left = 1, ended = false, stop;
  function finish(device) {
    if (ended) return;
    ended = true;
    if (stop) stop();
    done(device);
  }
  function part() { if (--left === 0) finish(null); }
  stop = search(function (speaker) {
    if (speaker.id !== id) return;
    left++;
    sonos.identify(speaker.host, function (err, device) {
      if (!err && device.id === id) return finish(device);
      part();
    });
  }, part);
}

/*
 * The soundbar to pair: done(reason, device or list). With no address, the only
 * one found, or 'several' and the list. At the paired one's address ({ host, id }),
 * that one, also where it has moved.
 */
function choose(host, paired, done) {
  if (!host) {
    return soundbars(function (found) {
      if (found.length === 1) return done(null, found[0]);
      done(found.length ? 'several' : 'notFound', found);
    });
  }
  sonos.identify(host, function (err, device) {
    if (err === 'address' || !paired.id || host !== paired.host || (!err && device.id === paired.id)) return done(err, device);
    find(paired.id, function (moved) {
      if (moved) return done(null, moved);
      done(err, device);
    });
  });
}

// A paired soundbar that does not answer: moved(device) where it is found at another
// address. Every volume press and retry asks, so the next search waits AGAIN_MS, then
// twice as long each time up to AGAIN_MAX_MS: every Sonos speaker answers each one.
function lookAgain(paired, moved) {
  var now = util.monotonicMs();
  if (paired !== lookedFor) answered();
  if (searchedAt !== null && now - searchedAt < againMs) return;
  if (paired === lookedFor) againMs = Math.min(againMs * 2, AGAIN_MAX_MS);
  lookedFor = paired;
  searchedAt = now;
  find(paired.id, function (device) {
    if (device && device.host !== paired.host) moved(device);
  });
}

// The paired soundbar answers: should it stop again, it is looked for soon.
function answered() {
  againMs = AGAIN_MS;
  lookedFor = null;
}

module.exports = {parse: parse, soundbars: soundbars, find: find, choose: choose, lookAgain: lookAgain, answered: answered};
