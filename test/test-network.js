'use strict';
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var fs = require('fs');
var os = require('os');
var path = require('path');
var util = require('../server/lib/util');
var allocBuffer = util.allocBuffer;
var toBuffer = util.toBuffer;
var network = require('../server/lib/network');
var routes = require('../server/lib/routes');

function assertStrictArrayEqual(actual, expected) {
  assert.strictEqual(Array.isArray(actual), true, 'expected array');
  assert.strictEqual(actual.length, expected.length, 'array length mismatch: ' + actual.length + ' !== ' + expected.length);
  for (var i = 0; i < expected.length; i++) {
    assert.strictEqual(actual[i], expected[i], 'element mismatch at index ' + i);
  }
}

function makeTempDir(prefix) {
  var base = path.join(os.tmpdir(), prefix);
  if (typeof fs.mkdtempSync === 'function') return fs.mkdtempSync(base);
  var dir = base + process.pid + '-' + Date.now() + '-' + Math.floor(Math.random() * 100000);
  fs.mkdirSync(dir);
  return dir;
}

var passed = 0;
var failed = 0;
var queue = [];

function test(name, fn) {
  queue.push({ name: name, fn: fn });
}

function runNext() {
  if (!queue.length) {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
  }
  var t = queue.shift();
  var done = false;
  function finish(err) {
    if (done) return;
    done = true;
    if (err) {
      failed++;
      console.error('FAIL: ' + t.name);
      console.error('  ' + (err.stack || err.message || err));
    } else {
      passed++;
      console.log('PASS: ' + t.name);
    }
    setImmediate(runNext);
  }
  try {
    if (t.fn.length > 0) {
      t.fn(finish);
    } else {
      t.fn();
      finish();
    }
  } catch (e) {
    finish(e);
  }
}

function makeConnmanReply(opts) {
  opts = opts || {};
  var props = {
    Type: { data: opts.type || 'wifi' },
    Name: { data: opts.name || 'HomeNet' },
    State: { data: opts.state || 'online' },
    Ethernet: { data: { Interface: { data: opts.iface || 'wlan0' } } }
  };
  if (opts.nameservers !== undefined) {
    props.Nameservers = { data: opts.nameservers };
  }
  if (opts.nameserversConfig !== undefined) {
    props['Nameservers.Configuration'] = { data: opts.nameserversConfig };
  }
  var path = opts.path || '/net/connman/service/wifi_test_managed_psk';
  return JSON.stringify({ data: [[[path, props]]] });
}

function makeCmReply(opts) {
  opts = opts || {};
  if (opts.disconnected) {
    return { returnValue: true, isInternetConnectionAvailable: false, wired: { state: 'disconnected' }, wifi: { state: 'disconnected' } };
  }
  var block = {
    state: 'connected',
    interfaceName: opts.iface || 'wlan0',
    method: opts.method || 'dhcp',
    ipAddress: opts.ip || '192.168.1.50'
  };
  if (opts.ssid !== null) block.ssid = opts.ssid || 'HomeNet';
  if (opts.dns1) block.dns1 = opts.dns1;
  if (opts.dns2) block.dns2 = opts.dns2;
  return {
    returnValue: true,
    isInternetConnectionAvailable: true,
    wired: opts.wired ? block : { state: 'disconnected' },
    wifi: opts.wired ? { state: 'disconnected' } : block
  };
}

function makeValidDnsReply(txId, rcode, ancount) {
  var buf = allocBuffer(12);
  buf[0] = (txId >> 8) & 0xff;
  buf[1] = txId & 0xff;
  buf[2] = 0x81; // QR=1, RD=1
  buf[3] = 0x80 | (rcode & 0x0f);
  buf[6] = (ancount >> 8) & 0xff;
  buf[7] = ancount & 0xff;
  return buf;
}

function httpReq(method, url, headers, body) {
  var req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = headers || {};
  req.socket = { remoteAddress: '192.168.1.100' };
  req.connection = req.socket;
  req.setEncoding = function () {};
  setImmediate(function () {
    if (body !== undefined) {
      req.emit('data', toBuffer(typeof body === 'string' ? body : JSON.stringify(body)));
    }
    req.emit('end');
  });
  return req;
}

function httpRes(cb) {
  var res = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead: function (code, h) {
      res.statusCode = code;
      if (h) Object.keys(h).forEach(function (k) { res.headers[k.toLowerCase()] = h[k]; });
    },
    setHeader: function (k, v) { res.headers[k.toLowerCase()] = v; },
    getHeader: function (k) { return res.headers[k.toLowerCase()]; },
    end: function (chunk) {
      if (chunk) res.body += chunk.toString();
      var json = null;
      try { json = JSON.parse(res.body); } catch (e) {}
      cb(res.statusCode, json, res.body, res.headers);
    }
  };
  return res;
}

// 1. Exports & scope
test('exports expose only DNS-only APIs', function () {
  var expected = [
    'PRESET_CLOUDFLARE_DNS',
    'buildDnsQueryPacket',
    'getHealth',
    'getStatus',
    'init',
    'isLinkLocalIpv6',
    'parseConnmanServices',
    'parseDbusSendServices',
    'parseDnsResponse',
    'parseResolvConf',
    'resetLearned',
    'restoreAutomaticDns',
    'sameIpAddress',
    'setCustomDns',
    'validateDnsServers'
  ];
  assertStrictArrayEqual(Object.keys(network).sort(), expected);
});

