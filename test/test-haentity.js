/**
 * test/test-haentity.js - one Home Assistant entity as state and attributes
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var http = require('http');
var https = require('https');
var crypto = require('crypto');
var EventEmitter = require('events').EventEmitter;
var waitFor = require('./wait-for').waitFor;

var haEntity = require('../server/lib/haentity');
var tlsCurves = require('../server/lib/util').tlsCurves;

console.log('Running test-haentity.js ...');

var ENTITY = '/api/states/sensor.outdoor_temperature';
var hits = 0;

var server = http.createServer(function (req, res) {
  hits++;
  var auth = req.headers.authorization;
  if (req.url === '/api/') {
    if (auth !== 'Bearer tok') { res.writeHead(401); return res.end('Unauthorized'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ message: 'API running.' }));
  }
  if (req.url === '/api/states') {
    if (auth !== 'Bearer tok') { res.writeHead(401); return res.end('[]'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([
      { entity_id: 'sensor.watts', state: '420', attributes: { friendly_name: 'House Power', unit_of_measurement: 'W' } },
      { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front Door' } },
      { entity_id: 'light.porch', state: 'unavailable', attributes: { friendly_name: 'Porch' } }
    ]));
  }
  // The areas, as the entity list's template renders them.
  if (req.url === '/api/template' && req.method === 'POST') {
    if (auth !== 'Bearer tok') { res.writeHead(401); return res.end(''); }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('[["lock.front_door", "Hall"],["light.porch", "Garden"],null]');
  }
  if (req.url === ENTITY) {
    if (auth !== 'Bearer tok') { res.writeHead(401); return res.end('{}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      entity_id: 'sensor.outdoor_temperature',
      state: '8.5',
      attributes: { unit_of_measurement: '\u00b0C', friendly_name: 'Outdoor temperature' },
      last_updated: '2026-11-09T20:00:00+00:00'
    }));
  }
  if (req.url === '/api/states/sensor.explosive') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('this is not json');
  }
  if (req.url === '/api/states/sensor.split') {
    // The degree sign's two bytes in separate chunks, as a long answer arrives.
    var bytes = new Buffer(JSON.stringify({ state: '21', attributes: { unit_of_measurement: '\u00b0C' } }), 'utf8');
    var cut = bytes.indexOf ? bytes.indexOf(0xb0) : -1;
    if (cut < 0) for (var bi = 0; bi < bytes.length; bi++) if (bytes[bi] === 0xb0) { cut = bi; break; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write(bytes.slice(0, cut));
    return setTimeout(function () { res.end(bytes.slice(cut)); }, 5);
  }
  if (req.url === '/api/states/sensor.huge') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ state: '1', attributes: { pad: new Array(80000).join('x') } }));
  }
  res.writeHead(404);
  res.end('{}');
});

// 10. updateMode "polling" (config.json only): no socket is opened, and
// every read is a REST request.
function testPollingOnly(done) {
  var pollState = { state: 'on' };
  var pollHits = 0;
  var upgrades = 0;
  var pollServer = http.createServer(function (req, res) {
    if (req.url === '/api/states/light.cached') {
      pollHits++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ entity_id: 'light.cached', state: pollState.state, attributes: {} }));
    }
    res.writeHead(404);
    res.end('{}');
  });
  pollServer.on('upgrade', function (req, socket) { upgrades++; socket.destroy(); });
  pollServer.listen(0, '127.0.0.1', function () {
    var base = 'http://127.0.0.1:' + pollServer.address().port;
    haEntity.init({ config: { homeAssistant: { url: base, token: 'tok', updateMode: 'polling' } }, wsBackoffMs: 20 });
    haEntity.read('light.cached', function (r1) {
      assert.strictEqual(r1.state, 'on');
      pollState.state = 'off';
      haEntity.read('light.cached', function (r2) {
        assert.strictEqual(r2.state, 'off', 'each read asks Home Assistant');
        assert.strictEqual(pollHits, 2);
        setTimeout(function () {
          assert.strictEqual(upgrades, 0, 'no socket was opened');
          assert.strictEqual(haEntity.status().updateMode, 'polling');
          assert.strictEqual(haEntity.status().wsConnected, null);
          console.log('  ✓ updateMode "polling" opens no socket and asks over REST each time');
          haEntity.init({ config: {} });
          pollServer.close();
          done();
        }, 100);
      });
    });
  });
}

// One JSON message as a Home Assistant frame: unmasked, as a real server's.
function wsServerFrame(obj) {
  var body = new Buffer(JSON.stringify(obj), 'utf8');
  var headerLength = body.length < 126 ? 2 : 4;
  var frame = new Buffer(headerLength + body.length);
  frame[0] = 0x81;
  if (body.length < 126) frame[1] = body.length;
  else { frame[1] = 126; frame.writeUInt16BE(body.length, 2); }
  body.copy(frame, headerLength);
  return frame;
}

// Feed exact chunk boundaries without relying on how the network splits a write.
(function frameReads() {
  var messages = [];
  var reader = new haEntity.WsFrameReader(function (op, body) {
    messages.push([op, body.toString('utf8')]);
  });
  var bytes = new Buffer([
    1, 2, 65, 66,                     // first part of a text message
    137, 0,                           // ping between fragments
    128, 130, 1, 2, 3, 4, 66, 70,     // masked continuation: CD
    129, 0, 129, 1, 69                // empty message and E
  ]);
  for (var i = 0; i < bytes.length; i++) assert.ok(reader.push(bytes.slice(i, i + 1)));
  assert.deepEqual(messages, [[9, ''], [1, 'ABCD'], [1, ''], [1, 'E']]);

  messages.length = 0;
  var header = new Buffer([129, 127, 0, 0, 0, 0, 0, 1, 0, 0]);
  reader.push(header.slice(0, 6));
  reader.push(header.slice(6));
  var payload = reader.payload;
  var part = new Buffer(16384);
  part.fill(65);
  for (i = 0; i < 4; i++) {
    assert.strictEqual(reader.payload, payload, 'each read fills the same frame');
    reader.push(part);
  }
  assert.strictEqual(reader.payload, null, 'a completed frame is released');
  assert.strictEqual(messages[0][1], new Array(65537).join('A'));

  var medium = wsServerFrame({ title: new Array(200).join('x') });
  reader.push(medium.slice(0, 3));
  reader.push(Buffer.concat([medium.slice(3), bytes]));
  assert.strictEqual(JSON.parse(messages[1][1]).title.length, 199);
  assert.deepEqual(messages.slice(2), [[9, ''], [1, 'ABCD'], [1, ''], [1, 'E']]);
  assert.strictEqual(reader.push(new Buffer([129, 127, 0, 0, 0, 0, 0, 128, 0, 1])), false);
  assert.strictEqual(reader.payload, null, 'oversize frames are refused before allocation');
})();

// One masked client frame off the front of buffer, as lib/haentity.js sends
// its small, unfragmented JSON messages; null while there is not a whole one yet.
function wsServerDecodeNext(buffer) {
  if (buffer.length < 2) return null;
  var masked = (buffer[1] & 0x80) !== 0;
  var length = buffer[1] & 0x7f;
  var offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  }
  var maskOffset = offset;
  if (masked) offset += 4;
  if (buffer.length < offset + length) return null;
  var payload = new Buffer(length);
  buffer.copy(payload, 0, offset, offset + length);
  if (masked) for (var i = 0; i < length; i++) payload[i] ^= buffer[maskOffset + (i % 4)];
  var message = null;
  var opcode = buffer[0] & 0x0f;
  if (opcode === 1) {
    try { message = JSON.parse(payload.toString('utf8')); } catch (e) { /* ignored below */ }
  }
  return { message: message, opcode: opcode, payload: payload, rest: buffer.slice(offset + length) };
}

