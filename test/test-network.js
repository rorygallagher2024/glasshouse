'use strict';
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var fs = require('fs');
var os = require('os');
var path = require('path');
var util = require('../server/lib/util');
var network = require('../server/lib/network');
var routes = require('../server/lib/routes');

var passed = 0;
var failed = 0;
var queue = [];

function test(name, fn) {
  queue.push({ name: name, fn: fn });
}

function makeTempDir(prefix) {
  if (typeof fs.mkdtempSync === 'function') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  }
  var dir = path.join(os.tmpdir(), prefix + Date.now() + '-' + Math.floor(Math.random() * 100000));
  fs.mkdirSync(dir);
  return dir;
}

function makeBusctlJson(services) {
  var rows = services.map(function (s) {
    var props = {
      Type: { type: 's', data: s.type || 'wifi' },
      State: { type: 's', data: s.state || 'online' },
      Ethernet: { type: 'a{sv}', data: { Interface: { type: 's', data: s.iface || 'wlan0' } } },
      Nameservers: { type: 'as', data: s.nameservers || [] }
    };
    if (s.name) props.Name = { type: 's', data: s.name };
    if (s.configPresent !== false) {
      props['Nameservers.Configuration'] = { type: 'as', data: s.configured || [] };
    }
    return [s.path, props];
  });
  return JSON.stringify({ type: 'a(oa{sv})', data: [rows] });
}

function makeDbusSendOutput(services) {
  var chunks = services.map(function (s) {
    var ns = (s.nameservers || []).map(function (x) { return '               string "' + x + '"'; }).join('\n');
    var cfg = (s.configured || []).map(function (x) { return '               string "' + x + '"'; }).join('\n');
    var cfgEntry = s.configPresent === false ? '' :
      '         dict entry(\n' +
      '            string "Nameservers.Configuration"\n' +
      '            variant             array [\n' +
      (cfg ? cfg + '\n' : '') +
      '            ]\n' +
      '         )\n';
    return '      struct {\n' +
      '         object path "' + s.path + '"\n' +
      '         array [\n' +
      '            dict entry(\n' +
      '               string "Type"\n' +
      '               variant                string "' + (s.type || 'wifi') + '"\n' +
      '            )\n' +
      (s.name ? '            dict entry(\n               string "Name"\n               variant                string "' + s.name + '"\n            )\n' : '') +
      '            dict entry(\n' +
      '               string "State"\n' +
      '               variant                string "' + (s.state || 'online') + '"\n' +
      '            )\n' +
      '            dict entry(\n' +
      '               string "Ethernet"\n' +
      '               variant                array [\n' +
      '                  dict entry(\n' +
      '                     string "Interface"\n' +
      '                     variant                      string "' + (s.iface || 'wlan0') + '"\n' +
      '                  )\n' +
      '               ]\n' +
      '            )\n' +
      '            dict entry(\n' +
      '               string "Nameservers"\n' +
      '               variant                array [\n' +
      (ns ? ns + '\n' : '') +
      '               ]\n' +
      '            )\n' +
      cfgEntry +
      '         ]\n' +
      '      }';
  });
  return 'method return time=1 sender=:1.5 -> destination=:1.99\n   array [\n' + chunks.join('\n') + '\n   ]\n';
}

function makeDnsReply(txId, rcode, ancount) {
  var buf = util.allocBuffer(16);
  buf[0] = (txId >> 8) & 0xff;
  buf[1] = txId & 0xff;
  buf[2] = 0x81;
  buf[3] = 0x80 | (rcode & 0x0f);
  buf[4] = 0; buf[5] = 1;
  buf[6] = (ancount >> 8) & 0xff;
  buf[7] = ancount & 0xff;
  return buf;
}

function mockHttpCall(method, urlPath, headers, body, cb) {
  var req = new EventEmitter();
  req.method = method;
  req.url = urlPath;
  req.headers = headers || { host: '127.0.0.1:8080' };
  req.socket = { remoteAddress: '127.0.0.1' };
  req.connection = req.socket;
  var res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead: function (code, hdrs) {
      this.statusCode = code;
      this.headers = hdrs || {};
    },
    end: function (data) {
      this.body = data ? String(data) : '';
      cb(this);
    }
  };
  routes.handleRequest(req, res);
  if (body !== undefined && body !== null) {
    setImmediate(function () {
      req.emit('data', util.toBuffer(typeof body === 'string' ? body : JSON.stringify(body)));
      req.emit('end');
    });
  } else {
    setImmediate(function () { req.emit('end'); });
  }
}

