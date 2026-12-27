/*
 * lib/sonosevents.js - a Sonos soundbar's volume and mute as they change
 *
 * The soundbar posts each change to an address it is given (UPnP eventing), so
 * one made in the Sonos app or on the soundbar is known without asking for it.
 * The address is a listener of its own on the dashboard's port plus three, so
 * that a firewall can let it through, or on one the system picks where that is
 * taken. It is on the TV's address towards the soundbar, open only while
 * subscribed, and takes only the soundbar's own posts.
 *
 * A subscription lapses unless renewed, and is lost as the soundbar restarts or
 * the TV sleeps through a renewal, so its age is checked by the wall clock,
 * which goes on while the TV is suspended and timers do not. One refused is
 * made again at once, and one that fails is tried again every RETRY_MS. The
 * soundbar answers one even where it cannot reach the TV, as past a firewall,
 * so where no first event has come after SILENT_MS (a Sonos Arc held some back
 * for 30 s), that is logged and the subscription ended until reconnect().
 *
 * None is left behind where the TV cannot be reached, in standby either: a
 * soundbar waits for a subscriber that does not answer before it tells the next,
 * which makes everyone else's events late (music-assistant/support#6536).
 *
 * Strict ES5: runs on node 0.10 and 0.12.
 */
var http = require('http');
var net = require('net');
var os = require('os');
var sonos = require('./sonos');

var PORT = 1400;
var EVENT_PATH = '/MediaRenderer/RenderingControl/Event';
var LEASE_S = 1800;
var RENEW_MS = 900000;
var CHECK_MS = 30000;
var RETRY_MS = 30000;
var ANSWER_MS = 1800;
var SILENT_MS = 60000;
var MAX_BODY = 65536;

var config = {};

// opts.config: the server's, for the dashboard's port.
function init(opts) {
  config = opts.config || {};
}

// 0, for one the system picks, where the dashboard's port leaves no room above it.
function eventPort() {
  var port = (config.port || 8080) + 3;
  return port <= 65535 ? port : 0;
}

// Whether the TV no longer has this address. Not said where its addresses cannot be read.
function addressGone(address) {
  var all = {};
  try { all = os.networkInterfaces() || {}; } catch (e) {}
  var names = Object.keys(all);
  return names.length > 0 && !names.some(function (name) {
    return (all[name] || []).some(function (entry) { return entry.address === address; });
  });
}

// The TV's own address on the way to the soundbar, which is where it can be reached back.
function localAddressFor(host, done) {
  var ended = false;
  var socket = net.connect({ host: host, port: PORT });
  function finish(err, address) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    socket.destroy();
    done(err, address);
  }
  var timer = setTimeout(function () { finish(new Error('no connection')); }, ANSWER_MS);
  socket.on('connect', function () {
    var address = String(socket.localAddress || '').replace(/^::ffff:/, '');
    finish(address ? null : new Error('no local address'), address);
  });
  socket.on('error', finish);
}

// SUBSCRIBE or UNSUBSCRIBE. done(err, sid).
function request(host, method, headers, done) {
  var ended = false;
  function finish(err, sid) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    done(err, sid);
  }
  headers.HOST = host + ':' + PORT;
  headers['Content-Length'] = 0;
  var req = http.request({ host: host, port: PORT, path: EVENT_PATH, method: method, headers: headers, agent: false }, function (res) {
    res.resume();
    if (res.statusCode !== 200) return finish(new Error('HTTP status ' + res.statusCode));
    finish(null, res.headers.sid ? String(res.headers.sid) : null);
  });
  var timer = setTimeout(function () { req.abort(); finish(new Error('timed out')); }, ANSWER_MS);
  req.on('error', finish);
  req.end();
}

// A Master channel value in the event, whose own XML comes escaped inside it; -1 where it has none.
function masterValue(xml, name) {
  var quote = '(?:"|&quot;)';
  var hit = new RegExp('(?:<|&lt;)' + name + '\\s+channel=' + quote + 'Master' + quote + '\\s+val=' + quote + '(\\d+)' + quote).exec(xml);
  return hit ? Number(hit[1]) : -1;
}

// { level, muted } in an event: level -1 and muted null where it does not say. Null where it says neither.
function parseEvent(xml) {
  var level = masterValue(xml, 'Volume');
  var mute = masterValue(xml, 'Mute');
  if (level > 100) level = -1;
  var muted = mute === 1 ? true : (mute === 0 ? false : null);
  return level < 0 && muted === null ? null : { level: level, muted: muted };
}

function readBody(req, done) {
  var body = '', size = 0;
  req.setEncoding('utf8');
  req.on('data', function (chunk) {
    size += Buffer.byteLength(chunk);
    if (size <= MAX_BODY) body += chunk;
  });
  req.on('end', function () { done(size <= MAX_BODY ? body : ''); });
}

/*
 * Follows target ({ host, id }) until stop(). onEvent({ level, muted, initial }):
 * initial is the state as it was, which the soundbar sends for each new
 * subscription, and not a change.
 */