// 11 to 15. The socket, on by default: Home Assistant's state triggers for
// the watched ids only, at the configured URL's path; a pushed change is
// served without a request; a dropped socket reconnects, REST answers
// meanwhile, and nothing cached before the drop is trusted after it.
function testWebSocket(done) {
  var rest = { 'light.pushed': 'on', 'switch.other': 'off' };
  var restHits = 0;
  var clientSocket = null;
  var subscriptions = [];
  var unsubscribed = [];
  var upgradePaths = [];
  var pendingPing = null;

  var httpServer = http.createServer(function (req, res) {
    var m = /^\/ha\/api\/states\/(.+)$/.exec(req.url);
    if (m && rest[m[1]] !== undefined) {
      restHits++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ entity_id: m[1], state: rest[m[1]], attributes: {}, last_updated: '2026-11-27T00:00:00+00:00' }));
    }
    res.writeHead(404);
    res.end('{}');
  });
  httpServer.on('upgrade', function (req, socket) {
    upgradePaths.push(req.url);
    var key = req.headers['sec-websocket-key'];
    var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    clientSocket = socket;
    var buffer = new Buffer(0);
    socket.write(wsServerFrame({ type: 'auth_required' }));
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        var decoded = wsServerDecodeNext(buffer);
        if (!decoded) break;
        buffer = decoded.rest;
        var message = decoded.message;
        if (!message) continue;
        if (message.type === 'auth') {
          socket.write(wsServerFrame(message.access_token === 'tok' ? { type: 'auth_ok' } : { type: 'auth_invalid' }));
        } else if (message.type === 'subscribe_trigger') {
          subscriptions.push({ id: message.id, ids: message.trigger.entity_id.slice().sort(), platform: message.trigger.platform });
          socket.write(wsServerFrame({ id: message.id, type: 'result', success: true, result: null }));
        } else if (message.type === 'unsubscribe_events') {
          unsubscribed.push(message.subscription);
          socket.write(wsServerFrame({ id: message.id, type: 'result', success: true, result: null }));
        } else if (message.type === 'subscribe_events') {
          throw new Error('the socket asked for every event on the install');
        } else if (message.type === 'ping') {
          // Answered only when the test says, after the REST seed read has
          // set its own response time, which would otherwise overwrite it.
          pendingPing = message.id;
        }
      }
    });
    socket.on('error', function () {});
  });

  function releasePong() {
    clientSocket.write(wsServerFrame({ id: pendingPing, type: 'pong' }));
    pendingPing = null;
  }
  function lastSub() { return subscriptions[subscriptions.length - 1]; }
  function pushEvent(entityId, state, updated) {
    clientSocket.write(wsServerFrame({
      id: lastSub().id,
      type: 'event',
      event: { variables: { trigger: { platform: 'state', entity_id: entityId,
        to_state: { entity_id: entityId, state: state, attributes: {}, last_updated: updated || '2026-11-27T00:00:01+00:00' } } } }
    }));
  }

  httpServer.listen(0, '127.0.0.1', function () {
    // Behind a proxy at /ha: REST and the socket both keep the path.
    var base = 'http://127.0.0.1:' + httpServer.address().port + '/ha';
    haEntity.init({ config: { homeAssistant: { url: base, token: 'tok' } }, wsBackoffMs: 20 });

    // Before the socket has authenticated, read() falls back to a direct request.
    haEntity.read('light.pushed', function (r1) {
      assert.strictEqual(r1.ok, true);
      assert.strictEqual(r1.state, 'on');
      waitFor(function () { return haEntity.status().wsConnected === true && subscriptions.length > 0; }, function () {
        assert.strictEqual(haEntity.status().updateMode, 'websocket', 'the socket is the default');
        assert.deepEqual(upgradePaths, ['/ha/api/websocket'], 'the socket keeps the URL\'s path');
        assert.deepEqual(lastSub().ids, ['light.pushed'], 'only the watched entity is subscribed to');
        assert.strictEqual(lastSub().platform, 'state');
        console.log('  ✓ the socket is on by default, at the URL\'s path, subscribed to the watched entities only');
        waitFor(function () { return pendingPing !== null; }, function () {
        // Held 40 ms, far longer than the local seed read, so a response
        // time of at least that has come from the ping.
        setTimeout(releasePong, 40);
        waitFor(function () { return haEntity.status().latencyMs >= 40; }, function () {
        console.log('  ✓ the response time comes from Home Assistant\'s ping');
        var beforeEvent = restHits;
        pushEvent('light.pushed', 'off');
        (function checkPushed() {
          haEntity.read('light.pushed', function (r2) {
            if (r2.state !== 'off') return setTimeout(checkPushed, 5);
            assert.strictEqual(restHits, beforeEvent, 'the pushed state came from the socket, not a fresh request');
            console.log('  ✓ a pushed change is served without a fresh request');

            // A second entity: subscribed to with the first, the old subscription dropped after.
            var firstSub = lastSub().id;
            haEntity.read('switch.other', function (r4) {
              assert.strictEqual(r4.state, 'off');
              waitFor(function () { return lastSub().ids.length === 2 && unsubscribed.indexOf(firstSub) !== -1; }, function () {
                assert.deepEqual(lastSub().ids, ['light.pushed', 'switch.other']);
                console.log('  ✓ a newly watched entity is subscribed to again with the others, the old subscription dropped');

                // A drop: light.pushed changes back while the socket is down.
                clientSocket.destroy();
                rest['light.pushed'] = 'on';
                waitFor(function () { return haEntity.status().wsConnected === false; }, function () {
                  var duringDrop = restHits;
                  haEntity.read('light.pushed', function (r3) {
                    assert.strictEqual(r3.state, 'on', 'REST answers while the socket is down');
                    assert.ok(restHits > duringDrop, 'read() asked Home Assistant directly while disconnected');
                    waitFor(function () { return haEntity.status().wsConnected === true && upgradePaths.length === 2; }, function () {
                      waitFor(function () { return lastSub().ids.length === 2 && subscriptions.length >= 3; }, function () {
                        var afterReconnect = restHits;
                        haEntity.read('light.pushed', function (r5) {
                          assert.strictEqual(r5.state, 'on', 'the state from before the drop is not served after it');
                          console.log('  ✓ a dropped socket reconnects, with REST answering meanwhile and nothing cached before it trusted after');
                          assert.ok(restHits >= afterReconnect);
                          haEntity.init({ config: {} });
                          // close() would wait on the server's side of the socket
                          // init() just dropped, which need not end before the
                          // loop drains.
                          httpServer.close();
                          done();
                        });
                      });
                    });
                  });
                });
              });
            });
          });
        })();
        });
        });
      });
    });
  });
}