function makeMockEnv(opts) {
  opts = opts || {};
  var state = {
    dhcpServers: (opts.dhcpServers || ['192.168.1.1']).slice(0),
    configured: (opts.configured || []).slice(0),
    configPresent: opts.configPresent !== false,
    iface: opts.iface || 'wlan0',
    ssid: opts.ssid || 'HomeWiFi',
    servicePath: opts.servicePath || '/net/connman/service/wifi_001122334455_486f6d65_managed_psk',
    connected: opts.connected !== false,
    writes: [],
    setPropertyDelayReads: opts.setPropertyDelayReads || 0,
    dhcpDelayReads: opts.dhcpDelayReads || 0,
    readsAfterWrite: 0
  };
  var luna = function (uri, payload, cb) {
    if (/connectionmanager\/getstatus$/i.test(uri)) {
      if (!state.connected) return cb({ returnValue: true, wired: { state: 'disconnected' }, wifi: { state: 'disconnected' } });
      return cb({
        returnValue: true,
        wired: { state: 'disconnected' },
        wifi: { state: 'connected', interfaceName: state.iface, ssid: state.ssid, ipAddress: '192.168.1.50', dns1: state.configured[0] || state.dhcpServers[0] }
      });
    }
    cb({ returnValue: false, errorText: 'Unknown method' });
  };
  var execFile = function (bin, args, execOpts, cb) {
    if (args.indexOf('GetServices') !== -1) {
      state.readsAfterWrite++;
      var effective;
      if (state.configured.length) {
        effective = state.configured.slice(0);
      } else if (state.dhcpDelayReads > 0 && state.readsAfterWrite <= state.dhcpDelayReads) {
        effective = [];
      } else {
        effective = state.dhcpServers.slice(0);
      }
      var list = [{
        path: state.servicePath,
        type: 'wifi',
        name: state.ssid,
        state: state.connected ? 'online' : 'idle',
        iface: state.iface,
        nameservers: effective,
        configured: state.configured,
        configPresent: state.configPresent
      }];
      if (opts.extraDisconnectedProfile) {
        list.unshift({
          path: '/net/connman/service/wifi_stale_profile',
          type: 'wifi',
          name: state.ssid,
          state: 'idle',
          iface: state.iface,
          nameservers: ['10.0.0.1'],
          configured: ['10.0.0.1'],
          configPresent: true
        });
      }
      return cb(null, makeBusctlJson(list), '');
    }
    if (args.indexOf('SetProperty') !== -1) {
      var idx = args.indexOf('as');
      var count = parseInt(args[idx + 1], 10);
      var written = args.slice(idx + 2, idx + 2 + count);
      state.writes.push(written.slice(0));
      state.readsAfterWrite = 0;
      if (opts.failSetProperty) return cb(new Error('Permission denied'), '', 'Permission denied');
      if (opts.ignoreWrite !== true) {
        state.configured = written.slice(0);
      }
      return cb(null, '', '');
    }
    cb(new Error('unexpected execFile'), '', '');
  };
  return { state: state, luna: luna, execFile: execFile };
}