function subscribe(target, onEvent) {
  var stopped = false;
  var failing = false;       // logged once for each outage
  var connecting = false;
  var attempt = 0;           // the connection under way, or made; an answer for an earlier one is dropped
  var host = null;
  var listenAddress = '';    // the TV's, which the soundbar posts to
  var server = null;
  var sid = null;
  var renewedAt = 0;
  var retryTimer = null;
  var heard = false;         // an event has come for this subscription
  var silent = false;        // none coming is logged once, until one does
  var portTaken = false;     // logged once
  var heardTimer = null;

  function closeServer() {
    clearTimeout(heardTimer);
    if (server) { try { server.close(); } catch (e) {} }
    server = null;
    sid = null;
  }

  function failed(err) {
    connecting = false;
    closeServer();
    if (!failing) console.log('sonosevents: not subscribed (' + (err && err.message || err) + '); trying again');
    failing = true;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, RETRY_MS);
    if (retryTimer.unref) retryTimer.unref();
  }

  // The first event can come before the answer that gives the sid, so until then the address alone tells.
  function fromSoundbar(req) {
    var address = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    return req.method === 'NOTIFY' && address === host && (sid === null || req.headers.sid === sid);
  }

  function receive(req, res) {
    var ours = fromSoundbar(req);
    readBody(req, function (body) {
      res.writeHead(ours ? 200 : 412, { 'Content-Length': 0, Connection: 'close' });
      res.end();
      var event = ours && !stopped ? parseEvent(body) : null;
      if (!event) return;
      if (silent) console.log('sonosevents: events from the soundbar are arriving now');
      heard = true;
      silent = false;
      event.initial = req.headers.seq === '0';
      onEvent(event);
    });
  }

  function subscribed(newSid) {
    connecting = false;
    sid = newSid;
    renewedAt = Date.now();
    failing = false;
    clearTimeout(heardTimer);
    heardTimer = setTimeout(noteSilence, SILENT_MS);
    if (heardTimer.unref) heardTimer.unref();
  }

  function noteSilence() {
    if (heard) return;
    if (!silent) {
      console.log('sonosevents: subscribed, but no event came from the soundbar at ' + host + '; ' +
        'a firewall may keep it from reaching port ' + server.address().port + ' on the TV. Tried again when the TV next wakes');
    }
    silent = true;
    pause();
  }

  function unsubscribe(which) {
    if (which) request(host, 'UNSUBSCRIBE', { SID: which }, function () {});
  }

  function listen(address, port, mine) {
    listenAddress = address;
    heard = false;
    var opened = http.createServer(receive);
    server = opened;
    function notOpened(err) {
      if (server !== opened) return;
      if (err.code !== 'EADDRINUSE' || port === 0) return failed(err);
      if (!portTaken) console.log('sonosevents: port ' + port + ' is taken; using one the system picks');
      portTaken = true;
      listen(address, 0, mine);
    }
    opened.on('error', notOpened);
    opened.listen(port, address, function () {
      if (server !== opened) return;
      var callback = 'http://' + address + ':' + server.address().port + '/notify';
      request(host, 'SUBSCRIBE', { CALLBACK: '<' + callback + '>', NT: 'upnp:event', TIMEOUT: 'Second-' + LEASE_S }, function (err, newSid) {
        if (mine !== attempt) return unsubscribe(newSid);
        if (err || !newSid) return failed(err || new Error('no subscription id'));
        subscribed(newSid);
      });
    });
  }

  function connect() {
    if (stopped || connecting) return;
    connecting = true;
    var mine = ++attempt;
    clearTimeout(retryTimer);
    closeServer();
    sonos.resolve(target, function (err, device) {
      if (mine !== attempt) return;
      if (err) return failed(err);
      host = device.host;
      localAddressFor(host, function (addressErr, address) {
        if (mine !== attempt) return;
        if (addressErr) return failed(addressErr);
        listen(address, eventPort(), mine);
      });
    });
  }

  // Subscribed to afresh, whose first event tells the state as it is.
  function reconnect() {
    if (stopped || connecting) return;
    unsubscribe(sid);
    connect();
  }

  // Ends the subscription until reconnect().
  function pause() {
    attempt++;
    connecting = false;
    clearTimeout(retryTimer);
    unsubscribe(sid);
    closeServer();
  }

  function renewWhenDue() {
    if (sid && addressGone(listenAddress)) return reconnect();
    if (!sid || Math.abs(Date.now() - renewedAt) < RENEW_MS) return;
    var renewing = sid;
    renewedAt = Date.now();
    request(host, 'SUBSCRIBE', { SID: renewing, TIMEOUT: 'Second-' + LEASE_S }, function (err) {
      if (err && !stopped && sid === renewing) connect();
    });
  }

  var checkTimer = setInterval(renewWhenDue, CHECK_MS);
  if (checkTimer.unref) checkTimer.unref();
  connect();

  return {
    reconnect: reconnect,
    pause: pause,
    stop: function () {
      if (stopped) return;
      stopped = true;
      clearInterval(checkTimer);
      pause();
    }
  };
}

module.exports = {
  init: init,
  subscribe: subscribe,
  parseEvent: parseEvent,
  SILENT_MS: SILENT_MS,
  RENEW_MS: RENEW_MS,
  RETRY_MS: RETRY_MS
};