// 18. A camera's HLS stream: asked for over the socket (camera/stream), its
// files relayed with the playlists' gzip undone, only the files Home
// Assistant names, and a refusal or no socket reported.
function testCameraHls(done) {
  var zlib = require('zlib');
  var refuse = false, seenQuery = '', clientSocket = null, gzipped = null;
  var PLAYLIST = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="avc1.64001f"\nplaylist.m3u8\n';
  var srv = http.createServer(function (req, res) {
    if (req.url === '/api/hls/abc123/master_playlist.m3u8') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Encoding': 'gzip' });
      return res.end(gzipped);
    }
    if (/^\/api\/hls\/abc123\/playlist\.m3u8/.test(req.url)) {
      seenQuery = req.url.split('?')[1] || '';
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n');
    }
    if (req.url === '/api/hls/abc123/segment/4.1.m4s') {
      res.writeHead(200, { 'Content-Type': 'video/iso.segment' });
      return res.end(new Buffer([1, 2, 3, 4]));
    }
    res.writeHead(404);
    res.end('');
  });
  srv.on('upgrade', function (req, socket) {
    var key = req.headers['sec-websocket-key'];
    var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    clientSocket = socket;
    var buffer = new Buffer(0);
    socket.write(wsServerFrame({ type: 'auth_required' }));
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        var decoded = wsServerDecodeNext(buffer);
        if (!decoded) break;
        buffer = decoded.rest;
        var message = decoded.message;
        if (!message) continue;
        if (message.type === 'auth') socket.write(wsServerFrame({ type: 'auth_ok' }));
        else if (message.type === 'camera/stream') {
          assert.strictEqual(message.entity_id, 'camera.front');
          assert.strictEqual(message.format, 'hls');
          socket.write(wsServerFrame(refuse
            ? { id: message.id, type: 'result', success: false, error: { code: 'home_assistant_error', message: 'camera.front does not support play stream service' } }
            : { id: message.id, type: 'result', success: true, result: { url: '/api/hls/abc123/master_playlist.m3u8' } }));
        }
      }
    });
    socket.on('error', function () {});
  });
  // The relay as the server's route uses it.
  var relay = http.createServer(function (req, res) {
    var parts = require('url').parse(req.url, true);
    haEntity.relayHls('/api/hls/abc123/', parts.pathname.slice(1), parts.query, req, res);
  });
  function fetch(path, cb) {
    http.get({ host: '127.0.0.1', port: relay.address().port, path: path }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { cb(res, Buffer.concat(chunks)); });
    });
  }
  // zlib.gzipSync is not in node 0.10.
  zlib.gzip(PLAYLIST, function (zerr, zipped) {
  gzipped = zipped;
  srv.listen(0, '127.0.0.1', function () {
    relay.listen(0, '127.0.0.1', function () {
      haEntity.init({ config: { homeAssistant: { url: 'http://127.0.0.1:' + srv.address().port, token: 'tok', updateMode: 'polling' } } });
      haEntity.cameraHls('camera.front', function (noSocket) {
        assert.ok(/no websocket/.test(noSocket), 'polling mode has no socket to ask on');
        haEntity.init({ config: { homeAssistant: { url: 'http://127.0.0.1:' + srv.address().port, token: 'tok' } }, wsBackoffMs: 20 });
        waitFor(function () { return haEntity.status().wsConnected === true; }, function () {
          haEntity.cameraHls('camera.front', function (err, folder) {
            assert.strictEqual(err, '');
            assert.strictEqual(folder, '/api/hls/abc123/');
            console.log('  ✓ a camera\'s HLS stream is asked for over the socket, its folder handed back');
            refuse = true;
            haEntity.cameraHls('camera.front', function (refused) {
              assert.ok(/does not support play stream/.test(refused));
              fetch('/master_playlist.m3u8', function (res1, body1) {
                assert.strictEqual(res1.statusCode, 200);
                assert.strictEqual(res1.headers['content-encoding'], undefined);
                assert.strictEqual(body1.toString(), PLAYLIST, 'the playlist arrives plain');
                fetch('/playlist.m3u8?_HLS_msn=4&_HLS_part=1&other=x', function (res2) {
                  assert.strictEqual(res2.statusCode, 200);
                  assert.strictEqual(seenQuery, '_HLS_msn=4&_HLS_part=1', 'only the low-latency directives go on');
                  fetch('/segment/4.1.m4s', function (res3, body3) {
                    assert.deepEqual(Array.prototype.slice.call(body3), [1, 2, 3, 4]);
                    fetch('/../states/sensor.x', function (res4) {
                      assert.strictEqual(res4.statusCode, 404, 'a file Home Assistant does not name is not asked for');
                      console.log('  ✓ the stream\'s files are relayed, the playlists unzipped, nothing else asked for');
                      haEntity.init({ config: {} });
                      if (clientSocket) clientSocket.destroy();
                      relay.close();
                      srv.close();
                      done();
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
  });
}

// A camera's WebRTC session over the socket: the offer's subscription hands
// on Home Assistant's session, answer and candidates; the TV's candidates and
// the client config go as commands; a closed socket ends the session.
function testCameraWebRtc(done) {
  var clientSocket = null, seen = [];
  var srv = http.createServer(function (req, res) { res.writeHead(404); res.end(''); });
  srv.on('upgrade', function (req, socket) {
    var key = req.headers['sec-websocket-key'];
    var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    clientSocket = socket;
    var buffer = new Buffer(0);
    socket.write(wsServerFrame({ type: 'auth_required' }));
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        var decoded = wsServerDecodeNext(buffer);
        if (!decoded) break;
        buffer = decoded.rest;
        var m = decoded.message;
        if (!m) continue;
        seen.push(m.type);
        if (m.type === 'auth') socket.write(wsServerFrame({ type: 'auth_ok' }));
        else if (m.type === 'camera/webrtc/get_client_config') {
          assert.strictEqual(m.entity_id, 'camera.ring');
          socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: { configuration: { iceServers: [{ urls: 'stun:stun.example:3478' }] } } }));
        } else if (m.type === 'camera/webrtc/offer') {
          assert.strictEqual(m.entity_id, 'camera.ring');
          assert.strictEqual(m.offer, 'v=0 offer');
          socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: null }));
          socket.write(wsServerFrame({ id: m.id, type: 'event', event: { type: 'session', session_id: 'S1' } }));
          socket.write(wsServerFrame({ id: m.id, type: 'event', event: { type: 'answer', answer: 'v=0 answer' } }));
          socket.write(wsServerFrame({ id: m.id, type: 'event', event: { type: 'candidate', candidate: { candidate: 'candidate:1 1 udp 1 10.0.0.1 5000 typ host', sdpMLineIndex: 0 } } }));
        } else if (m.type === 'camera/capabilities') {
          assert.strictEqual(m.entity_id, 'camera.ring');
          socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: { frontend_stream_types: ['hls', 'web_rtc', 7] } }));
        } else if (m.type === 'camera/webrtc/candidate') {
          assert.strictEqual(m.session_id, 'S1');
          assert.strictEqual(m.candidate.candidate, 'candidate:2');
          socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: null }));
        }
      }
    });
    socket.on('error', function () {});
  });
  srv.listen(0, '127.0.0.1', function () {
    haEntity.init({ config: { homeAssistant: { url: 'http://127.0.0.1:' + srv.address().port, token: 'tok', updateMode: 'polling' } } });
    var noSocket = [];
    haEntity.cameraWebRtc('camera.ring', 'v=0 offer', function (ev) { noSocket.push(ev); });
    assert.strictEqual(noSocket[0].type, 'error', 'no socket: an error at once');
    haEntity.init({ config: { homeAssistant: { url: 'http://127.0.0.1:' + srv.address().port, token: 'tok' } }, wsBackoffMs: 20 });
    waitFor(function () { return haEntity.status().wsConnected === true; }, function () {
      haEntity.cameraWebRtcConfig('camera.ring', function (err, config) {
        assert.strictEqual(err, '');
        assert.strictEqual(config.configuration.iceServers[0].urls, 'stun:stun.example:3478');
       haEntity.cameraStreamTypes('camera.ring', function (terr, types) {
        assert.strictEqual(terr, '');
        assert.deepEqual(types, ['hls', 'web_rtc'], 'the stream types the dashboard has, strings only');
        console.log('  ✓ a camera\'s stream types, as Home Assistant\'s dashboard reads them');
        var events = [];
        haEntity.cameraWebRtc('camera.ring', 'v=0 offer', function (ev) { events.push(ev); });
        waitFor(function () { return events.length === 3; }, function () {
          assert.deepEqual(events.map(function (e) { return e.type; }), ['session', 'answer', 'candidate']);
          assert.strictEqual(events[1].answer, 'v=0 answer');
          haEntity.cameraWebRtcCandidate('camera.ring', 'S1', { candidate: 'candidate:2', sdpMLineIndex: 0 }, function (cerr) {
            assert.strictEqual(cerr, '');
            console.log('  ✓ a camera\'s WebRTC session: config, offer, Home Assistant\'s answer and candidates, the TV\'s candidates');
            haEntity.init({ config: {} });
            waitFor(function () { return events.length === 4; }, function () {
              assert.strictEqual(events[3].type, 'closed', 'the socket closing ends the session');
              console.log('  ✓ the socket closing ends a WebRTC session');
              if (clientSocket) clientSocket.destroy();
              srv.close();
              done();
            });
          });
        });
       });
      });
    });
  });
}

// Home Assistant voice: one Assist run from speech. Audio sent before
// run-start is held and goes out after it, headed by the handler id, the
// empty frame ends the speech, and the pipeline's events are handed on.
function testAssistRun(done) {
  var clientSocket = null, binary = [], run = null, listed = false, pipelines = {}, spoken = [];
  var srv = http.createServer(function (req, res) {
    var body = '';
    req.on('data', function (c) { body += c; });
    req.on('end', function () {
      spoken.push({ url: req.method + ' ' + req.url, auth: req.headers.authorization, body: body && JSON.parse(body) });
      if (req.url === '/api/tts_get_url') return res.end(JSON.stringify({ url: 'http://elsewhere.invalid/api/tts_proxy/x.wav', path: '/api/tts_proxy/x.wav' }));
      if (req.url === '/api/tts_proxy/x.wav') return res.end('RIFF');
      res.writeHead(404);
      res.end('');
    });
  });
  srv.on('upgrade', function (req, socket) {
    var key = req.headers['sec-websocket-key'];
    var accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    clientSocket = socket;
    var buffer = new Buffer(0);
    socket.write(wsServerFrame({ type: 'auth_required' }));
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        var decoded = wsServerDecodeNext(buffer);
        if (!decoded) break;
        buffer = decoded.rest;
        if (decoded.opcode === 2) {
          binary.push(decoded.payload);
          // The empty frame: the speech is over, and Home Assistant answers.
          if (decoded.payload.length === 1) {
            socket.write(wsServerFrame({ id: run.id, type: 'event', event: { type: 'stt-end', data: { stt_output: { text: 'turn on the kitchen light' } } } }));
            socket.write(wsServerFrame({ id: run.id, type: 'event', event: { type: 'intent-end', data: { intent_output: { response: { speech: { plain: { speech: 'Turned on the light' } } } } } } }));
            socket.write(wsServerFrame({ id: run.id, type: 'event', event: { type: 'run-end', data: null } }));
          }
          continue;
        }
        var m = decoded.message;
        if (!m) continue;
        if (m.type === 'auth') socket.write(wsServerFrame({ type: 'auth_ok' }));
        else if (m.type === 'config/device_registry/list') {
          listed = true;
          socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: [
            { id: 'hue1', identifiers: [['hue', 'lg_tv']] }, { id: 'tv1', identifiers: [['mqtt', 'lg_tv']] }, { id: 'tv2', identifiers: [['mqtt', 'lg_tv_2']] }
          ] }));
        } else if (m.type === 'assist_pipeline/pipeline/list') socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: pipelines }));
        else if (m.type === 'assist_pipeline/run') {
          run = m;
          socket.write(wsServerFrame({ id: m.id, type: 'result', success: true, result: null }));
          socket.write(wsServerFrame({ id: m.id, type: 'event', event: { type: 'run-start', data: { pipeline: 'p1', runner_data: { stt_binary_handler_id: 7 } } } }));
        }
      }
    });
    socket.on('error', function () {});
  });
  srv.listen(0, '127.0.0.1', function () {
    haEntity.init({ config: { homeAssistant: { url: 'http://127.0.0.1:' + srv.address().port, token: 'tok', updateMode: 'polling' } } });
    var refused = [];
    haEntity.assistRun({}, function (ev) { refused.push(ev); });
    assert.strictEqual(refused[0].type, 'error', 'no socket: an error at once');
    haEntity.init({ config: { homeAssistant: { url: 'http://127.0.0.1:' + srv.address().port, token: 'tok' } }, wsBackoffMs: 20,
      tvMqttId: function () { return 'lg_tv'; } });
    waitFor(function () { return listed; }, function () {
     var confirmations = [];
     haEntity.lookupMqttDevice('lg_tv_2', function (id) { confirmations.push(id); });
     haEntity.lookupMqttDevice('lg_tv_3', function (id) { confirmations.push(id); });
     // Answered after the device lists, so those have been read.
     haEntity.assistPipelines(function () {
      assert.deepEqual(confirmations, ['tv2', ''], 'lookups distinguish another TV from a missing one');
      var events = [];
      var r = haEntity.assistRun({ sampleRate: 16000 }, function (ev) { events.push(ev); });
      var audio = new Buffer(20000);
      for (var i = 0; i < audio.length; i++) audio[i] = i % 251;
      r.audio(audio);
      r.end();
      waitFor(function () { return events.some(function (e) { return e.type === 'run-end'; }); }, function () {
        assert.strictEqual(run.start_stage, 'stt');
        assert.strictEqual(run.end_stage, 'intent');
        assert.strictEqual(run.device_id, 'tv1', 'the TV\'s MQTT device, for its area');
        assert.strictEqual(run.input.sample_rate, 16000);
        assert.strictEqual(run.input.no_vad, true, 'the release ends the speech, not a pause');
        assert.ok(binary.length >= 3, 'the audio in parts, then the end');
        binary.forEach(function (b) { assert.strictEqual(b[0], 7, 'each frame headed by the handler id'); });
        var sent = Buffer.concat(binary.slice(0, -1).map(function (b) { return b.slice(1); }));
        assert.ok(sent.equals ? sent.equals(audio) : sent.toString('hex') === audio.toString('hex'), 'the audio held until run-start, all of it, in order');
        assert.strictEqual(binary[binary.length - 1].length, 1, 'an empty frame ends the speech');
        assert.deepEqual(events.map(function (e) { return e.type; }), ['run-start', 'stt-end', 'intent-end', 'run-end']);
        console.log('  \u2713 Assist from speech: audio held until run-start, sent headed by the handler id, ended, and the events handed on');
        haEntity.ttsWav('Hello', '', function (none) {
          assert.deepEqual([none.ok, spoken.length], [false, 0], 'no speech without an assistant that has a voice');
          pipelines = { preferred_pipeline: 'p2', pipelines: [{ id: 'p1', tts_engine: 'tts.one' }, { id: 'p2', tts_engine: 'tts.two', tts_language: 'en-GB', tts_voice: 'alba' }] };
          haEntity.ttsWav('Hello', '', function (r1) {
            assert.ok(r1.ok && r1.body.toString() === 'RIFF', 'the speech comes back');
            assert.deepEqual(spoken, [
              { url: 'POST /api/tts_get_url', auth: 'Bearer tok', body: { engine_id: 'tts.two', message: 'Hello', language: 'en-GB',
                options: { preferred_format: 'wav', preferred_sample_rate: 24000, preferred_sample_channels: 1, preferred_sample_bytes: 2, voice: 'alba' } } },
              { url: 'GET /api/tts_proxy/x.wav', auth: 'Bearer tok', body: '' }
            ], 'made by the preferred assistant\'s voice, fetched from the address set here');
            haEntity.ttsWav('Hello', 'p1', function () {
              assert.strictEqual(spoken[2].body.engine_id, 'tts.one', 'or the chosen one\'s');
              console.log('  \u2713 a reply\'s words are spoken by the assistant\'s voice, as a 16-bit WAV');
              haEntity.init({ config: {} });
              if (clientSocket) clientSocket.destroy();
              srv.close();
              done();
            });
          });
        });
      });
     });
    });
  });
}