test('validateDnsServers rejects invalid, loopback, multicast, link-local IPv6, and >3 servers', function (done) {
  assert.strictEqual(network.validateDnsServers([]).ok, false);
  assert.strictEqual(network.validateDnsServers(['not-an-ip']).ok, false);
  assert.strictEqual(network.validateDnsServers(['0.0.0.0']).ok, false);
  assert.strictEqual(network.validateDnsServers(['127.0.0.1']).ok, false);
  assert.strictEqual(network.validateDnsServers(['::1']).ok, false);
  assert.strictEqual(network.validateDnsServers(['224.0.0.1']).ok, false);
  assert.strictEqual(network.validateDnsServers(['fe80::1']).ok, false, 'link-local IPv6 must be rejected');
  assert.strictEqual(network.validateDnsServers(['fe80::1%wlan0']).ok, false);
  assert.strictEqual(network.validateDnsServers(['1.1.1.1', '1.0.0.1', '8.8.8.8', '9.9.9.9']).ok, false);

  var ok = network.validateDnsServers([' 1.1.1.1 ', '1.0.0.1', '1.1.1.1', '2606:4700:4700::1111']);
  assert.strictEqual(ok.ok, true);
  assert.deepEqual(ok.servers, ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111']);
  done();
});

test('buildDnsQueryPacket and parseDnsResponse encode and validate RFC 1035 packets', function (done) {
  var pkt = network.buildDnsQueryPacket(0x1234, 'example.com');
  assert.strictEqual(pkt[0], 0x12);
  assert.strictEqual(pkt[1], 0x34);
  assert.strictEqual(pkt[2], 0x01);
  assert.strictEqual(pkt[5], 1);
  assert.strictEqual(pkt[12], 7); // "example"

  assert.strictEqual(network.parseDnsResponse(makeDnsReply(0x1234, 0, 1), 0x1234).ok, true);
  assert.strictEqual(network.parseDnsResponse(makeDnsReply(0x9999, 0, 1), 0x1234).ok, false);
  assert.strictEqual(network.parseDnsResponse(makeDnsReply(0x1234, 3, 0), 0x1234).ok, false);
  assert.strictEqual(network.parseDnsResponse(makeDnsReply(0x1234, 0, 0), 0x1234).ok, false);
  done();
});

test('parseConnmanServices distinguishes absent vs explicit empty Nameservers.Configuration', function (done) {
  var json = makeBusctlJson([
    { path: '/net/connman/service/wifi_a', name: 'A', nameservers: ['192.168.1.1'], configured: [], configPresent: true },
    { path: '/net/connman/service/wifi_b', name: 'B', nameservers: ['192.168.1.1'], configPresent: false }
  ]);
  var list = network.parseConnmanServices(json);
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].nameserversConfig.present, true);
  assert.strictEqual(list[0].nameserversConfig.empty, true);
  assert.strictEqual(list[1].nameserversConfig.present, false);
  done();
});

test('parseDbusSendServices parses ConnMan dbus-send replies and rejects unbalanced output', function (done) {
  var raw = makeDbusSendOutput([
    { path: '/net/connman/service/wifi_a', name: 'MyNet', iface: 'wlan0', nameservers: ['192.168.1.1'], configured: [] }
  ]);
  var list = network.parseDbusSendServices(raw);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].ssid, 'MyNet');
  assert.strictEqual(list[0].nameserversConfig.empty, true);
  assert.strictEqual(network.parseDbusSendServices('struct { unclosed'), null);
  done();
});

test('getStatus prefers connected ConnMan service over stale disconnected profile', function (done) {
  var env = makeMockEnv({ extraDisconnectedProfile: true, configured: [], dhcpServers: ['192.168.1.1'] });
  network.init({ luna: env.luna, execFile: env.execFile, hasBusctl: true, hasDbusSend: false, resolvPath: '' });
  network.getStatus(function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.supported, true);
    assert.strictEqual(res.state.servicePath, env.state.servicePath);
    assert.strictEqual(res.state.mode, 'automatic');
    assert.deepEqual(res.state.servers, ['192.168.1.1']);
    done();
  });
});

test('dbus-send without verified writes reports read-only unavailable capabilities', function (done) {
  var env = makeMockEnv();
  network.init({
    luna: env.luna,
    hasBusctl: false,
    hasDbusSend: true,
    execFile: function (bin, args, opts, cb) {
      cb(null, makeDbusSendOutput([{ path: env.state.servicePath, name: 'HomeWiFi', iface: 'wlan0', nameservers: ['192.168.1.1'], configured: [] }]), '');
    }
  });
  network.getStatus(function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.supported, false);
    assert.strictEqual(res.capabilities.customDns.status, 'unavailable');
    assert.strictEqual(res.capabilities.automaticDns.status, 'unavailable');
    assert.strictEqual(res.state.mode, 'automatic');
    done();
  });
});