// 2. Input validation
test('validateDnsServers accepts valid IPv4/IPv6 and deduplicates', function () {
  var r = network.validateDnsServers([' 1.1.1.1 ', '1.0.0.1', '1.1.1.1', '2606:4700:4700::1111']);
  assert.strictEqual(r.ok, true);
  assertStrictArrayEqual(r.servers, ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111']);
});

test('validateDnsServers rejects invalid, unspecified, multicast and >3 servers', function () {
  ['0.0.0.0', '255.255.255.255', '224.0.0.1', '::', 'not-an-ip', '1.1.1.1/24'].forEach(function (bad) {
    assert.strictEqual(network.validateDnsServers([bad]).ok, false, 'should reject ' + bad);
  });
  assert.strictEqual(network.validateDnsServers([]).ok, false);
  assert.strictEqual(network.validateDnsServers([123]).ok, false);
  assert.strictEqual(network.validateDnsServers(['1.1.1.1', '1.0.0.1', '8.8.8.8', '9.9.9.9']).ok, false);
});

// 3. RFC 1035 packet building & response parsing
test('buildDnsQueryPacket encodes header and QNAME', function () {
  var pkt = network.buildDnsQueryPacket(0x1234, 'example.com');
  assert.strictEqual(pkt[0], 0x12);
  assert.strictEqual(pkt[1], 0x34);
  assert.strictEqual(pkt[2], 0x01); // RD
  assert.strictEqual(pkt[5], 0x01); // QDCOUNT = 1
  assert.strictEqual(pkt[12], 7);
  assert.strictEqual(pkt.slice(13, 20).toString('ascii'), 'example');
  assert.strictEqual(pkt[20], 3);
  assert.strictEqual(pkt.slice(21, 24).toString('ascii'), 'com');
  assert.strictEqual(pkt[24], 0);
  assert.strictEqual(pkt[26], 1); // QTYPE A
  assert.strictEqual(pkt[28], 1); // QCLASS IN
});

test('parseDnsResponse validates txId, QR, RCODE and ANCOUNT', function () {
  assert.strictEqual(network.parseDnsResponse(makeValidDnsReply(0x42, 0, 1), 0x42).ok, true);
  assert.strictEqual(network.parseDnsResponse(allocBuffer(4), 0x42).ok, false);
  assert.strictEqual(network.parseDnsResponse(makeValidDnsReply(0x43, 0, 1), 0x42).ok, false);
  assert.strictEqual(network.parseDnsResponse(makeValidDnsReply(0x42, 2, 1), 0x42).ok, false);
  assert.strictEqual(network.parseDnsResponse(makeValidDnsReply(0x42, 0, 0), 0x42).ok, false);
  var query = makeValidDnsReply(0x42, 0, 1);
  query[2] = 0x01; // QR=0
  assert.strictEqual(network.parseDnsResponse(query, 0x42).ok, false);
});

// 4. ConnMan parsing
test('parseConnmanServices distinguishes absent vs explicit empty Nameservers.Configuration', function () {
  var absent = network.parseConnmanServices(makeConnmanReply({ nameservers: ['192.168.1.1'] }));
  assert.strictEqual(absent[0].nameserversConfig.present, false);
  assert.strictEqual(absent[0].nameserversConfig.empty, false);

  var empty = network.parseConnmanServices(makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }));
  assert.strictEqual(empty[0].nameserversConfig.present, true);
  assert.strictEqual(empty[0].nameserversConfig.empty, true);

  assert.strictEqual(network.parseConnmanServices('not json'), null);
});

// 5. getStatus state distinctions
test('getStatus distinguishes automatic, custom and unknown DNS modes', function (done) {
  // Automatic (ConnMan explicit [])
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({ dns1: '192.168.1.1' })); },
    execFile: function (cmd, args, opts, cb) { cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), ''); }
  });
  network.getStatus(function (r1) {
    assert.strictEqual(r1.state.mode, 'automatic');
    assertStrictArrayEqual(r1.state.configuredServers, []);
    assertStrictArrayEqual(r1.state.servers, ['192.168.1.1']);
    assert.strictEqual(r1.state.source, 'connman');

    // Unknown (Luna fallback with DNS present, ConnMan unavailable)
    network.init({
      hasBusctl: false,
      luna: function (uri, payload, cb) { cb(makeCmReply({ dns1: '192.168.1.1' })); }
    });
    network.getStatus(function (r2) {
      assert.strictEqual(r2.state.mode, 'unknown');
      assertStrictArrayEqual(r2.state.servers, ['192.168.1.1']);
      assert.strictEqual(r2.state.source, 'luna');
      assert.strictEqual(r2.capabilities.automaticDns.status, 'unavailable');

      // Unknown when ConnMan omits Nameservers.Configuration
      network.init({
        hasBusctl: true,
        luna: function (uri, payload, cb) { cb(makeCmReply({})); },
        execFile: function (cmd, args, opts, cb) { cb(null, makeConnmanReply({ nameservers: [] }), ''); }
      });
      network.getStatus(function (r3) {
        assert.strictEqual(r3.state.mode, 'unknown');
        done();
      });
    });
  });
});

// 6. Preflight rejects unreachable DNS before any write
test('setCustomDns rejects unreachable server during preflight without writing', function (done) {
  var wrote = false;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) {
      if (/setdns/i.test(uri)) wrote = true;
      cb(makeCmReply({ dns1: '192.168.1.1' }));
    },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) wrote = true;
      cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), '');
    },
    probeDns: function (server, host, timeout, cb) {
      cb({ ok: false, error: 'DNS query timed out' });
    }
  });
  network.setCustomDns(['192.0.2.53'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'preflight');
    assert.strictEqual(wrote, false);
    done();
  });
});

// 7. Successful custom DNS transaction via ConnMan
test('setCustomDns applies, reads back and health-checks via ConnMan', function (done) {
  var currentConfig = [];
  var currentEffective = ['192.168.1.1'];
  var writes = [];
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writes.push(args);
        var countIdx = args.indexOf('as') + 1;
        var count = parseInt(args[countIdx], 10);
        currentConfig = args.slice(countIdx + 1, countIdx + 1 + count);
        currentEffective = currentConfig.length ? currentConfig.slice() : ['192.168.1.1'];
        return cb(null, '', '');
      }
      cb(null, makeConnmanReply({ nameservers: currentEffective, nameserversConfig: currentConfig }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1', '1.0.0.1'], function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.verified, true);
    assert.strictEqual(r.mode, 'custom');
    assert.strictEqual(writes.length, 1);
    assertStrictArrayEqual(currentConfig, ['1.1.1.1', '1.0.0.1']);
    done();
  });
});

// 8. Read-back mismatch rolls back to original automatic state
test('setCustomDns rolls back to automatic when read-back mismatches', function (done) {
  var currentConfig = [];
  var writeArgs = [];
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writeArgs.push(args);
        // Simulate firmware applying wrong server on first write, succeeding on rollback.
        if (writeArgs.length === 1) {
          currentConfig = ['8.8.4.4'];
        } else {
          currentConfig = [];
        }
        return cb(null, '', '');
      }
      cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: currentConfig }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'verify');
    assert.strictEqual(r.rollback.attempted, true);
    assert.strictEqual(r.rollback.ok, true);
    assert.strictEqual(r.rollback.configVerified, true);
    assert.strictEqual(r.rollback.dnsVerified, true);
    assertStrictArrayEqual(currentConfig, []);
    done();
  });
});