// 16. A subscription Home Assistant refuses leaves reads with REST, and is
// not asked for again on every read.
function testRefusedSubscription(done) {
  var subs = 0;
  var restHits = 0;
  var srv = http.createServer(function (req, res) {
    if (req.url === '/api/states/light.refused') {
      restHits++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ entity_id: 'light.refused', state: 'on', attributes: {} }));
    }
    res.writeHead(404);
    res.end('{}');
  });
  srv.on('upgrade', function (req, socket) {
    var accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    var buffer = new Buffer(0);
    socket.write(wsServerFrame({ type: 'auth_required' }));
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        var decoded = wsServerDecodeNext(buffer);
        if (!decoded) break;
        buffer = decoded.rest;
        var message = decoded.message;
        if (!message) continue;
        if (message.type === 'auth') socket.write(wsServerFrame({ type: 'auth_ok' }));
        else if (message.type === 'subscribe_trigger') {
          subs++;
          socket.write(wsServerFrame({ id: message.id, type: 'result', success: false, error: { code: 'unknown_command', message: 'Unknown command.' } }));
        }
      }
    });
    socket.on('error', function () {});
  });
  srv.listen(0, '127.0.0.1', function () {
    var base = 'http://127.0.0.1:' + srv.address().port;
    var logged = [];
    var origError = console.error;
    console.error = function (m) { logged.push(String(m)); };
    haEntity.init({ config: { homeAssistant: { url: base, token: 'tok' } }, wsBackoffMs: 20 });
    haEntity.read('light.refused', function () {
      waitFor(function () { return subs === 1; }, function () {
        haEntity.read('light.refused', function (r) {
          haEntity.read('light.refused', function () {
            setTimeout(function () {
              console.error = origError;
              assert.strictEqual(r.state, 'on');
              assert.strictEqual(subs, 1, 'not asked for again on each read');
              assert.ok(restHits >= 3, 'every read went to REST');
              assert.ok(logged.some(function (l) { return /refused the state subscription/.test(l); }), logged.join(' | '));
              console.log('  ✓ a refused subscription leaves reads with REST, asked for once');
              haEntity.init({ config: {} });
              srv.close();
              done();
            }, 400);
          });
        });
      });
    });
  });
}