test('setCustomDns rejects unreachable server during preflight without writing', function (done) {
  var env = makeMockEnv();
  network.init({
    luna: env.luna,
    execFile: env.execFile,
    hasBusctl: true,
    resolvPath: '',
    settleDelayMs: 0,
    probeDns: function (srv, host, timeout, cb) {
      cb({ ok: false, code: 'timeout', error: 'timed out' });
    }
  });
  network.setCustomDns(['1.1.1.1'], function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.stage, 'preflight');
    assert.strictEqual(env.state.writes.length, 0);
    done();
  });
});

test('setCustomDns verifies via local loopback DNS proxy when resolv.conf points to 127.0.0.1', function (done) {
  var env = makeMockEnv();
  var probed = [];
  network.init({
    luna: env.luna,
    execFile: env.execFile,
    hasBusctl: true,
    settleDelayMs: 0,
    resolvPath: '/mock/resolv.conf',
    readFileSync: function () { return '# Generated by Connection Manager\nnameserver ::1\nnameserver 127.0.0.1\n'; },
    probeDns: function (srv, host, timeout, cb) {
      probed.push(srv);
      cb({ ok: true, latencyMs: 12 });
    }
  });
  network.setCustomDns(['1.1.1.1', '1.0.0.1'], function (res) {
    assert.strictEqual(res.ok, true);
    assert.deepEqual(env.state.writes, [['1.1.1.1', '1.0.0.1']]);
    assert.deepEqual(probed, ['1.1.1.1', '1.0.0.1', '127.0.0.1'], 'preflight probes targets, post-apply probes local proxy');
    done();
  });
});

test('setCustomDns rolls back to exact original custom servers when post-apply verification fails', function (done) {
  var env = makeMockEnv({ configured: ['9.9.9.9'] });
  var calls = 0;
  network.init({
    luna: env.luna,
    execFile: env.execFile,
    hasBusctl: true,
    settleDelayMs: 0,
    resolvPath: '/mock/resolv.conf',
    readFileSync: function () { return 'nameserver 127.0.0.1\n'; },
    probeDns: function (srv, host, timeout, cb) {
      calls++;
      if (srv === '1.1.1.1') return cb({ ok: true, latencyMs: 5 });
      if (srv === '127.0.0.1' && calls === 2) return cb({ ok: false, code: 'timeout', error: 'proxy failed' });
      cb({ ok: true, latencyMs: 8 });
    }
  });
  network.setCustomDns(['1.1.1.1'], function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.stage, 'health');
    assert.strictEqual(res.rollback.ok, true);
    assert.deepEqual(env.state.writes, [['1.1.1.1'], ['9.9.9.9']]);
    assert.deepEqual(env.state.configured, ['9.9.9.9']);
    done();
  });
});

test('restoreAutomaticDns waits for DHCP servers to repopulate before verifying', function (done) {
  var env = makeMockEnv({ configured: ['1.1.1.1'], dhcpServers: ['192.168.1.1'], dhcpDelayReads: 2 });
  network.init({
    luna: env.luna,
    execFile: env.execFile,
    hasBusctl: true,
    settleDelayMs: 0,
    settleAttempts: 4,
    resolvPath: '',
    probeDns: function (srv, host, timeout, cb) {
      assert.strictEqual(srv, '192.168.1.1');
      cb({ ok: true, latencyMs: 4 });
    }
  });
  network.restoreAutomaticDns(function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.mode, 'automatic');
    assert.deepEqual(env.state.writes, [[]]);
    assert.deepEqual(res.state.servers, ['192.168.1.1']);
    done();
  });
});