// 9. Post-apply health-check failure rolls back to original custom DNS
test('setCustomDns rolls back to exact original custom servers when post-apply health fails', function (done) {
  var currentConfig = ['9.9.9.9'];
  var probeCalls = 0;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        var countIdx = args.indexOf('as') + 1;
        var count = parseInt(args[countIdx], 10);
        currentConfig = args.slice(countIdx + 1, countIdx + 1 + count);
        return cb(null, '', '');
      }
      cb(null, makeConnmanReply({ nameservers: currentConfig, nameserversConfig: currentConfig }), '');
    },
    probeDns: function (server, host, timeout, cb) {
      probeCalls++;
      // Call 1: preflight for 1.1.1.1 -> ok; Call 2: post-apply for 1.1.1.1 -> fail; Call 3: rollback check for 9.9.9.9 -> ok.
      if (probeCalls === 2) return cb({ ok: false, error: 'timed out' });
      cb({ ok: true });
    }
  });
  network.setCustomDns(['1.1.1.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'health');
    assert.strictEqual(r.rollback.ok, true);
    assertStrictArrayEqual(currentConfig, ['9.9.9.9']);
    done();
  });
});

// 10. Rollback failure sets criticalError in getStatus()
test('failed rollback records criticalError in getStatus', function (done) {
  var writes = 0;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writes++;
        if (writes === 1) return cb(null, '', '');
        return cb(new Error('Permission denied'), '', 'Permission denied');
      }
      cb(null, makeConnmanReply({ nameservers: ['8.8.8.8'], nameserversConfig: ['8.8.8.8'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.rollback.ok, false);
    network.getStatus(function (st) {
      assert.ok(st.criticalError);
      assert.strictEqual(st.criticalError.expectedState, 'custom');
      done();
    });
  });
});

// 11. Restore automatic DNS refuses without ConnMan
test('restoreAutomaticDns refuses without ConnMan and never calls Luna setdns []', function (done) {
  var setdnsCalled = false;
  network.init({
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/setdns/i.test(uri)) setdnsCalled = true;
      cb(makeCmReply({ dns1: '1.1.1.1' }));
    }
  });
  network.restoreAutomaticDns(function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(setdnsCalled, false);
    done();
  });
});

// 12. Restore automatic DNS succeeds with ConnMan
test('restoreAutomaticDns sets empty Nameservers.Configuration and verifies DHCP DNS', function (done) {
  var currentConfig = ['1.1.1.1'];
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        var countIdx = args.indexOf('as') + 1;
        var count = parseInt(args[countIdx], 10);
        currentConfig = args.slice(countIdx + 1, countIdx + 1 + count);
        return cb(null, '', '');
      }
      cb(null, makeConnmanReply({ nameservers: currentConfig.length ? currentConfig : ['192.168.1.1'], nameserversConfig: currentConfig }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.restoreAutomaticDns(function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.mode, 'automatic');
    assert.strictEqual(r.verified, true);
    assertStrictArrayEqual(currentConfig, []);
    done();
  });
});

// 13. Concurrency lock rejects overlapping request with busy: true
test('overlapping DNS transactions return busy: true', function (done) {
  var holdCb = null;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        holdCb = cb;
        return;
      }
      cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  var firstDone = false;
  network.setCustomDns(['1.1.1.1'], function () {
    firstDone = true;
  });
  setImmediate(function () {
    network.restoreAutomaticDns(function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.strictEqual(r2.busy, true);
      assert.strictEqual(firstDone, false);
      if (holdCb) holdCb(null, '', '');
      done();
    });
  });
});

// 14. Route security, HTTP codes & removed Wi-Fi/IPv4 endpoints
test('HTTP routes enforce auth, readToken, CSRF, allowControl and remove Wi-Fi/IPv4 endpoints', function (done) {
  var cfg = { token: 'secret-tok', readToken: 'read-tok', allowControl: true };
  var currentConfig = [];
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        var countIdx = args.indexOf('as') + 1;
        var count = parseInt(args[countIdx], 10);
        currentConfig = args.slice(countIdx + 1, countIdx + 1 + count);
        return cb(null, '', '');
      }
      cb(null, makeConnmanReply({ nameservers: currentConfig.length ? currentConfig : ['192.168.1.1'], nameserversConfig: currentConfig }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  routes.init({
    config: cfg,
    networkManager: network,
    appdir: __dirname,
    hasAuth: true
  });

  function call(method, path, headers, body, cb) {
    routes.handleRequest(httpReq(method, path, headers, body), httpRes(cb));
  }

  // Unauthenticated
  call('GET', '/api/network/dns', {}, undefined, function (s1) {
    assert.strictEqual(s1, 401);
    // Read-only token rejected
    call('GET', '/api/network/dns', { authorization: 'Bearer read-tok' }, undefined, function (s2) {
      assert.strictEqual(s2, 403);
      // Missing JSON Content-Type
      call('POST', '/api/network/dns', { authorization: 'Bearer secret-tok' }, '{"mode":"automatic"}', function (s3) {
        assert.strictEqual(s3, 415);
        // Cross-origin rejected
        call('POST', '/api/network/dns', {
          authorization: 'Bearer secret-tok',
          'content-type': 'application/json',
          origin: 'http://evil.example',
          host: 'tv.local:8080'
        }, { mode: 'automatic' }, function (s4) {
          assert.strictEqual(s4, 403);
          // allowControl: false rejected
          cfg.allowControl = false;
          call('POST', '/api/network/dns', {
            authorization: 'Bearer secret-tok',
            'content-type': 'application/json'
          }, { mode: 'custom', servers: ['1.1.1.1'] }, function (s5) {
            assert.strictEqual(s5, 403);
            cfg.allowControl = true;
            // Valid custom DNS POST
            call('POST', '/api/network/dns', {
              authorization: 'Bearer secret-tok',
              'content-type': 'application/json'
            }, { mode: 'custom', servers: ['1.1.1.1'] }, function (s6, j6) {
              assert.strictEqual(s6, 200);
              assert.strictEqual(j6.ok, true);
              // Valid restore automatic DNS POST
              call('POST', '/api/network/dns/automatic', {
                authorization: 'Bearer secret-tok',
                'content-type': 'application/json'
              }, {}, function (s7, j7) {
                assert.strictEqual(s7, 200);
                assert.strictEqual(j7.mode, 'automatic');
                // Malformed mode rejected
                call('POST', '/api/network/dns', {
                  authorization: 'Bearer secret-tok',
                  'content-type': 'application/json'
                }, { mode: 'bogus' }, function (s8) {
                  assert.strictEqual(s8, 400);
                  // Removed Wi-Fi / IPv4 endpoints return 404
                  var removed = [
                    ['GET', '/api/network'],
                    ['POST', '/api/network/wifi/scan'],
                    ['POST', '/api/network/wifi/connect'],
                    ['POST', '/api/network/wifi/disconnect'],
                    ['POST', '/api/network/ipv4'],
                    ['POST', '/api/network/dhcp']
                  ];
                  var idx = 0;
                  function checkNext() {
                    if (idx >= removed.length) return done();
                    var ep = removed[idx++];
                    call(ep[0], ep[1], {
                      authorization: 'Bearer secret-tok',
                      'content-type': 'application/json'
                    }, ep[0] === 'POST' ? {} : undefined, function (st) {
                      assert.strictEqual(st, 404, ep[0] + ' ' + ep[1] + ' should be 404, got ' + st);
                      checkNext();
                    });
                  }
                  checkNext();
                });
              });
            });
          });
        });
      });
    });
  });
});

// 15. Regression: automatic DHCP DNS matching requested custom IP must NOT pass configMatches()
test('automatic mode with DHCP server matching requested custom DNS triggers rollback', function (done) {
  var writes = 0;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({ dns1: '1.1.1.1' })); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writes++;
        return cb(null, '', '');
      }
      // ConnMan stubbornly stays automatic ([]) while DHCP happens to hand out 1.1.1.1.
      cb(null, makeConnmanReply({ nameservers: ['1.1.1.1'], nameserversConfig: [] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'verify');
    assert.strictEqual(writes, 2); // apply + rollback
    assert.strictEqual(r.rollback.ok, true);
    done();
  });
});

