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
  var c = net.connect(sockPath, function () {
    c.end(buf);
  });
  c.on('error', function () {});
  c.on('close', function () { setTimeout(cb, 20); });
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

// 1. encodeConfig binary layout
var encoded = nkf.encodeConfig(0x12345678, '/tmp/test.sock', [402, 362, 402, -1, 0, 1.5]);
assert.strictEqual(encoded.length, nkf.KF_HEADER_SIZE + 8);
assert.strictEqual(encoded.readUInt32LE(0), nkf.KF_MAGIC);
assert.strictEqual(encoded.readUInt32LE(4), nkf.KF_VERSION);
assert.strictEqual(encoded.readUInt32LE(8), 0x12345678);
assert.strictEqual(encoded.readUInt32LE(12), 2);
assert.strictEqual(encoded.toString('utf8', 16, 16 + '/tmp/test.sock'.length), '/tmp/test.sock');
assert.strictEqual(encoded[16 + '/tmp/test.sock'.length], 0);
assert.strictEqual(encoded.readUInt32LE(80), 362);
assert.strictEqual(encoded.readUInt32LE(84), 402);
assert.throws(function () { nkf.encodeConfig(1, 'relative.sock', [362]); });
console.log('  ✓ encodeConfig layout and validation');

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
  console.log('  ✓ setCodes registers hashed .so at index 0 and writes binary config');

  // 3. Idempotent second setCodes with same .so does NOT call setConfigs again
  nkf.setCodes([362, 1037, 402], function (ok2) {
    assert.strictEqual(ok2, true);
    assert.strictEqual(setCalls.length, 1, 'no setConfigs when .so hash unchanged');
    assert.deepEqual(readCodes(cfgPath).codes, [362, 402, 1037]);
    console.log('  ✓ setCodes updates config without reloading unchanged .so');

    // 4. AF_UNIX SOCK_STREAM delivery & validation
    sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 0, 0, function () {
      sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 2, 0, function () {
        sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 1, 0, function () {
          // Invalid packets: bad magic, wrong nonce, bad ev, oversized
          sendPacket(0x11111111, parsed.nonce, 1037, 0, 0, function () {
            sendPacket(nkf.KF_MAGIC, (parsed.nonce + 1) >>> 0, 1037, 0, 0, function () {
              sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 9, 0, function () {
                sendPacket(nkf.KF_MAGIC, parsed.nonce, 1037, 0, 4, function () {
                  assert.deepEqual(events, [
                    { code: 1037, ev: 0 },
                    { code: 1037, ev: 2 },
                    { code: 1037, ev: 1 }
                  ]);
                  console.log('  ✓ AF_UNIX listener delivers valid events and drops invalid ones');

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

                    // 6. passThrough omits code temporarily then restores it
                    var injected = false;
                    nkf.passThrough(362, function (done) {
                      injected = true;
                      assert.deepEqual(readCodes(cfgPath).codes, [402, 1037], '362 omitted during passThrough');
                      done(true);
                    }, function (ptOk) {
                      assert.strictEqual(ptOk, true);
                      assert.strictEqual(injected, true);
                      setTimeout(function () {
                        assert.deepEqual(readCodes(cfgPath).codes, [362, 402, 1037], '362 restored after passMs');
                        console.log('  ✓ passThrough temporarily bypasses a single code');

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
                              cleanup();
                            }
                            nkf.setCodes([362], onCoalesced);
                            nkf.setCodes([362, 1037], onCoalesced);
                          });
                        });
                      }, 70);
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
