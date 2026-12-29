/*
 * lib/bosefind.js - Bose speakers on the local network
 *
 * A Bose Music speaker announces itself over mDNS as _bose-passport._tcp, with
 * its GUID, which every request to it must name, in the TXT record. The query
 * is sent from a port of its own, so the answers come straight back (RFC 6762,
 * 6.7) and nothing has to listen on 5353, which the TV's own service holds.
 *
 * Strict ES5: runs on node 0.12.
 */
'use strict';

var dgram = require('dgram');
var util = require('./util');

var GROUP = '224.0.0.251', PORT = 5353;
var SERVICE = '_bose-passport._tcp.local';
var TYPE_PTR = 12, TYPE_TXT = 16;
var WAIT_MS = 3000;
// Wi-Fi drops multicast now and then, so the question is asked again.
var ASK_AT_MS = [0, 500, 1500];
var MAX_RECORDS = 64;

function encodeName(name) {
  return Buffer.concat(name.split('.').map(function (label) {
    var bytes = util.toBuffer(label, 'utf8'), length = util.allocBuffer(1);
    length[0] = bytes.length;
    return Buffer.concat([length, bytes]);
  }).concat([util.allocBuffer(1)]));
}

function question(name, type) {
  var head = util.allocBuffer(12), tail = util.allocBuffer(4);
  head[5] = 1; // one question
  tail.writeUInt16BE(type, 0);
  tail.writeUInt16BE(1, 2); // class IN
  return Buffer.concat([head, encodeName(name), tail]);
}

// The name at an offset, { name, next }, following the pointers that shorten it.
function readName(packet, offset) {
  var labels = [], next = -1;
  for (var hops = 0; hops < 128; hops++) {
    var size = packet[offset];
    if (size === undefined) return null;
    if ((size & 192) === 192) {
      if (offset + 1 >= packet.length) return null;
      if (next < 0) next = offset + 2;
      offset = (size & 63) << 8 | packet[offset + 1];
    } else if (!size) {
      return {name: labels.join('.'), next: next < 0 ? offset + 1 : next};
    } else {
      if (size > 63 || offset + 1 + size > packet.length) return null;
      labels.push(packet.toString('utf8', offset + 1, offset + 1 + size));
      offset += 1 + size;
    }
  }
  return null;
}

// The TXT owner gives the user-assigned name even when the PTR came separately.
function parse(packet) {
  var found = {id: null, instance: null};
  if (packet.length < 12 || !(packet[2] & 128)) return found;
  var questions = packet.readUInt16BE(4);
  var records = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10);
  var offset = 12, name;
  if (questions > MAX_RECORDS || records > MAX_RECORDS) return found;
  while (questions--) {
    name = readName(packet, offset);
    if (!name) return found;
    offset = name.next + 4;
  }
  while (records--) {
    name = readName(packet, offset);
    if (!name || name.next + 10 > packet.length) return found;
    var type = packet.readUInt16BE(name.next), start = name.next + 10;
    var end = start + packet.readUInt16BE(name.next + 8);
    if (end > packet.length) return found;
    offset = end;
    var owner = name.name.toLowerCase();
    if (type === TYPE_PTR && owner === SERVICE) {
      var instance = readName(packet, start);
      if (instance) found.instance = instance.name;
    } else if (type === TYPE_TXT && owner.slice(-SERVICE.length - 1) === '.' + SERVICE) {
      var id = null, pname = '';
      while (start < end) {
        var text = packet.toString('utf8', start + 1, Math.min(end, start + 1 + packet[start]));
        var guid = /^GUID=([\w-]{1,128})$/i.exec(text);
        if (guid) id = guid[1];
        if (/^PNAME=/i.test(text)) pname = text.slice(6).trim();
        start += 1 + packet[start];
      }
      if (id) {
        found.id = id;
        found.name = name.name.slice(0, -SERVICE.length - 1).trim();
        found.pname = pname;
      }
    }
  }
  return found;
}

/*
 * done(null, [{ host, id, name, pname }]) with the speakers that answered, none among them.
 * With a host, only that one, as soon as it answers; it is asked directly too,
 * as some networks do not pass multicast on.
 */
function find(host, done) {
  var socket, ended = false, timers = [], speakers = [];
  function finish() {
    if (ended) return;
    ended = true;
    timers.forEach(clearTimeout);
    try { socket.close(); } catch (e) {}
    done(null, speakers);
  }
  function send(packet, to) {
    if (!ended) socket.send(packet, 0, packet.length, PORT, to, function () {});
  }
  function ask() {
    var packet = question(SERVICE, TYPE_PTR);
    send(packet, GROUP);
    if (host) send(packet, host);
  }
  try { socket = dgram.createSocket('udp4'); } catch (e) { return done(null, speakers); }
  socket.on('error', finish);
  socket.on('message', function (packet, from) {
    if (ended || !util.isPrivateIPv4(from.address) || (host && from.address !== host)) return;
    var found = parse(packet);
    // The TXT record usually comes along with the name. Where it does not, it is asked for.
    if (!found.id) return found.instance && send(question(found.instance, TYPE_TXT), from.address);
    if (speakers.some(function (s) { return s.id === found.id; })) return;
    speakers.push({host: from.address, id: found.id, name: found.name, pname: found.pname});
    if (host) finish();
  });
  socket.bind(0, function () {
    ASK_AT_MS.forEach(function (ms) { timers.push(setTimeout(ask, ms)); });
  });
  timers.push(setTimeout(finish, WAIT_MS));
}

module.exports = {find: find, parse: parse};