// 16. Regression: ConnMan disappearing mid-transaction fails closed even if Luna reports target DNS
test('ConnMan disappearing during read-back fails closed and does not report success', function (done) {
  var getCalls = 0;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({ dns1: '1.1.1.1' })); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) return cb(null, '', '');
      getCalls++;
      if (getCalls === 1) {
        return cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), '');
      }
      cb(new Error('ConnMan lost'), '', 'ConnMan lost');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'verify');
    assert.strictEqual(r.rollback.ok, false);
    done();
  });
});

// 17. Regression: mismatched SSID/interface never falls back to an unrelated ConnMan service
test('mismatched active Wi-Fi does not attach to unrelated connected ConnMan service', function (done) {
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({ ssid: 'HomeNet', iface: 'wlan0', dns1: '192.168.1.1' })); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeConnmanReply({ type: 'ethernet', name: 'Wired', iface: 'eth0', nameservers: ['8.8.8.8'], nameserversConfig: ['8.8.8.8'] }), '');
    }
  });
  network.getStatus(function (r) {
    assert.strictEqual(r.state.servicePath, null);
    assert.strictEqual(r.state.mode, 'unknown');
    assert.strictEqual(r.state.source, 'luna');
    done();
  });
});

// 18. Regression: criticalError persists across init() restart and survives resetLearned()
test('criticalError persists to disk across init() and survives resetLearned()', function (done) {
  var fs = require('fs');
  var os = require('os');
  var path = require('path');
  var tmpDir = makeTempDir('gh-dns-crit-');
  var writes = 0;
  network.init({
    stateDir: tmpDir,
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writes++;
        if (writes === 1) return cb(null, '', '');
        return cb(new Error('Permission denied'), '', 'Permission denied');
      }
      cb(null, makeConnmanReply({ nameservers: ['8.8.8.8'], nameserversConfig: ['8.8.8.8'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.rollback.ok, false);
    network.resetLearned();
    // Simulate process restart with same stateDir
    network.init({
      stateDir: tmpDir,
      hasBusctl: true,
      luna: function (uri, payload, cb) { cb(makeCmReply({})); },
      execFile: function (cmd, args, opts, cb) {
        cb(null, makeConnmanReply({ nameservers: ['8.8.8.8'], nameserversConfig: ['8.8.8.8'] }), '');
      }
    });
    network.getStatus(function (st) {
      assert.ok(st.criticalError, 'criticalError should survive restart');
      assert.strictEqual(st.criticalError.expectedState, 'custom');
      try { fs.unlinkSync(path.join(tmpDir, 'network-dns-critical.json')); } catch (e) {}
      try { fs.rmdirSync(tmpDir); } catch (e) {}
      done();
    });
  });
});

// 19. Regression: timeout after applyStarted sets criticalError and blocks overlapping write while OS write is in flight
test('timeout after applyStarted records criticalError and keeps write lock until OS call returns', function (done) {
  var hungCb = null;
  var timerFn = null;
  network.init({
    hasBusctl: true,
    txTimeoutMs: 25,
    setTimeout: function (fn) { timerFn = fn; return 1; },
    clearTimeout: function () {},
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        hungCb = cb;
        // Fire the transaction timer right after the OS write has started.
        setImmediate(function () { if (timerFn) timerFn(); });
        return;
      }
      cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true }); }
  });
  network.setCustomDns(['1.1.1.1'], function (r1) {
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.stage, 'timeout');
    network.getStatus(function (st) {
      assert.ok(st.criticalError, 'timeout after apply must set criticalError');
      // Overlapping write must stay blocked while OS write is still in flight
      network.restoreAutomaticDns(function (r2) {
        assert.strictEqual(r2.ok, false);
        assert.strictEqual(r2.busy, true);
        // Once the hung OS write finally returns, a fresh transaction is allowed again
        if (hungCb) hungCb(null, '', '');
        network.restoreAutomaticDns(function (r3) {
          assert.notStrictEqual(r3.busy, true);
          done();
        });
      });
    });
  });
});