// Non-admin tokens are refused subscribe_trigger with unauthorized; the
// socket falls back to subscribe_events (state_changed), keeps the cache
// live, pushes updates for watched entities only, and covers new watches
// without subscribing again.
function testNonAdminFallback(done) {
  var triggers = 0, eventSubs = 0, eventSubId = 0, wsSock = null;
  var restHits = { 'light.nonadmin': 0, 'sensor.extra': 0 };
  var srv = http.createServer(function (req, res) {
    if (req.url === '/api/states/light.nonadmin') {
      restHits['light.nonadmin']++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ entity_id: 'light.nonadmin', state: 'on', attributes: {}, last_updated: '2026-12-05T10:00:00Z' }));
    }
    if (req.url === '/api/states/sensor.extra') {
      restHits['sensor.extra']++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ entity_id: 'sensor.extra', state: '20', attributes: {}, last_updated: '2026-12-05T10:00:00Z' }));
    }
    res.writeHead(404);
    res.end('{}');
  });
  srv.on('upgrade', function (req, socket) {
    var accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    wsSock = socket;
    var buffer = new Buffer(0);
    socket.write(wsServerFrame({ type: 'auth_required' }));
    socket.on('data', function (chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        var decoded = wsServerDecodeNext(buffer);
        if (!decoded) break;
        buffer = decoded.rest;
        var message = decoded.message;
        if (!message) continue;
        if (message.type === 'auth') socket.write(wsServerFrame({ type: 'auth_ok' }));
        else if (message.type === 'subscribe_trigger') {
          triggers++;
          socket.write(wsServerFrame({ id: message.id, type: 'result', success: false, error: { code: 'unauthorized', message: 'Unauthorized' } }));
        } else if (message.type === 'subscribe_events' && message.event_type === 'state_changed') {
          eventSubs++;
          eventSubId = message.id;
          socket.write(wsServerFrame({ id: message.id, type: 'result', success: true }));
        }
      }
    });
    socket.on('error', function () {});
  });
  srv.listen(0, '127.0.0.1', function () {
    var base = 'http://127.0.0.1:' + srv.address().port;
    var errors = [];
    var origError = console.error;
    console.error = function (m) { errors.push(String(m)); };
    haEntity.init({ config: { homeAssistant: { url: base, token: 'tok' } }, wsBackoffMs: 20 });
    haEntity.read('light.nonadmin', function (first) {
      assert.strictEqual(first.state, 'on');
      waitFor(function () { return triggers === 1 && eventSubs === 1 && restHits['light.nonadmin'] >= 2; }, function () {
        var hitsAfterSeed = restHits['light.nonadmin'];
        wsSock.write(wsServerFrame({
          id: eventSubId,
          type: 'event',
          event: { event_type: 'state_changed', data: { entity_id: 'sensor.unwatched', new_state: { state: '99', attributes: {} } } }
        }));
        wsSock.write(wsServerFrame({
          id: eventSubId,
          type: 'event',
          event: { event_type: 'state_changed', data: { entity_id: 'light.nonadmin', new_state: { state: 'off', attributes: { brightness: 0 }, last_updated: '2026-12-05T10:01:00Z' } } }
        }));
        waitFor(function () {
          var liveState = '';
          haEntity.read('light.nonadmin', function (r) { liveState = r.state; });
          return liveState === 'off';
        }, function () {
          assert.strictEqual(restHits['light.nonadmin'], hitsAfterSeed, 'read served from cache after state_changed push');
          haEntity.read('sensor.extra', function (extraFirst) {
            assert.strictEqual(extraFirst.state, '20');
            waitFor(function () { return restHits['sensor.extra'] >= 2; }, function () {
              assert.strictEqual(triggers, 1, 'subscribe_trigger not retried after fallback');
              assert.strictEqual(eventSubs, 1, 'state_changed subscription reused for newly watched entities');
              wsSock.write(wsServerFrame({
                id: eventSubId,
                type: 'event',
                event: { event_type: 'state_changed', data: { entity_id: 'sensor.extra', new_state: { state: '25', attributes: {}, last_updated: '2026-12-05T10:02:00Z' } } }
              }));
              waitFor(function () {
                var extraLive = '';
                haEntity.read('sensor.extra', function (r) { extraLive = r.state; });
                return extraLive === '25';
              }, function () {
                console.error = origError;
                assert.strictEqual(errors.length, 0, 'no error logged on non-admin fallback: ' + errors.join(' | '));
                assert.strictEqual(restHits['sensor.extra'], 2, 'newly watched entity uses cache after fallback');
                console.log('  ✓ unauthorized subscribe_trigger falls back to state_changed events for non-admin tokens');
                haEntity.init({ config: {} });
                srv.close();
                done();
              });
            });
          });
        });
      });
    });
  });
}