test('failed rollback persists criticalError and dismissCriticalError clears it', function (done) {
  var tmp = makeTempDir('gh-net-');
  var env = makeMockEnv({ configured: ['9.9.9.9'] });
  var writeNum = 0;
  network.init({
    luna: env.luna,
    stateDir: tmp,
    hasBusctl: true,
    settleDelayMs: 0,
    resolvPath: '',
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        writeNum++;
        if (writeNum === 2) return cb(new Error('rollback write failed'), '', 'rollback write failed');
      }
      env.execFile(bin, args, opts, cb);
    },
    probeDns: function (srv, host, timeout, cb) {
      if (writeNum === 0) return cb({ ok: true, latencyMs: 5 });
      cb({ ok: false, code: 'timeout', error: 'post-apply failed' });
    }
  });
  network.setCustomDns(['1.1.1.1'], function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.rollback.ok, false);
    network.getStatus(function (st) {
      assert.ok(st.criticalError && st.criticalError.message);
      assert.strictEqual(fs.existsSync(path.join(tmp, 'network-dns-critical.json')), true);
      network.dismissCriticalError();
      assert.strictEqual(fs.existsSync(path.join(tmp, 'network-dns-critical.json')), false);
      network.getStatus(function (st2) {
        assert.strictEqual(st2.criticalError, null);
        try { fs.rmdirSync(tmp); } catch (e) {}
        done();
      });
    });
  });
});

test('overlapping DNS transactions return busy: true', function (done) {
  var env = makeMockEnv();
  var release = null;
  network.init({
    luna: env.luna,
    hasBusctl: true,
    settleDelayMs: 0,
    resolvPath: '',
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('SetProperty') !== -1) {
        release = function () { env.execFile(bin, args, opts, cb); };
        return;
      }
      env.execFile(bin, args, opts, cb);
    },
    probeDns: function (srv, host, timeout, cb) { cb({ ok: true, latencyMs: 5 }); }
  });
  var firstDone = false;
  network.setCustomDns(['1.1.1.1'], function (r1) {
    firstDone = true;
    assert.strictEqual(r1.ok, true);
    done();
  });
  setImmediate(function () {
    assert.strictEqual(firstDone, false);
    network.restoreAutomaticDns(function (r2) {
      assert.strictEqual(r2.ok, false);
      assert.strictEqual(r2.busy, true);
      release();
    });
  });
});

test('HTTP routes enforce allowControl, JSON Content-Type, and dismiss endpoint', function (done) {
  var env = makeMockEnv();
  network.init({
    luna: env.luna,
    execFile: env.execFile,
    hasBusctl: true,
    settleDelayMs: 0,
    resolvPath: '',
    probeDns: function (srv, host, timeout, cb) { cb({ ok: true, latencyMs: 5 }); }
  });
  var cfg = { allowControl: false };
  routes.init({ config: cfg, networkManager: network });

  mockHttpCall('GET', '/api/network/dns', { host: '127.0.0.1:8080' }, null, function (r1) {
    assert.strictEqual(r1.statusCode, 200);
    var d1 = JSON.parse(r1.body);
    assert.strictEqual(d1.ok, true);
    assert.strictEqual(d1.writable, false);

    mockHttpCall('POST', '/api/network/dns', { host: '127.0.0.1:8080', 'content-type': 'application/json' }, { mode: 'custom', servers: ['1.1.1.1'] }, function (r2) {
      assert.strictEqual(r2.statusCode, 403);

      cfg.allowControl = true;
      mockHttpCall('POST', '/api/network/dns', { host: '127.0.0.1:8080', 'content-type': 'text/plain' }, '{}', function (r3) {
        assert.strictEqual(r3.statusCode, 415);

        mockHttpCall('POST', '/api/network/dns/dismiss', { host: '127.0.0.1:8080', 'content-type': 'application/json' }, '{}', function (r4) {
          assert.strictEqual(r4.statusCode, 200);
          assert.strictEqual(JSON.parse(r4.body).ok, true);

          mockHttpCall('GET', '/api/network/dns/health', { host: '127.0.0.1:8080' }, null, function (r5) {
            assert.strictEqual(r5.statusCode, 404, 'unsolicited health endpoint is removed');
            done();
          });
        });
      });
    });
  });
});

function runNext() {
  if (!queue.length) {
    console.log('\ntest-network.js: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
  }
  var item = queue.shift();
  try {
    item.fn(function () {
      passed++;
      console.log('PASS: ' + item.name);
      runNext();
    });
  } catch (e) {
    failed++;
    console.error('FAIL: ' + item.name);
    console.error(e && e.stack ? e.stack : e);
    runNext();
  }
}

runNext();