// 20. Regression: structured check results report latencyMs and failure codes
test('DNS probe returns latencyMs and classified error codes for UI feedback', function (done) {
  assert.strictEqual(network.parseDnsResponse(allocBuffer(4), 1).code, 'bad_response');
  assert.strictEqual(network.parseDnsResponse(makeValidDnsReply(1, 2, 1), 1).code, 'no_answer');
  assert.strictEqual(network.parseDnsResponse(makeValidDnsReply(1, 0, 0), 1).code, 'no_answer');

  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeConnmanReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), '');
    },
    probeDns: function (server, host, timeout, cb) {
      cb({ ok: false, code: 'timeout', latencyMs: 2000, error: 'DNS query timed out' });
    }
  });
  network.setCustomDns(['192.0.2.53'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'preflight');
    assert.strictEqual(r.code, 'timeout');
    assert.ok(Array.isArray(r.checks) && r.checks.length === 1);
    assert.strictEqual(r.checks[0].code, 'timeout');
    assert.strictEqual(r.checks[0].latencyMs, 2000);
    // Validation failure also sets invalid_address code
    network.setCustomDns(['999.999.999.999'], function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.strictEqual(r2.code, 'invalid_address');
      done();
    });
  });
});

// 21. parseResolvConf extracts valid unique IPv4/IPv6 servers and ignores comments
test('parseResolvConf parses nameserver entries cleanly', function () {
  var txt = '# generated by connman\nnameserver 1.1.1.1\nnameserver 1.0.0.1 # backup\nnameserver 1.1.1.1\nnameserver 0.0.0.0\nnameserver 2606:4700:4700::1111\n';
  assertStrictArrayEqual(network.parseResolvConf(txt), ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111']);
});

// 22. getHealth separates network, resolver, internet and DNS checks
test('getHealth reports healthy, degraded mismatch, offline and unavailable honestly', function (done) {
  // Healthy
  network.init({
    hasBusctl: true,
    readFileSync: function () { return 'nameserver 1.1.1.1\nnameserver 1.0.0.1\n'; },
    probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 11, error: null }); },
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeConnmanReply({ nameservers: ['1.1.1.1', '1.0.0.1'], nameserversConfig: ['1.1.1.1', '1.0.0.1'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 14 }); }
  });
  network.getHealth(function (h1) {
    assert.strictEqual(h1.overall, 'healthy');
    assert.strictEqual(h1.resolver.status, 'ok');
    assert.strictEqual(h1.internet.status, 'ok');
    assert.strictEqual(h1.dns.status, 'ok');
    assert.strictEqual(h1.dns.servers[0].latencyMs, 14);

    // Resolver mismatch -> degraded
    network.init({
      hasBusctl: true,
      readFileSync: function () { return 'nameserver 192.168.1.1\n'; },
      probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 11, error: null }); },
      luna: function (uri, payload, cb) { cb(makeCmReply({})); },
      execFile: function (cmd, args, opts, cb) {
        cb(null, makeConnmanReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
      },
      probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 14 }); }
    });
    network.getHealth(function (h2) {
      assert.strictEqual(h2.overall, 'degraded');
      assert.strictEqual(h2.resolver.status, 'mismatch');

      // Unreadable resolv.conf -> unavailable (NOT fail)
      network.init({
        hasBusctl: true,
        readFileSync: function () { throw new Error('ENOENT'); },
        probeInternet: function (cb) { cb({ status: 'fail', latencyMs: 50, error: 'unreachable' }); },
        luna: function (uri, payload, cb) { cb(makeCmReply({})); },
        execFile: function (cmd, args, opts, cb) {
          cb(null, makeConnmanReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
        },
        probeDns: function (server, host, timeout, cb) { cb({ ok: false, code: 'unreachable', latencyMs: 50, error: 'unreachable' }); }
      });
      network.getHealth(function (h3) {
        assert.strictEqual(h3.resolver.status, 'unavailable');
        assert.strictEqual(h3.overall, 'offline');
        done();
      });
    });
  });
});

// 23. Compatibility: legacy com.palm.connectionmanager fallback works for status reads
test('legacy com.palm.connectionmanager fallback is discovered at runtime', function (done) {
  var uris = [];
  network.init({
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      uris.push(uri);
      if (uri.indexOf('com.webos.service.connectionmanager') === 0) {
        return cb({ returnValue: false, errorText: 'Service does not exist' });
      }
      cb(makeCmReply({ dns1: '192.168.1.1' }));
    }
  });
  network.getStatus(function (r) {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.capabilities.cmService, 'com.palm.connectionmanager');
    assert.strictEqual(r.state.mode, 'unknown'); // fail closed without ConnMan
    assert.strictEqual(r.capabilities.automaticDns.status, 'unavailable');
    done();
  });
});

// 24. GET /api/network/dns/health enforces auth and read-only token restriction
test('GET /api/network/dns/health rejects unauthenticated and read-only tokens', function (done) {
  var cfg = { token: 'secret-tok', readToken: 'read-tok', allowControl: true };
  network.init({
    hasBusctl: true,
    readFileSync: function () { return 'nameserver 1.1.1.1\n'; },
    probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 9, error: null }); },
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeConnmanReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 12 }); }
  });
  routes.init({ config: cfg, networkManager: network, appdir: __dirname, hasAuth: true });
  routes.handleRequest(httpReq('GET', '/api/network/dns/health', {}, undefined), httpRes(function (s1) {
    assert.strictEqual(s1, 401);
    routes.handleRequest(httpReq('GET', '/api/network/dns/health', { authorization: 'Bearer read-tok' }, undefined), httpRes(function (s2) {
      assert.strictEqual(s2, 403);
      routes.handleRequest(httpReq('GET', '/api/network/dns/health', { authorization: 'Bearer secret-tok' }, undefined), httpRes(function (s3, j3) {
        assert.strictEqual(s3, 200);
        assert.strictEqual(j3.overall, 'healthy');
        done();
      }));
    }));
  }));
});

