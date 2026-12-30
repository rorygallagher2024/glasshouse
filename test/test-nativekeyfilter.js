/**
 * test/test-nativekeyfilter.js - Unit tests for lib/nativekeyfilter.js:
 * binary config encoding, content-hashed .so staging in keyFiltersCpp,
 * idempotent chain registration, hot-upgrade cleanup, AF_UNIX event packet
 * validation, passThrough bypass, fail-open empty config, and restore().
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var fs = require('fs');
var net = require('net');
var path = require('path');
var nkf = require('../server/lib/nativekeyfilter');
var util = require('../server/lib/util');
var waitFor = require('./wait-for').waitFor;

// Three setImmediate turns finish strictly after socket close/EOF processing.
function afterDefer(cb) {
  setImmediate(function () {
    setImmediate(function () {
      setImmediate(cb);
    });
  });
}

console.log('Running test-nativekeyfilter.js ...');

var dir = path.join('/tmp', 'gh-nkf-' + process.pid + '-' + Date.now());
fs.mkdirSync(dir);
var binPath = path.join(dir, 'libglasshouse-keys.so');
var cfgPath = path.join(dir, 'keyfilter.bin');
var sockPath = path.join(dir, 'kf.sock');
fs.writeFileSync(binPath, util.toBuffer('FAKE-SO-V1'));

var lgChain = [
  { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
  { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
];
var setCalls = [];
var events = [];

function luna(uri, params, cb) {
  if (uri === 'com.webos.service.config/getConfigs') {
    var configs = {};
    configs[nkf.CHAIN_KEY] = JSON.parse(JSON.stringify(lgChain));
    return cb({ returnValue: true, configs: configs });
  }
  if (uri === 'com.webos.service.config/setConfigs') {
    setCalls.push(JSON.parse(JSON.stringify(params.configs[nkf.CHAIN_KEY])));
    lgChain = JSON.parse(JSON.stringify(params.configs[nkf.CHAIN_KEY]));
    return cb({ returnValue: true });
  }
  throw new Error('Unexpected luna call: ' + uri);
}

function readCodes(p) {
  var buf = fs.readFileSync(p);
  assert.strictEqual(buf.readUInt32LE(0), nkf.KF_MAGIC);
  assert.strictEqual(buf.readUInt32LE(4), nkf.KF_VERSION);
  var count = buf.readUInt32LE(12);
  var codes = [];
  for (var i = 0; i < count; i++) codes.push(buf.readUInt32LE(nkf.KF_HEADER_SIZE + i * 4));
  return { nonce: buf.readUInt32LE(8), sock: buf.toString('utf8', 16, buf.indexOf ? buf.indexOf(0, 16) : 16 + sockPath.length), codes: codes };
}

function sendPacket(magic, nonce, code, ev, extra, cb) {
  var size = extra ? nkf.KF_EVENT_SIZE + extra : nkf.KF_EVENT_SIZE;
  var buf = util.allocBuffer(size);
  buf.fill(0);
  if (size >= 4) buf.writeUInt32LE(magic >>> 0, 0);
  if (size >= 8) buf.writeUInt32LE(nonce >>> 0, 4);
  if (size >= 12) buf.writeUInt32LE(code >>> 0, 8);
  if (size >= 16) buf.writeUInt32LE(ev >>> 0, 12);
  var ack = null;
  var closed = false;
  function finish() {
    if (closed) return;
    closed = true;
    cb(ack);
  }
  var c = net.connect(sockPath, function () {
    // Keep socket open while waiting for the 1-byte ACK (matches keyfilter.c).
    c.write(buf);
  });
  c.on('data', function (chunk) {
    if (chunk.length > 0 && ack === null) ack = chunk[0];
  });
  c.on('error', function () {});
  c.on('close', function () { setImmediate(finish); });
}

function cleanup(err) {
  nkf.stop();
  try {
    fs.readdirSync(dir).forEach(function (f) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} });
    fs.rmdirSync(dir);
  } catch (e) {}
  if (err) throw err;
  console.log('test-nativekeyfilter.js passed');
}

// 1. Default paths and encodeConfig binary layout
assert.strictEqual(nkf.DEFAULT_RUN_DIR, '/run/tvweb/keyfilter');
assert.strictEqual(nkf.DEFAULT_CONFIG_PATH, '/run/tvweb/keyfilter/config.bin');
assert.strictEqual(nkf.KF_ACK_ACCEPT, 0x41);
assert.strictEqual(nkf.KF_ACK_HOLD, 0x48);
assert.strictEqual(nkf.KF_ACK_NEXT, 0x4E);
var encoded = nkf.encodeConfig(0x12345678, '/run/tvweb/keyfilter/test.sock', [402, 362, 402, -1, 0, 1.5]);
assert.strictEqual(encoded.length, nkf.KF_HEADER_SIZE + 8);
assert.strictEqual(encoded.readUInt32LE(0), nkf.KF_MAGIC);
assert.strictEqual(encoded.readUInt32LE(4), nkf.KF_VERSION);
assert.strictEqual(encoded.readUInt32LE(8), 0x12345678);
assert.strictEqual(encoded.readUInt32LE(12), 2);
assert.strictEqual(encoded.toString('utf8', 16, 16 + '/run/tvweb/keyfilter/test.sock'.length), '/run/tvweb/keyfilter/test.sock');
assert.strictEqual(encoded[16 + '/run/tvweb/keyfilter/test.sock'.length], 0);
assert.strictEqual(encoded.readUInt32LE(80), 362);
assert.strictEqual(encoded.readUInt32LE(84), 402);
assert.throws(function () { nkf.encodeConfig(1, 'relative.sock', [362]); });
console.log('  ✓ default paths, encodeConfig layout and validation');

nkf.init({
  luna: luna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath,
  passMs: 40, onKey: function (code, ev) { events.push({ code: code, ev: ev }); }
});
assert.strictEqual(nkf.installed(), true);

// 2. setCodes stages hashed .so at index 0 and writes config atomically
nkf.setCodes([1037, 362], function (ok) {
  assert.strictEqual(ok, true);
  assert.strictEqual(setCalls.length, 1);
  assert.strictEqual(nkf.isOurs(lgChain[0]), true);
  assert.strictEqual(lgChain.length, 3);
  assert.strictEqual(nkf.inChain(lgChain), true);
  assert.strictEqual(nkf.holdsCode(362), true);
  assert.strictEqual(nkf.holdsCode(1038), false);
  assert.strictEqual(nkf.active(), true);
  var firstSo = lgChain[0].file;
  assert.ok(fs.existsSync(firstSo));
  var parsed = readCodes(cfgPath);
  assert.deepEqual(parsed.codes, [362, 1037]);
  assert.strictEqual(parsed.sock, sockPath);
  assert.strictEqual(fs.statSync(dir).mode & parseInt('777', 8), parseInt('700', 8), 'runtime dir is 0700');
  assert.strictEqual(fs.statSync(cfgPath).mode & parseInt('777', 8), parseInt('600', 8), 'config.bin is 0600');
  assert.strictEqual(fs.statSync(sockPath).mode & parseInt('777', 8), parseInt('600', 8), 'socket is 0600');
  console.log('  ✓ setCodes registers hashed .so at index 0, writes 0600 config in 0700 dir');

  // 3. Idempotent second setCodes with same .so does NOT call setConfigs again
  nkf.setCodes([362, 1037, 402], function (ok2) {
    assert.strictEqual(ok2, true);
    assert.strictEqual(setCalls.length, 1, 'no setConfigs when .so hash unchanged');
    assert.deepEqual(readCodes(cfgPath).codes, [362, 402, 1037]);
    console.log('  ✓ setCodes updates config without reloading unchanged .so');

    // 4. AF_UNIX SOCK_STREAM synchronous 1-byte ACK & validation (no EOF needed)
    sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 0, 0, function (ack0) {
      assert.strictEqual(ack0, nkf.KF_ACK_ACCEPT);
      sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 2, 0, function (ack1) {
        assert.strictEqual(ack1, nkf.KF_ACK_ACCEPT);
        sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 1, 0, function (ack2) {
          assert.strictEqual(ack2, nkf.KF_ACK_ACCEPT);
          // Unmapped code returns 'N' and does not dispatch
          sendPacket(nkf.KF_MAGIC, parsed.nonce, 1038, 0, 0, function (ackUnmapped) {
            assert.strictEqual(ackUnmapped, nkf.KF_ACK_NEXT);
            // Invalid packets: bad magic, wrong nonce, bad ev, oversized close with no 'A'
            sendPacket(0x11111111, parsed.nonce, 1037, 0, 0, function (ackBadMagic) {
              assert.notStrictEqual(ackBadMagic, nkf.KF_ACK_ACCEPT);
              sendPacket(nkf.KF_MAGIC, (parsed.nonce + 1) >>> 0, 1037, 0, 0, function (ackBadNonce) {
                assert.notStrictEqual(ackBadNonce, nkf.KF_ACK_ACCEPT);
                sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 9, 0, function (ackBadEv) {
                  assert.notStrictEqual(ackBadEv, nkf.KF_ACK_ACCEPT);
                  sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 0, 4, function (ackOver) {
                    assert.notStrictEqual(ackOver, nkf.KF_ACK_ACCEPT);
                    assert.deepEqual(events, [
                      { code: 1037, ev: 0 },
                      { code: 1037, ev: 2 },
                      { code: 1037, ev: 1 }
                    ]);
                    // Deterministic EPIPE guard: failed ACK write must not fire onKeyFn
                    var origWrite = net.Socket.prototype.write;
                    var epipeHit = false;
                    net.Socket.prototype.write = function (data, enc, wcb) {
                      if (data && data.length === 1 && data[0] === nkf.KF_ACK_ACCEPT) {
                        epipeHit = true;
                        var err = new Error('write EPIPE');
                        err.code = 'EPIPE';
                        var fn = typeof enc === 'function' ? enc : wcb;
                        if (typeof fn === 'function') process.nextTick(function () { fn(err); });
                        return false;
                      }
                      return origWrite.apply(this, arguments);
                    };
                    sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 0, 0, function () {
                      net.Socket.prototype.write = origWrite;
                      assert.strictEqual(epipeHit, true, 'EPIPE write path exercised');
                      assert.strictEqual(events.length, 3, 'event dropped when ACK write fails with EPIPE');
                      console.log('  ✓ AF_UNIX listener replies with A/N without EOF, rejects invalid packets, and drops EPIPE events');

                      // 5. Hot-upgrade replaces .so hash at index 0 and deletes old copy
                      fs.writeFileSync(binPath, util.toBuffer('FAKE-SO-V2'));
                      nkf.setCodes([362, 402, 1037], function (ok3) {
                        assert.strictEqual(ok3, true);
                        assert.strictEqual(setCalls.length, 2);
                        assert.notStrictEqual(lgChain[0].file, firstSo);
                        assert.strictEqual(fs.existsSync(firstSo), false, 'old runtime .so removed');
                        assert.strictEqual(fs.existsSync(lgChain[0].file), true);
                        assert.strictEqual(lgChain.length, 3, 'no duplicate entries in chain');
                        console.log('  ✓ hot-upgrade swaps runtime .so and removes old copy');

                        // 6. passThrough omits code temporarily, returns 'N' if seen during bypass, then restores it
                        var injected = false;
                        var bypassChecked = false;
                        nkf.passThrough(362, function (done) {
                          injected = true;
                          assert.deepEqual(readCodes(cfgPath).codes, [402, 1037], '362 omitted during passThrough');
                          sendPacket(nkf.KF_MAGIC, parsed.nonce, 362, 0, 0, function (ackBypass) {
                            assert.strictEqual(ackBypass, nkf.KF_ACK_NEXT, 'bypassed code returns N');
                            assert.strictEqual(events.length, 3, 'bypassed code not dispatched');
                            bypassChecked = true;
                            done(true);
                          });
                        }, function (ptOk) {
                          assert.strictEqual(ptOk, true);
                          assert.strictEqual(injected, true);
                          assert.strictEqual(bypassChecked, true);
                          waitFor(function () { return readCodes(cfgPath).codes.indexOf(362) !== -1; }, function () {
                            assert.deepEqual(readCodes(cfgPath).codes, [362, 402, 1037], '362 restored after passMs');
                            console.log('  ✓ passThrough temporarily bypasses a single code and replies N');

                              // 7. setCodes([]) unlinks config and stops server (fail-open)
                              nkf.setCodes([], function (ok4) {
                                assert.strictEqual(ok4, true);
                                assert.strictEqual(fs.existsSync(cfgPath), false);
                                assert.strictEqual(fs.existsSync(sockPath), false);
                                assert.strictEqual(nkf.active(), false);
                                console.log('  ✓ setCodes([]) clears config and stops socket server');

                                // 8. restore() strips chain entry and deletes runtime .so copies
                                nkf.restore(function (ok5) {
                                  assert.strictEqual(ok5, true);
                                  assert.strictEqual(nkf.inChain(lgChain), false);
                                  assert.strictEqual(lgChain.length, 2);
                                  assert.strictEqual(nkf.hasRuntimeFiles(), false);

                                  // 9. Concurrent setCodes calls coalesce into one getConfigs/setConfigs
                                  var asyncGets = 0;
                                  var asyncSets = 0;
                                  function asyncLuna(uri, params, cb) {
                                    if (uri === 'com.webos.service.config/getConfigs') {
                                      asyncGets++;
                                      var configs = {};
                                      configs[nkf.CHAIN_KEY] = JSON.parse(JSON.stringify(lgChain));
                                      return setTimeout(function () {
                                        cb({ returnValue: true, configs: configs });
                                      }, 15);
                                    }
                                    if (uri === 'com.webos.service.config/setConfigs') {
                                      asyncSets++;
                                      lgChain = JSON.parse(JSON.stringify(params.configs[nkf.CHAIN_KEY]));
                                      return setTimeout(function () {
                                        cb({ returnValue: true });
                                      }, 15);
                                    }
                                    throw new Error('Unexpected luna call: ' + uri);
                                  }
                                  nkf.init({
                                    luna: asyncLuna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath,
                                    passMs: 40
                                  });
                                  var results = [];
                                  function onCoalesced(ok) {
                                    results.push(ok);
                                    if (results.length < 2) return;
                                    assert.deepEqual(results, [true, true]);
                                    assert.strictEqual(asyncGets, 1, 'only one getConfigs for concurrent setCodes');
                                    assert.strictEqual(asyncSets, 1, 'only one setConfigs for concurrent setCodes');
                                    assert.strictEqual(nkf.active(), true);
                                    assert.deepEqual(readCodes(cfgPath).codes, [362, 1037]);
                                    console.log('  ✓ concurrent setCodes calls coalesce into a single chain update');

                                    // 10. Held-socket press/release ('H' -> 'A'), orphan release ('N'), and onCancel
                                    var hEvents = [];
                                    var hCancels = [];
                                    nkf.init({
                                      luna: luna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath,
                                      passMs: 40,
                                      needsRelease: function (code) { return code === 362; },
                                      onKey: function (code, ev) { hEvents.push({ code: code, ev: ev }); },
                                      onCancel: function (code, st) { hCancels.push({ code: code, cancelled: !!(st && st.cancelled) }); }
                                    });
                                    nkf.setCodes([362, 1037], function (ok6) {
                                      assert.strictEqual(ok6, true);
                                      var hNonce = readCodes(cfgPath).nonce;
                                      // Orphan ev=1 on fresh socket for release-tracked code returns 'N'
                                      sendPacket(nkf.KF_MAGIC, hNonce, 362, 1, 0, function (ackOrphan) {
                                        assert.strictEqual(ackOrphan, nkf.KF_ACK_NEXT, 'orphan release returns N');
                                        assert.deepEqual(hEvents, []);
                                        // Press returns 'H', keeps socket open, matching release returns 'A'
                                        var pkt0 = util.allocBuffer(nkf.KF_EVENT_SIZE);
                                        pkt0.writeUInt32LE(nkf.KF_MAGIC, 0); pkt0.writeUInt32LE(hNonce, 4); pkt0.writeUInt32LE(362, 8); pkt0.writeUInt32LE(0, 12);
                                        var pkt1 = util.allocBuffer(nkf.KF_EVENT_SIZE);
                                        pkt1.writeUInt32LE(nkf.KF_MAGIC, 0); pkt1.writeUInt32LE(hNonce, 4); pkt1.writeUInt32LE(362, 8); pkt1.writeUInt32LE(1, 12);
                                        var hc = net.connect(sockPath, function () { hc.write(pkt0); });
                                        var stage = 0;
                                        var hAck = null;
                                        var rAck = null;
                                        hc.on('data', function (chunk) {
                                          if (stage === 0) {
                                            hAck = chunk[0];
                                            assert.strictEqual(hAck, nkf.KF_ACK_HOLD, 'tracked press returns H');
                                            stage = 1;
                                            hc.write(pkt1);
                                          } else {
                                            rAck = chunk[0];
                                          }
                                        });
                                        hc.on('close', function () {
                                          assert.strictEqual(rAck, nkf.KF_ACK_ACCEPT, 'held release returns A');
                                          assert.deepEqual(hEvents, [{ code: 362, ev: 0 }, { code: 362, ev: 1 }]);
                                          assert.deepEqual(hCancels, [], 'clean release does not cancel');

                                          // Unexpected close before release triggers onCancel
                                          var hc2 = net.connect(sockPath, function () { hc2.write(pkt0); });
                                          hc2.on('data', function (chunk) {
                                            assert.strictEqual(chunk[0], nkf.KF_ACK_HOLD);
                                            waitFor(function () { return hEvents.length === 3; }, function () {
                                              hc2.destroy();
                                            }, 'hc2 press dispatched');
                                          });
                                          hc2.on('close', function () {
                                            waitFor(function () { return hCancels.length === 1; }, function () {
                                              assert.strictEqual(hCancels.length, 1, 'dropped held socket cancels press');
                                              assert.strictEqual(hCancels[0].code, 362);
                                              assert.strictEqual(hCancels[0].cancelled, true);

                                              // A failed release ACK write must cancel the already-dispatched press.
                                              var origReleaseWrite = net.Socket.prototype.write;
                                              var failedReleaseAck = false;
                                              net.Socket.prototype.write = function (data, enc, wcb) {
                                                if (data && data.length === 1 && data[0] === nkf.KF_ACK_ACCEPT) {
                                                  failedReleaseAck = true;
                                                  var err = new Error('write EPIPE');
                                                  err.code = 'EPIPE';
                                                  var fn = typeof enc === 'function' ? enc : wcb;
                                                  if (typeof fn === 'function') process.nextTick(function () { fn(err); });
                                                  return false;
                                                }
                                                return origReleaseWrite.apply(this, arguments);
                                              };
                                              var hcFailedRelease = net.connect(sockPath, function () { hcFailedRelease.write(pkt0); });
                                              hcFailedRelease.on('data', function (chunk) {
                                                assert.strictEqual(chunk[0], nkf.KF_ACK_HOLD);
                                                waitFor(function () { return hEvents.length === 4; }, function () {
                                                  hcFailedRelease.write(pkt1);
                                                }, 'hcFailedRelease press dispatched');
                                              });
                                              hcFailedRelease.on('close', function () {
                                                net.Socket.prototype.write = origReleaseWrite;
                                                waitFor(function () { return hCancels.length === 2; }, function () {
                                                  assert.strictEqual(failedReleaseAck, true, 'failed release ACK write was exercised');
                                                  assert.strictEqual(hEvents.length, 4, 'failed release is not dispatched');
                                                  assert.deepEqual(hEvents[3], { code: 362, ev: 0 });
                                                  assert.strictEqual(hEvents.filter(function (event) { return event.ev === 1; }).length, 1, 'failed release event is not dispatched');
                                                  assert.strictEqual(hCancels.length, 2, 'close cancels press after failed release ACK');
                                                  assert.strictEqual(hCancels[1].code, 362);
                                                  assert.strictEqual(hCancels[1].cancelled, true);

                                                  // Malformed follow-up (wrong code) destroys socket and triggers onCancel
                                                  var pktBad = util.allocBuffer(nkf.KF_EVENT_SIZE);
                                                  pktBad.writeUInt32LE(nkf.KF_MAGIC, 0); pktBad.writeUInt32LE(hNonce, 4); pktBad.writeUInt32LE(1037, 8); pktBad.writeUInt32LE(1, 12);
                                                  var hc3 = net.connect(sockPath, function () { hc3.write(pkt0); });
                                                  var gotBadAck = false;
                                                  hc3.on('data', function (chunk) {
                                                    if (!gotBadAck) {
                                                      gotBadAck = true;
                                                      assert.strictEqual(chunk[0], nkf.KF_ACK_HOLD);
                                                      waitFor(function () { return hEvents.length === 5; }, function () {
                                                        hc3.write(pktBad);
                                                      }, 'hc3 press dispatched');
                                                    } else {
                                                      assert.fail('must not ACK mismatched follow-up');
                                                    }
                                                  });
                                                  hc3.on('close', function () {
                                                    waitFor(function () { return hCancels.length === 3; }, function () {
                                                      assert.strictEqual(hCancels.length, 3, 'mismatched follow-up cancels press');
                                                      console.log('  ✓ held-socket press/release (H -> A), orphan release (N), and onCancel work');

                                                      // 11. passThrough keeps bypass active until async injectFn finishes + passMs
                                                      nkf.passThrough(362, function (done) {
                                                        setTimeout(function () {
                                                          assert.deepEqual(readCodes(cfgPath).codes, [1037], 'still bypassed before injectFn completes');
                                                          done(true);
                                                        }, 55);
                                                      }, function (ptAsyncOk) {
                                                        assert.strictEqual(ptAsyncOk, true);
                                                        assert.deepEqual(readCodes(cfgPath).codes, [1037], 'still bypassed immediately after injectFn');
                                                        waitFor(function () { return readCodes(cfgPath).codes.indexOf(362) !== -1; }, function () {
                                                          assert.deepEqual(readCodes(cfgPath).codes, [362, 1037], 'restored after injectFn + passMs');

                                                          // 12. restore() serializes behind in-flight chain update without leaving .so in chain
                                                          var raceChain = [
                                                            { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
                                                            { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
                                                          ];
                                                          var raceSetCount = 0;
                                                          var onRaceSetConfigs = null;
                                                          function raceLuna(uri, params, cb) {
                                                            if (uri === 'com.webos.service.config/getConfigs') {
                                                              var configs = {};
                                                              configs[nkf.CHAIN_KEY] = JSON.parse(JSON.stringify(raceChain));
                                                              return setTimeout(function () { cb({ returnValue: true, configs: configs }); }, 20);
                                                            }
                                                            if (uri === 'com.webos.service.config/setConfigs') {
                                                              raceSetCount++;
                                                              if (onRaceSetConfigs) {
                                                                var hook = onRaceSetConfigs;
                                                                onRaceSetConfigs = null;
                                                                setImmediate(hook);
                                                              }
                                                              return setTimeout(function () {
                                                                raceChain = JSON.parse(JSON.stringify(params.configs[nkf.CHAIN_KEY]));
                                                                cb({ returnValue: true });
                                                              }, 25);
                                                            }
                                                            throw new Error('Unexpected luna call: ' + uri);
                                                          }
                                                          nkf.init({ luna: raceLuna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath, passMs: 40 });
                                                          var setDone = false;
                                                          var restoreDone = false;
                                                          function checkRaceDone() {
                                                            if (!setDone || !restoreDone) return;
                                                            assert.strictEqual(nkf.inChain(raceChain), false, 'restore after in-flight setCodes leaves chain clean');
                                                            assert.strictEqual(nkf.hasRuntimeFiles(), false, 'restore removes runtime .so');
                                                            assert.strictEqual(nkf.active(), false);

                                                            // 13. setCodes([]) before listen completes cancels pending server cleanly
                                                            nkf.init({ luna: luna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath, passMs: 40 });
                                                            var abortedOk = null;
                                                            nkf.setCodes([362], function (okAbort) { abortedOk = okAbort; });
                                                            nkf.setCodes([], function (okClear) {
                                                              assert.strictEqual(okClear, true);
                                                              afterDefer(function () {
                                                                waitFor(function () { return abortedOk === false; }, function () {
                                                                assert.strictEqual(abortedOk, false, 'aborted startServer resolves false');
                                                                assert.strictEqual(nkf.active(), false, 'server stays stopped after abort before listening');
                                                                assert.strictEqual(fs.existsSync(sockPath), false, 'socket unlinked after abort');

                                                                // 14. setCodes -> restore -> setCodes with same .so during in-flight ensure ends active in chain
                                                                raceChain = [
                                                                  { handler: 'handleKeyBlockByApp', file: '/usr/lib/libpreProcess.so' },
                                                                  { handler: 'handleHotkeys', file: '/usr/lib/libappLaunch.so' }
                                                                ];
                                                                nkf.init({ luna: raceLuna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath, passMs: 40 });
                                                                var s1Done = false, r1Done = false, s2Done = false;
                                                                function checkReEnableDone() {
                                                                  if (!s1Done || !r1Done || !s2Done) return;
                                                                  assert.strictEqual(nkf.inChain(raceChain), true, 're-enable after queued restore stays in chain');
                                                                  assert.strictEqual(nkf.active(), true, 're-enable after queued restore is active');

                                                                  // 15. Peer closing before ACK_HOLD write callback finishes must not dispatch hold press
                                                                  var lateEvents = [];
                                                                  nkf.init({
                                                                    luna: luna, stateDir: dir, binPath: binPath, configPath: cfgPath, sockPath: sockPath, passMs: 40,
                                                                    needsRelease: function (code) { return code === 362; },
                                                                    onKey: function (code, ev) { lateEvents.push({ code: code, ev: ev }); }
                                                                  });
                                                                  nkf.setCodes([362], function (ok15) {
                                                                    assert.strictEqual(ok15, true);
                                                                    var n15 = readCodes(cfgPath).nonce;
                                                                    var p15 = util.allocBuffer(nkf.KF_EVENT_SIZE);
                                                                    p15.writeUInt32LE(nkf.KF_MAGIC, 0); p15.writeUInt32LE(n15, 4); p15.writeUInt32LE(362, 8); p15.writeUInt32LE(0, 12);
                                                                    var origHoldWrite = net.Socket.prototype.write;
                                                                    var releaseHoldWrite = null;
                                                                    net.Socket.prototype.write = function (data, enc, wcb) {
                                                                      if (data && data.length === 1 && data[0] === nkf.KF_ACK_HOLD) {
                                                                        var fn = typeof enc === 'function' ? enc : wcb;
                                                                        if (typeof fn === 'function') releaseHoldWrite = fn;
                                                                        return true;
                                                                      }
                                                                      return origHoldWrite.apply(this, arguments);
                                                                    };
                                                                    var c15 = net.connect(sockPath, function () {
                                                                      c15.write(p15);
                                                                    });
                                                                    c15.on('error', function () {});
                                                                    waitFor(function () { return !!releaseHoldWrite; }, function () {
                                                                      c15.once('close', function () {
                                                                        afterDefer(function () {
                                                                          var finishHoldWrite = releaseHoldWrite;
                                                                          releaseHoldWrite = null;
                                                                          net.Socket.prototype.write = origHoldWrite;
                                                                          finishHoldWrite(null);
                                                                          afterDefer(function () {
                                                                            assert.deepEqual(lateEvents, [], 'closed peer before ACK_HOLD callback must not dispatch press');
                                                                            console.log('  ✓ passThrough async timing, restore/re-enable serialization, pre-listen abort, and pre-dispatch close guard work');
                                                                            cleanup();
                                                                          });
                                                                        });
                                                                      });
                                                                      c15.destroy();
                                                                    }, 'ACK_HOLD write intercepted');
                                                                  });
                                                                }
                                                                onRaceSetConfigs = function () {
                                                                  nkf.restore(function (okR1) {
                                                                    assert.strictEqual(okR1, true);
                                                                    r1Done = true;
                                                                    checkReEnableDone();
                                                                  });
                                                                  nkf.setCodes([362], function (okS2) {
                                                                    assert.strictEqual(okS2, true);
                                                                    s2Done = true;
                                                                    checkReEnableDone();
                                                                  });
                                                                };
                                                                nkf.setCodes([362], function () { s1Done = true; checkReEnableDone(); });
                                                                }, 'aborted startServer');
                                                              });
                                                            });
                                                          }
                                                          onRaceSetConfigs = function () {
                                                            assert.strictEqual(raceSetCount, 1, 'setConfigs is in flight when restore starts');
                                                            nkf.restore(function (okRest) {
                                                              assert.strictEqual(okRest, true);
                                                              restoreDone = true;
                                                              checkRaceDone();
                                                            });
                                                          };
                                                          nkf.setCodes([362], function () { setDone = true; checkRaceDone(); });
                                                        }, '362 restored after async passThrough');
                                                      });
                                                    }, 'hc3 onCancel');
                                                  });
                                                }, 'hcFailedRelease onCancel');
                                              });
                                            }, 'hc2 onCancel');
                                          });
                                        });
                                      });
                                    });
                                  }
                                  nkf.setCodes([362], onCoalesced);
                                  nkf.setCodes([362, 1037], onCoalesced);
                                });
                              });
                            }, '362 restored after passMs');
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