server.listen(0, '127.0.0.1', function () {
  var base = 'http://127.0.0.1:' + server.address().port;

  function config(extra) {
    var ha = { url: base, token: 'tok', updateMode: 'polling' };
    for (var k in extra) ha[k] = extra[k];
    return { homeAssistant: ha };
  }

  // 1. The entity comes back as its state and attributes.
  haEntity.init({ config: config({}) });
  haEntity.read('sensor.outdoor_temperature', function (r) {
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.entity, 'sensor.outdoor_temperature');
    assert.strictEqual(r.state, '8.5');
    assert.strictEqual(r.attributes.unit_of_measurement, '\u00b0C');
    assert.strictEqual(r.updated, '2026-11-09T20:00:00+00:00');
    console.log('  \u2713 an entity comes back as its state and attributes');

    // 2. An entity Home Assistant does not have is not a zero.
    haEntity.read('sensor.missing', function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.ok(/404/.test(r2.error), r2.error);
      console.log('  \u2713 a missing entity says so, and is not read as a value');

      // 3. Anything that is not an entity id is refused before a request.
      var before = hits;
      haEntity.read('not-an-id', function (r3) {
        assert.strictEqual(r3.ok, false);
        assert.ok(/not an entity id/.test(r3.error), r3.error);
        assert.strictEqual(hits, before, 'nothing was asked of Home Assistant');
        console.log('  \u2713 an id that is not an entity id never reaches Home Assistant');

        // 4. A body that is not JSON, and one that is too large, are errors.
        haEntity.read('sensor.explosive', function (r4) {
          assert.strictEqual(r4.ok, false);
          assert.ok(/did not answer JSON/.test(r4.error), r4.error);
          haEntity.read('sensor.huge', function (r5) {
            assert.strictEqual(r5.ok, false);
            assert.ok(/more than/.test(r5.error), r5.error);
            console.log('  \u2713 bad JSON and an oversized answer are errors, not values');

            // 5. A refused token names the cause.
            haEntity.init({ config: config({ token: 'wrong' }) });
            haEntity.read('sensor.outdoor_temperature', function (r6) {
              assert.strictEqual(r6.ok, false);
              assert.ok(/refused the token/.test(r6.error), r6.error);
              assert.strictEqual(r6.error.indexOf('wrong'), -1, 'the token is never in an error');
              console.log('  \u2713 a refused token is reported without the token');

              // 6. A TV with no Home Assistant configured says so, and asks nothing.
              var quiet = hits;
              haEntity.init({ config: {} });
              haEntity.read('sensor.outdoor_temperature', function (r7) {
                assert.strictEqual(r7.ok, false);
                assert.ok(/not configured/.test(r7.error), r7.error);
                assert.strictEqual(hits, quiet, 'Home Assistant was not asked');
                console.log('  \u2713 an unconfigured TV asks nothing and says why');

                // 7. update() applies new credentials and test() checks /api/
                haEntity.update({ url: base, token: 'tok', updateMode: 'polling' });
                assert.strictEqual(haEntity.configured(), true);
                haEntity.test({}, function (r8) {
                  assert.strictEqual(r8.ok, true, r8.error);
                  assert.strictEqual(r8.message, 'API running.');
                  var savedStatus = haEntity.status().checkedAt;
                  haEntity.test({ url: base, token: 'bad' }, function (r9) {
                    assert.strictEqual(r9.ok, false);
                    assert.ok(/401/.test(r9.error), r9.error);
                    assert.strictEqual(haEntity.status().state, 'connected', 'a rejected draft token leaves the saved connection alone');
                    assert.strictEqual(haEntity.status().checkedAt, savedStatus);
                    haEntity.test({ url: 'ftp://bad', token: 'tok' }, function (r10) {
                      assert.strictEqual(r10.ok, false);
                      assert.ok(/http/.test(r10.error), r10.error);
                      console.log('  \u2713 update() and test() check /api/ with fallback to stored token');

                      // The saved token is never sent to an address other than the saved one.
                      var elsewhere = hits;
                      haEntity.test({ url: 'http://localhost:' + server.address().port }, function (rElse) {
                        assert.strictEqual(rElse.ok, false);
                        assert.ok(/Enter the token/.test(rElse.error), rElse.error);
                        assert.strictEqual(hits, elsewhere, 'nothing was sent to the other address');
                        haEntity.test({ url: base + '/' }, function (rSame) {
                          assert.strictEqual(rSame.ok, true, rSame.error);
                          console.log('  \u2713 the saved token goes only to the saved address');

                          // A character split across chunks still decodes.
                          haEntity.read('sensor.split', function (rSplit) {
                            assert.strictEqual(rSplit.ok, true, rSplit.error);
                            assert.strictEqual(rSplit.attributes.unit_of_measurement, '\u00b0C');
                            console.log('  \u2713 a character split across two chunks decodes whole');

                      // 8. list() returns sorted entities without live state values and updates status()
                      haEntity.list(function (r11) {
                        assert.strictEqual(r11.ok, true, r11.error);
                        assert.deepEqual(r11.entities, [
                          { id: 'light.porch', name: 'Porch', unit: '', unavailable: true, area: 'Garden' },
                          { id: 'lock.front_door', name: 'Front Door', unit: '', area: 'Hall' },
                          { id: 'sensor.watts', name: 'House Power', unit: 'W' }
                        ]);
                        assert.strictEqual(haEntity.status().state, 'connected');
                        console.log('  \u2713 list() returns sorted entity metadata without exposing state values');
                        console.log('  \u2713 list() gives each entity\'s area, and marks the unavailable ones');

                        // 9. enabled toggle disables HA API without dropping saved url/token
                        haEntity.update({ enabled: false });
                        assert.strictEqual(haEntity.configured(), false);
                        assert.strictEqual(haEntity.hasCredentials(), true);
                        assert.strictEqual(haEntity.status().state, 'disabled');
                        var beforeOff = hits;
                        haEntity.read('sensor.outdoor_temperature', function (rOff) {
                          assert.strictEqual(rOff.ok, false);
                          assert.strictEqual(hits, beforeOff, 'disabled HA API must not query HA');

                          haEntity.update({ enabled: true });
                          assert.strictEqual(haEntity.configured(), true);
                          assert.strictEqual(haEntity.status().state, 'unknown');
                          assert.strictEqual(haEntity.status().latencyMs, null, 'no response time before an answer');
                          assert.strictEqual(haEntity.status().lastReadMs, null, 'no read yet since the update');
                          haEntity.read('sensor.outdoor_temperature', function (rOn) {
                            assert.strictEqual(rOn.ok, true);
                            var onStatus = haEntity.status();
                            assert.strictEqual(onStatus.state, 'connected');
                            assert.ok(typeof onStatus.latencyMs === 'number' && onStatus.latencyMs >= 0, 'the read\'s response time');
                            assert.ok(typeof onStatus.lastReadMs === 'number' && onStatus.lastReadMs < 1000, 'a read just now');

                            // Missing single entity (404) does not poison connection health
                            haEntity.read('sensor.missing', function (r404) {
                              assert.strictEqual(r404.ok, false);
                              assert.strictEqual(haEntity.status().state, 'connected');
                              console.log('  \u2713 enabled toggle preserves credentials and status() tracks connectivity');
                              haEntity.update({ enabled: false });
                              assert.strictEqual(haEntity.status().latencyMs, null, 'switched off, no response time is shown');
                              console.log('  \u2713 status() carries the response time and the last read for the Connection box');

                              // readMany: every id read together, each failure under its own id.
                              haEntity.update({ enabled: true });
                              var beforeMany = hits;
                              haEntity.readMany(['sensor.outdoor_temperature', 'sensor.missing', 'sensor.explosive'], function (many) {
                                assert.strictEqual(many.ok, true);
                                assert.strictEqual(hits - beforeMany, 3, 'one request per id');
                                assert.deepEqual(Object.keys(many.entities), ['sensor.outdoor_temperature']);
                                assert.strictEqual(many.entities['sensor.outdoor_temperature'].state, '8.5');
                                assert.strictEqual(many.entities['sensor.outdoor_temperature'].attributes.unit_of_measurement, '\u00b0C');
                                assert.strictEqual(many.entities['sensor.outdoor_temperature'].updated, '2026-11-09T20:00:00+00:00');
                                assert.ok(/404/.test(many.errors['sensor.missing']), many.errors['sensor.missing']);
                                assert.ok(/did not answer JSON/.test(many.errors['sensor.explosive']), many.errors['sensor.explosive']);
                                haEntity.readMany([], function (none) {
                                  assert.deepEqual(none, { ok: true, entities: {}, errors: {} }, 'nothing asked, nothing read');
                                  var beforeOff = hits;
                                  haEntity.update({ enabled: false });
                                  haEntity.readMany(['sensor.outdoor_temperature'], function (off) {
                                    assert.deepEqual(off.entities, {});
                                    assert.ok(/not configured/.test(off.errors['sensor.outdoor_temperature']));
                                    assert.strictEqual(hits, beforeOff, 'switched off, Home Assistant is not asked');
                                    console.log('  \u2713 readMany reads every id together and reports each failure under its id');

                                    // HTTPS rejectUnauthorized and error hints.
                                    var realHttpsRequest = https.request;
                                    var httpsOpts = [];
                                    var nextHttpsErr = null;
                                    https.request = function (opts, cb) {
                                      httpsOpts.push(opts);
                                      var req = new EventEmitter();
                                      req.setTimeout = function () {};
                                      req.abort = function () {};
                                      req.end = function () {
                                        var errToEmit = nextHttpsErr;
                                        nextHttpsErr = null;
                                        process.nextTick(function () {
                                          if (errToEmit) return req.emit('error', errToEmit);
                                          var res = new EventEmitter();
                                          res.statusCode = 200;
                                          cb(res);
                                          res.emit('data', new Buffer(JSON.stringify({ message: 'API running.', state: '20', attributes: {} }), 'utf8'));
                                          res.emit('end');
                                        });
                                      };
                                      return req;
                                    };

                                    haEntity.init({ config: { homeAssistant: { url: 'https://ha.local:8123', token: 'tok', updateMode: 'polling' } } });
                                    haEntity.read('sensor.outdoor_temperature', function (h1) {
                                      assert.strictEqual(h1.ok, true);
                                      assert.strictEqual(httpsOpts[0].rejectUnauthorized, true, 'verify certificate defaults to true');
                                      if (tlsCurves) assert.strictEqual(httpsOpts[0].ecdhCurve, tlsCurves, 'the gated curve list is offered');
                                      else assert.strictEqual(httpsOpts[0].ecdhCurve, undefined, 'the node keeps its default curves');

                                      haEntity.update({ tlsRejectUnauthorized: false });
                                      haEntity.read('sensor.outdoor_temperature', function (h2) {
                                        assert.strictEqual(h2.ok, true);
                                        assert.strictEqual(httpsOpts[1].rejectUnauthorized, false, 'update disables verify certificate');

                                        haEntity.test({ tlsRejectUnauthorized: true }, function (h3) {
                                          assert.strictEqual(h3.ok, true);
                                          assert.strictEqual(httpsOpts[2].rejectUnauthorized, true, 'test overrides verify certificate on');

                                          var protoErr = new Error('write EPROTO A06DDEF7:error:0A00010B:SSL routines:ssl3_get_record:wrong version number:../openssl-3.0.9/ssl/record/ssl3_record.c:354:\n');
                                          protoErr.code = 'EPROTO';
                                          nextHttpsErr = protoErr;
                                          haEntity.test({ url: 'https://ha.local:8123', token: 'tok' }, function (hProto) {
                                            assert.strictEqual(hProto.ok, false);
                                            assert.strictEqual(hProto.error, 'Home Assistant is not using HTTPS on this address. Try http:// instead.');
                                            assert.strictEqual(hProto.error.indexOf('openssl'), -1);
                                            assert.strictEqual(hProto.error.indexOf('EPROTO'), -1);

                                            var sniErr = new Error('write EPROTO 4145365552:error:14077458:SSL routines:SSL23_GET_SERVER_HELLO:tlsv1 unrecognized name:s23_clnt.c:802:\n');
                                            sniErr.code = 'EPROTO';
                                            nextHttpsErr = sniErr;
                                            haEntity.test({ url: 'https://192.168.178.37:8123', token: 'tok' }, function (hSni) {
                                              assert.strictEqual(hSni.ok, false);
                                              assert.strictEqual(hSni.error, 'The HTTPS server rejected the hostname 192.168.178.37. Use the domain name on its certificate, or http:// on the local network.');
                                              assert.strictEqual(hSni.error.indexOf('s23_clnt'), -1);
                                              assert.strictEqual(hSni.error.indexOf('EPROTO'), -1);

                                              var tlsVerErr = new Error('write EPROTO B1234567:error:1407742E:SSL routines:SSL23_GET_SERVER_HELLO:tlsv1 alert protocol version:s23_clnt.c:802:\n');
                                              tlsVerErr.code = 'EPROTO';
                                              nextHttpsErr = tlsVerErr;
                                              haEntity.test({ url: 'https://ha.local:8123', token: 'tok' }, function (hTlsVer) {
                                                assert.strictEqual(hTlsVer.ok, false);
                                                assert.strictEqual(hTlsVer.error, 'Could not agree on an HTTPS protocol or cipher with ha.local. Try http:// on the local network, or allow TLS 1.2 on the proxy.');

                                                nextHttpsErr = new Error('socket hang up');
                                                haEntity.test({ url: 'https://ha.local:8123', token: 'tok' }, function (hHang) {
                                                  assert.strictEqual(hHang.ok, false);
                                                  assert.strictEqual(hHang.error, 'Home Assistant closed the HTTPS connection. If it is not using HTTPS, try http:// instead.');

                                                  var certErr = new Error('self signed certificate');
                                                  certErr.code = 'DEPTH_ZERO_SELF_SIGNED_CERT';
                                                  nextHttpsErr = certErr;
                                                  haEntity.test({ url: 'https://ha.local:8123', token: 'tok', tlsRejectUnauthorized: true }, function (hCertOn) {
                                                    assert.strictEqual(hCertOn.ok, false);
                                                    assert.strictEqual(hCertOn.error, 'Home Assistant\'s HTTPS certificate could not be verified. For a self-signed or LAN IP certificate, turn off Verify certificate.');

                                                    var certErrOff = new Error('self signed certificate');
                                                    certErrOff.code = 'DEPTH_ZERO_SELF_SIGNED_CERT';
                                                    nextHttpsErr = certErrOff;
                                                    haEntity.test({ url: 'https://ha.local:8123', token: 'tok', tlsRejectUnauthorized: false }, function (hCertOff) {
                                                      assert.strictEqual(hCertOff.ok, false);
                                                      assert.strictEqual(hCertOff.error, 'Home Assistant\'s HTTPS certificate was rejected.');

                                                      var dnsErr = new Error('getaddrinfo ENOTFOUND ha.local');
                                                      dnsErr.code = 'ENOTFOUND';
                                                      nextHttpsErr = dnsErr;
                                                      haEntity.test({ url: 'https://ha.local:8123', token: 'tok' }, function (hDns) {
                                                        assert.strictEqual(hDns.ok, false);
                                                        assert.strictEqual(hDns.error, 'Could not find ha.local on the network. Check the address.');

                                                        https.request = realHttpsRequest;
                                                        console.log('  \u2713 HTTPS passes rejectUnauthorized and turns socket/TLS errors into readable messages');
                                                        server.close(function () {
                                                          testPollingOnly(function () {
                                                            testWebSocket(function () {
                                                            testRefusedSubscription(function () {
                                                              testNonAdminFallback(function () {
                                                                testCameraHls(function () {
                                                                  testCameraWebRtc(function () {
                                                                    testAssistRun(function () {
                                                                      console.log('ALL test-haentity.js assertions passed!');
                                                                    });
                                                                  });
                                                                });
                                                              });
                                                            });
                                                          });
                                                          });
                                                        });
                                                      });
                                                    });
                                                  });
                                                });
                                              });
                                            });
                                          });
                                        });
                                      });
                                    });
                                  });
                                });
                              });
                            });
                          });
                        });
                      });
                          });
                        });
                      });
                    });
                  });
                });
              });
            });
          });
        });
      });
    });
  });
});