// 25. ConnMan 1.12 dbus-send transport (LG 43LM5760PTC / webOS 4.5, no busctl)
function makeDbusSendReply(opts) {
  opts = opts || {};
  var path = opts.path || '/net/connman/service/wifi_lm57_managed_psk';
  var type = opts.type || 'wifi';
  var name = opts.name || 'HomeNet';
  var state = opts.state || 'online';
  var iface = opts.iface || 'wlan0';
  function arr(list) {
    if (!list || !list.length) return 'array [\n               ]';
    return 'array [\n' + list.map(function (s) { return '                  string "' + s + '"'; }).join('\n') + '\n               ]';
  }
  var cfg = opts.nameserversConfig !== undefined
    ? '            dict entry(\n               string "Nameservers.Configuration"\n               variant ' + arr(opts.nameserversConfig) + '\n            )\n'
    : '';
  return 'method return sender=:1.12 -> dest=:1.99 reply_serial=2\n' +
    '   array [\n' +
    '      struct {\n' +
    '         object path "' + path + '"\n' +
    '         array [\n' +
    '            dict entry(\n               string "Type"\n               variant string "' + type + '"\n            )\n' +
    '            dict entry(\n               string "Name"\n               variant string "' + name + '"\n            )\n' +
    '            dict entry(\n               string "State"\n               variant string "' + state + '"\n            )\n' +
    '            dict entry(\n               string "Ethernet"\n               variant array [\n                  dict entry(\n                     string "Interface"\n                     variant string "' + iface + '"\n                  )\n               ]\n            )\n' +
    '            dict entry(\n               string "Nameservers"\n               variant ' + arr(opts.nameservers || []) + '\n            )\n' +
    cfg +
    '         ]\n' +
    '      }\n' +
    '   ]\n';
}

test('dbus-send transport parses ConnMan 1.12, applies custom DNS and restores automatic', function (done) {
  var parsed = network.parseDbusSendServices(makeDbusSendReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }));
  assert.strictEqual(parsed.length, 1);
  assert.strictEqual(parsed[0].type, 'wifi');
  assert.strictEqual(parsed[0].ssid, 'HomeNet');
  assert.strictEqual(parsed[0].interfaceName, 'wlan0');
  assert.strictEqual(parsed[0].nameserversConfig.present, true);
  assert.strictEqual(parsed[0].nameserversConfig.empty, true);

  var currentConfig = [];
  var calls = [];
  network.init({
    hasBusctl: false,
    hasDbusSend: true,
    dbusSendWriteVerified: true,
    dbusSendPath: '/usr/bin/dbus-send',
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      calls.push({ cmd: cmd, args: args });
      if (args.indexOf('net.connman.Service.SetProperty') !== -1) {
        var valArg = args[args.length - 1];
        var csv = valArg.replace(/^variant:array:string:/, '');
        currentConfig = csv ? csv.split(',') : [];
        return cb(null, 'method return sender=:1.12 -> dest=:1.99 reply_serial=2\n', '');
      }
      cb(null, makeDbusSendReply({ nameservers: currentConfig.length ? currentConfig : ['192.168.1.1'], nameserversConfig: currentConfig }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 13 }); }
  });

  network.setCustomDns(['1.1.1.1', '1.0.0.1'], function (r1) {
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.verified, true);
    assertStrictArrayEqual(currentConfig, ['1.1.1.1', '1.0.0.1']);
    var setCall = calls.filter(function (c) { return c.args.indexOf('net.connman.Service.SetProperty') !== -1; })[0];
    assert.strictEqual(setCall.args[setCall.args.length - 1], 'variant:array:string:1.1.1.1,1.0.0.1');

    network.restoreAutomaticDns(function (r2) {
      assert.strictEqual(r2.ok, true);
      assert.strictEqual(r2.mode, 'automatic');
      assertStrictArrayEqual(currentConfig, []);
      var autoCall = calls.filter(function (c) { return c.args.indexOf('net.connman.Service.SetProperty') !== -1; })[1];
      assert.strictEqual(autoCall.args[autoCall.args.length - 1], 'variant:array:string:');
      done();
    });
  });
});

// 26. Local DNS proxy (127.0.0.1 in /etc/resolv.conf) is probed independently from upstream DNS
test('getHealth probes 127.0.0.1 local proxy separately from upstream DNS and never marks unavailable healthy', function (done) {
  // Local proxy healthy + upstream healthy -> overall healthy
  network.init({
    hasBusctl: false,
    hasDbusSend: true,
    readFileSync: function () { return 'nameserver 127.0.0.1\n'; },
    probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 10, error: null }); },
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeDbusSendReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: server === '127.0.0.1' ? 2 : 14 }); }
  });
  network.getHealth(function (h1) {
    assert.strictEqual(h1.overall, 'healthy');
    assert.strictEqual(h1.resolver.mode, 'proxy');
    assert.strictEqual(h1.resolver.status, 'ok');
    assert.strictEqual(h1.resolver.latencyMs, 2);

    // Local proxy FAILS while upstream 1.1.1.1 succeeds -> degraded, resolver=fail, dns=ok
    network.init({
      hasBusctl: false,
      hasDbusSend: true,
      readFileSync: function () { return 'nameserver 127.0.0.1\n'; },
      probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 10, error: null }); },
      luna: function (uri, payload, cb) { cb(makeCmReply({})); },
      execFile: function (cmd, args, opts, cb) {
        cb(null, makeDbusSendReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
      },
      probeDns: function (server, host, timeout, cb) {
        if (server === '127.0.0.1') return cb({ ok: false, code: 'timeout', latencyMs: 2000, error: 'timed out' });
        cb({ ok: true, latencyMs: 14 });
      }
    });
    network.getHealth(function (h2) {
      assert.strictEqual(h2.overall, 'degraded');
      assert.strictEqual(h2.resolver.status, 'fail');
      assert.strictEqual(h2.dns.status, 'ok');

      // Resolver unavailable -> overall MUST be 'unknown', never 'healthy'
      network.init({
        hasBusctl: false,
        hasDbusSend: true,
        readFileSync: function () { throw new Error('EACCES'); },
        probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 10, error: null }); },
        luna: function (uri, payload, cb) { cb(makeCmReply({})); },
        execFile: function (cmd, args, opts, cb) {
          cb(null, makeDbusSendReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
        },
        probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 14 }); }
      });
      network.getHealth(function (h3) {
        assert.strictEqual(h3.resolver.status, 'unavailable');
        assert.strictEqual(h3.overall, 'unknown');
        done();
      });
    });
  });
});

// 27. Unverified dbus-send fails closed with zero writes and never reports supported
test('unverified dbus-send reports unknown capabilities and refuses writes', function (done) {
  var wrote = false;
  network.init({
    hasBusctl: false,
    hasDbusSend: true,
    hasConnmanctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('net.connman.Service.SetProperty') !== -1) wrote = true;
      cb(null, makeDbusSendReply({ nameservers: ['192.168.1.1'], nameserversConfig: [] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 12 }); }
  });
  network.getStatus(function (st) {
    assert.strictEqual(st.capabilities.read.status, 'supported');
    assert.strictEqual(st.capabilities.customDns.status, 'unknown');
    assert.strictEqual(st.capabilities.automaticDns.status, 'unknown');
    assert.strictEqual(st.capabilities.transports.busctl, false);
    assert.strictEqual(st.capabilities.transports.dbusSend, true);
    assert.strictEqual(st.capabilities.transports.connmanctl, true);
    network.setCustomDns(['1.1.1.1'], function (r1) {
      assert.strictEqual(r1.ok, false);
      assert.strictEqual(r1.stage, 'apply');
      assert.strictEqual(wrote, false);
      network.restoreAutomaticDns(function (r2) {
        assert.strictEqual(r2.ok, false);
        assert.strictEqual(r2.stage, 'apply');
        assert.strictEqual(wrote, false);
        done();
      });
    });
  });
});

// 28. High DNS latency flags degraded health
test('high DNS latency (>=250ms) marks server highLatency and overall degraded', function (done) {
  network.init({
    hasBusctl: false,
    hasDbusSend: true,
    readFileSync: function () { return 'nameserver 1.1.1.1\n'; },
    probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 12, error: null }); },
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeDbusSendReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 320 }); }
  });
  network.getHealth(function (h) {
    assert.strictEqual(h.dns.servers[0].highLatency, true);
    assert.strictEqual(h.dns.status, 'degraded');
    assert.strictEqual(h.overall, 'degraded');
    done();
  });
});

// 29. dbus-send rejecting empty variant:array:string: fails cleanly without claiming success
test('restoreAutomaticDns fails cleanly when dbus-send rejects empty array encoding', function (done) {
  network.init({
    hasBusctl: false,
    hasDbusSend: true,
    dbusSendWriteVerified: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('net.connman.Service.SetProperty') !== -1) {
        return cb(new Error('Invalid array element'), '', 'Invalid array element');
      }
      cb(null, makeDbusSendReply({ nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] }), '');
    }
  });
  network.restoreAutomaticDns(function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'apply');
    done();
  });
});

// 30. Router DNS endpoints, modes and UI controls are completely absent
test('Router DNS endpoints, modes and UI controls are absent', function (done) {
  var fs = require('fs');
  var path = require('path');
  var uiHtml = fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'ui.html'), 'utf8');
  assert.strictEqual(uiHtml.indexOf('tvdns-mode-router'), -1);
  assert.strictEqual(uiHtml.indexOf('tvdns-router-actions'), -1);
  assert.strictEqual(network.setRouterDns, undefined);

  var cfg = { token: 'secret-tok', allowControl: true };
  routes.init({ config: cfg, networkManager: network, appdir: __dirname, hasAuth: true });
  routes.handleRequest(httpReq('POST', '/api/network/dns/router', {
    authorization: 'Bearer secret-tok',
    'content-type': 'application/json'
  }, {}), httpRes(function (s1) {
    assert.strictEqual(s1, 404);
    routes.handleRequest(httpReq('POST', '/api/network/dns', {
      authorization: 'Bearer secret-tok',
      'content-type': 'application/json'
    }, { mode: 'router' }), httpRes(function (s2) {
      assert.strictEqual(s2, 400);
      done();
    }));
  }));
});

// 31. Comprehensive validation: rejects loopback, IPv6 multicast, zone IDs, URLs, ports, hostnames, CIDR
test('validateDnsServers rejects loopback, IPv6 multicast, zone IDs, URLs, ports and hostnames', function () {
  var bad = [
    '127.0.0.1', '127.0.53.1', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1',
    'ff02::1', 'fe80::1%eth0', '2001:db8:::1', '2001:db8:zzzz::1',
    'dns.google', 'https://1.1.1.1/dns-query', '1.1.1.1:53', '1.1.1.1/32',
    '256.1.1.1', '1.1.1', '1.1.1.1.1', '', '   '
  ];
  bad.forEach(function (item) {
    assert.strictEqual(network.validateDnsServers([item]).ok, false, 'should reject ' + JSON.stringify(item));
  });
  [null, undefined, 42, {}, [null], [{}]].forEach(function (item) {
    assert.strictEqual(network.validateDnsServers(item).ok, false);
  });
  // Ordering preserved for mixed IPv4/IPv6
  var ok = network.validateDnsServers(['9.9.9.9', '2606:4700:4700::1111', '1.0.0.1']);
  assert.strictEqual(ok.ok, true);
  assertStrictArrayEqual(ok.servers, ['9.9.9.9', '2606:4700:4700::1111', '1.0.0.1']);
});

// 32. dbus-send parser rejects truncated/unbalanced output and handles escaped quotes in SSID
test('parseDbusSendServices rejects truncated output and parses escaped quotes', function () {
  var valid = makeDbusSendReply({ name: 'Bob\\"s WiFi', nameservers: ['1.1.1.1'], nameserversConfig: ['1.1.1.1'] });
  var parsed = network.parseDbusSendServices(valid);
  assert.strictEqual(parsed.length, 1);
  assert.strictEqual(parsed[0].ssid, 'Bob"s WiFi');

  var truncated = valid.slice(0, Math.floor(valid.length / 2));
  assert.strictEqual(network.parseDbusSendServices(truncated), null);
  assert.strictEqual(network.parseDbusSendServices(''), null);
  assertStrictArrayEqual(network.parseDbusSendServices('method return\n   array [\n   ]\n'), []);
});

// 33. Exact ordered multi-server rollback and original error preservation when rollback fails
test('exact ordered multi-server list is restored and original error preserved on rollback failure', function (done) {
  var currentConfig = ['9.9.9.9', '1.1.1.1', '8.8.8.8'];
  var reads = 0;
  var writes = 0;
  var lastRollbackArgs = null;
  network.init({
    hasBusctl: true,
    luna: function (uri, payload, cb) { cb(makeCmReply({})); },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writes++;
        if (writes === 1) return cb(null, '', '');
        lastRollbackArgs = args;
        return cb(new Error('Permission denied'), '', 'Permission denied');
      }
      reads++;
      if (reads === 1) {
        return cb(null, makeConnmanReply({ nameservers: currentConfig, nameserversConfig: currentConfig }), '');
      }
      // Return wrong server on read-back to force rollback
      cb(null, makeConnmanReply({ nameservers: ['8.8.4.4'], nameserversConfig: ['8.8.4.4'] }), '');
    },
    probeDns: function (server, host, timeout, cb) { cb({ ok: true, latencyMs: 10 }); }
  });
  network.setCustomDns(['1.0.0.1'], function (r) {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.stage, 'verify'); // original failure NOT overwritten by rollback error
    assert.strictEqual(r.rollback.ok, false);
    assert.ok(lastRollbackArgs);
    var countIdx = lastRollbackArgs.indexOf('as') + 1;
    assertStrictArrayEqual(lastRollbackArgs.slice(countIdx + 1), ['9.9.9.9', '1.1.1.1', '8.8.8.8']);
    done();
  });
});

// 34. Corrupt criticalError persistence file does not crash init()
test('corrupt network-dns-critical.json is safely ignored on init()', function () {
  var fs = require('fs');
  var os = require('os');
  var path = require('path');
  var tmpDir = makeTempDir('gh-dns-corrupt-');
  var file = path.join(tmpDir, 'network-dns-critical.json');
  fs.writeFileSync(file, '{corrupt json', 'utf8');
  network.init({ stateDir: tmpDir, hasBusctl: false });
  network.getStatus(function (st) {
    assert.strictEqual(st.ok, true);
    assert.strictEqual(st.criticalError, null);
  });
  try { fs.unlinkSync(file); } catch (e) {}
  try { fs.rmdirSync(tmpDir); } catch (e) {}
});

// 35. IPv6 fe80::/10 link-local detection & normalized address comparison
test('isLinkLocalIpv6 checks exact fe80::/10 prefix and sameIpAddress normalizes scopes', function () {
  assert.strictEqual(network.isLinkLocalIpv6('fe80::1'), true);
  assert.strictEqual(network.isLinkLocalIpv6('fe80:0000:0000:0000::1'), true);
  assert.strictEqual(network.isLinkLocalIpv6('febf::1'), true);
  assert.strictEqual(network.isLinkLocalIpv6('fea0::1'), true);
  ['fec0::1', 'fe7f::1', 'fc00::1', 'fd00::1', '2001:db8::1', '::1', 'ff02::1', '1.1.1.1', 'not-an-ip'].forEach(function (addr) {
    assert.strictEqual(network.isLinkLocalIpv6(addr), false, addr + ' must not be link-local');
  });
  assert.strictEqual(network.sameIpAddress('fe80::1%wlan0', 'fe80::1'), true);
  assert.strictEqual(network.sameIpAddress('fe80:0::1%wlan0', 'fe80::1'), true);
  assert.strictEqual(network.sameIpAddress('fe80::2%wlan0', 'fe80::1'), false);
  assert.strictEqual(network.sameIpAddress('::ffff:1.1.1.1', '1.1.1.1'), true);
  assert.strictEqual(network.sameIpAddress('1.1.1.2', '1.1.1.1'), false);
});

// 36. Mocked UDP6 socket: scoped destination, matching scoped reply, spoofed IPv6 reply rejected, IPv4 unchanged
test('scoped link-local IPv6 DNS probe uses interface scope and validates source address', function (done) {
  var sentTargets = [];
  var fakeDgram = {
    createSocket: function (type) {
      var sock = new EventEmitter();
      sock.close = function () {};
      sock.send = function (pkt, off, len, port, dest, cb) {
        sentTargets.push({ type: type, dest: dest });
        var txId = ((pkt[0] << 8) | pkt[1]) & 0xffff;
        if (cb) cb(null);
        setImmediate(function () {
          // First send a spoofed SERVFAIL from fe80::2%wlan0 (must be ignored; accepting it would fail),
          // then the genuine OK answer from fe80::1%wlan0.
          if (dest === 'fe80::1%wlan0') {
            sock.emit('message', makeValidDnsReply(txId, 2, 0), { address: 'fe80::2%wlan0' });
            sock.emit('message', makeValidDnsReply(txId, 0, 1), { address: 'fe80::1%wlan0' });
          } else {
            sock.emit('message', makeValidDnsReply(txId, 0, 1), { address: dest });
          }
        });
      };
      return sock;
    }
  };
  network.init({
    hasBusctl: true,
    dgram: fakeDgram,
    now: function () { return 1000; },
    readFileSync: function () { return 'nameserver 127.0.0.1\n'; },
    probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 10, error: null }); },
    luna: function (uri, payload, cb) { cb(makeCmReply({ iface: 'wlan0' })); },
    execFile: function (cmd, args, opts, cb) {
      cb(null, makeConnmanReply({ iface: 'wlan0', nameservers: ['1.1.1.1', 'fe80::1'], nameserversConfig: ['1.1.1.1', 'fe80::1'] }), '');
    }
  });
  network.getHealth(function (h) {
    assert.strictEqual(h.overall, 'healthy');
    assert.strictEqual(h.dns.status, 'ok');
    assert.ok(sentTargets.some(function (t) { return t.type === 'udp6' && t.dest === 'fe80::1%wlan0'; }));
    assert.ok(sentTargets.some(function (t) { return t.type === 'udp4' && t.dest === '1.1.1.1'; }));
    done();
  });
});

// 37. Missing interface scope on fe80::1 produces 'unsupported' (not 'unreachable') and does NOT trigger rollback
test('missing interface scope produces unsupported, marks health incomplete/unknown, and does not rollback', function (done) {
  var writes = 0;
  network.init({
    hasBusctl: true,
    readFileSync: function () { return 'nameserver fe80::1\n'; },
    probeInternet: function (cb) { cb({ status: 'ok', latencyMs: 10, error: null }); },
    luna: function (uri, payload, cb) {
      var rep = makeCmReply({ iface: null });
      delete rep.wifi.interfaceName;
      cb(rep);
    },
    execFile: function (cmd, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) { writes++; return cb(null, '', ''); }
      cb(null, makeConnmanReply({ iface: '', nameservers: ['fe80::1'], nameserversConfig: ['fe80::1'] }), '');
    }
  });
  network.getHealth(function (h) {
    assert.strictEqual(h.dns.servers[0].code, 'unsupported');
    assert.strictEqual(h.dns.status, 'incomplete');
    assert.strictEqual(h.overall, 'unknown');
    assert.strictEqual(writes, 0);
    done();
  });
});

runNext();
