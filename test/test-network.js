'use strict';
/*
 * Unit tests for lib/network.js: validation, presets, subnet mismatch checks,
 * password hygiene, overwrite guard, IPv6 preservation, safe rollback, DHCP
 * restore, Wi-Fi scan/connect/disconnect/forget/auto-connect, and capability
 * fallbacks. Strictly mocked Luna and busctl — touches no real network.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var network = require('../server/lib/network');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gh-net-'));
}

function rmrf(dir) {
  try {
    fs.readdirSync(dir).forEach(function (f) {
      fs.unlinkSync(path.join(dir, f));
    });
    fs.rmdirSync(dir);
  } catch (e) {}
}

function fakeConnmanServices(extra) {
  var rows = [
    [
      '/net/connman/service/wifi_home_psk',
      {
        Type: { data: 'wifi' },
        Name: { data: 'HomeWiFi' },
        State: { data: 'online' },
        Strength: { data: 82 },
        Favorite: { data: true },
        AutoConnect: { data: true },
        Security: { data: ['psk'] },
        Ethernet: { data: { Interface: { data: 'wlan0' } } },
        Nameservers: { data: ['192.168.1.1'] },
        'Nameservers.Configuration': { data: [] }
      }
    ],
    [
      '/net/connman/service/wifi_guest_open',
      {
        Type: { data: 'wifi' },
        Name: { data: 'GuestNet' },
        State: { data: 'idle' },
        Strength: { data: 55 },
        Favorite: { data: false },
        AutoConnect: { data: false },
        Security: { data: [] },
        Ethernet: { data: { Interface: { data: 'wlan0' } } },
        Nameservers: { data: [] },
        'Nameservers.Configuration': { data: [] }
      }
    ]
  ];
  if (extra) rows = rows.concat(extra);
  return JSON.stringify({ data: [rows] });
}

var cmStatusFixture = {
  returnValue: true,
  isInternetConnectionAvailable: true,
  isInternetHttpConnectionAvailable: true,
  wifi: {
    state: 'connected',
    ssid: 'HomeWiFi',
    interfaceName: 'wlan0',
    method: 'dhcp',
    ipAddress: '192.168.1.50',
    netmask: '255.255.255.0',
    gateway: '192.168.1.1',
    dns1: '192.168.1.1',
    ipv6: { method: 'auto', ipAddress: 'fe80::1', prefixLength: 64 }
  },
  wired: { state: 'disconnected' }
};

var passed = 0;
function test(name, fn) {
  var dir = makeTempDir();
  try {
    fn(dir);
    passed++;
  } finally {
    network.resetLearned();
    rmrf(dir);
  }
}

// 1. Validation tests
test('validateIPv4Config accepts dhcp and valid manual', function () {
  assert.strictEqual(network.validateIPv4Config({ method: 'dhcp' }).ok, true);
  var ok = network.validateIPv4Config({
    method: 'manual',
    address: '192.168.1.3',
    netmask: '255.255.255.0',
    gateway: '192.168.1.1'
  });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.address, '192.168.1.3');
});

test('validateIPv4Config rejects bad ip, non-contiguous mask, and outside gateway', function () {
  assert.strictEqual(network.validateIPv4Config({ method: 'manual', address: '999.1.1.1', netmask: '255.255.255.0', gateway: '192.168.1.1' }).ok, false);
  assert.strictEqual(network.validateIPv4Config({ method: 'manual', address: '127.0.0.1', netmask: '255.255.255.0', gateway: '127.0.0.2' }).ok, false);
  assert.strictEqual(network.validateIPv4Config({ method: 'manual', address: '192.168.1.3', netmask: '255.0.255.0', gateway: '192.168.1.1' }).ok, false);
  assert.strictEqual(network.validateIPv4Config({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '10.0.0.1' }).ok, false);
  assert.strictEqual(network.validateIPv4Config({ method: 'manual', address: '192.168.1.0', netmask: '255.255.255.0', gateway: '192.168.1.1' }).ok, false);
  assert.strictEqual(network.validateIPv4Config({ method: 'manual', address: '192.168.1.1', netmask: '255.255.255.0', gateway: '192.168.1.1' }).ok, false);
});

test('validateDnsList deduplicates and enforces max 3', function () {
  var r = network.validateDnsList(['1.1.1.1', '1.0.0.1', '1.1.1.1']);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.dns, ['1.1.1.1', '1.0.0.1']);
  assert.strictEqual(network.validateDnsList(['1.1.1.1', '1.0.0.1', '8.8.8.8', '9.9.9.9']).ok, false);
  assert.strictEqual(network.validateDnsList(['not-an-ip']).ok, false);
  assert.deepStrictEqual(network.validateDnsList([]).dns, []);
});

test('presets expose Cloudflare DNS and optional 192.168.1.3 static preset', function () {
  assert.deepStrictEqual(network.PRESET_CLOUDFLARE_DNS, ['1.1.1.1', '1.0.0.1']);
  assert.strictEqual(network.PRESET_STATIC_IPV4.ip, '192.168.1.3');
  assert.strictEqual(network.PRESET_STATIC_IPV4.netmask, '255.255.255.0');
  assert.strictEqual(network.PRESET_STATIC_IPV4.gateway, '192.168.1.1');
});

// 2. Subnet mismatch warning
test('setIPv4 warns on subnet mismatch unless confirmMismatch is set', function (dir) {
  var calls = [];
  var timers = [];
  network.init({
    stateDir: dir,
    hasBusctl: false,
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function () {},
    luna: function (uri, payload, cb) {
      calls.push({ uri: uri, payload: payload });
      if (/getStatus$/.test(uri)) {
        return cb({
          returnValue: true,
          wifi: { state: 'connected', ssid: 'Office', interfaceName: 'wlan0', method: 'dhcp', ipAddress: '10.0.0.42', netmask: '255.255.255.0', gateway: '10.0.0.1', dns1: '10.0.0.1' }
        });
      }
      cb({ returnValue: true });
    }
  });

  var warned;
  network.setIPv4({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1' }, function (r) { warned = r; });
  assert.strictEqual(warned.ok, false);
  assert.strictEqual(warned.warning, 'subnetMismatch');
  assert.strictEqual(warned.requiresConfirm, true);
  assert.strictEqual(calls.filter(function (c) { return /setipv4$/.test(c.uri); }).length, 0);
});

// 3. Static IPv4 rollback timer & confirm & IPv6 preservation
test('setIPv4 arms rollback timer and reverts if unconfirmed, never touching IPv6', function (dir) {
  var calls = [];
  var timers = [];
  var cleared = [];
  network.init({
    stateDir: dir,
    hasBusctl: false,
    rollbackMs: 30000,
    now: function () { return 1000; },
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function (id) { cleared.push(id); },
    luna: function (uri, payload, cb) {
      calls.push({ uri: uri, payload: payload });
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      cb({ returnValue: true });
    }
  });

  var res;
  network.setIPv4({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1' }, function (r) { res = r; });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.pendingRollback.active, true);
  assert.strictEqual(timers.length, 1);

  // Trigger rollback timeout.
  timers[0]();
  var ipv4Calls = calls.filter(function (c) { return /setipv4$/.test(c.uri); });
  assert.strictEqual(ipv4Calls.length, 2);
  assert.strictEqual(ipv4Calls[0].payload.method, 'manual');
  assert.strictEqual(ipv4Calls[0].payload.ssid, 'HomeWiFi');
  assert.strictEqual(ipv4Calls[1].payload.method, 'dhcp');
  // Never call any IPv6 write method.
  assert.strictEqual(calls.filter(function (c) { return /ipv6/i.test(c.uri); }).length, 0);

  // Confirm cancels timer on a new change.
  network.setIPv4({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1' }, function () {});
  var confirmed;
  network.confirmChange(function (r) { confirmed = r; });
  assert.strictEqual(confirmed.ok, true);
  assert.strictEqual(confirmed.confirmed, true);
  assert.strictEqual(cleared.length, 1);
});

// 4. Restore DHCP & DNS
test('restoreDhcp resets IPv4 to dhcp and clears DNS override', function (dir) {
  var calls = [];
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      calls.push({ uri: uri, payload: payload });
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      cb({ returnValue: true });
    }
  });
  var res;
  network.restoreDhcp({}, function (r) { res = r; });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.method, 'dhcp');
  assert.strictEqual(calls[1].uri, 'com.webos.service.connectionmanager/setipv4');
  assert.strictEqual(calls[1].payload.method, 'dhcp');
  assert.strictEqual(calls[2].uri, 'com.webos.service.connectionmanager/setdns');
  assert.deepStrictEqual(calls[2].payload.dns, []);
});

// 5. Wi-Fi connect overwrite guard & password hygiene
test('connectWifi requires overwriteSaved for saved networks and never returns passwords', function (dir) {
  var calls = [];
  var secret = 'SuperSecretPass123';
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      cb(null, fakeConnmanServices(), '');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      calls.push({ uri: uri, payload: payload });
      cb({ returnValue: true });
    }
  });

  var blocked;
  network.connectWifi({ ssid: 'HomeWiFi', password: secret, securityType: 'psk' }, function (r) { blocked = r; });
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(blocked.needsOverwriteConfirm, true);
  assert.strictEqual(JSON.stringify(blocked).indexOf(secret), -1);
  assert.strictEqual(calls.length, 0);

  var ok;
  network.connectWifi({ ssid: 'HomeWiFi', password: secret, securityType: 'psk', overwriteSaved: true }, function (r) { ok = r; });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(JSON.stringify(ok).indexOf(secret), -1);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].uri, 'com.webos.service.wifi/connect');
});

test('connectWifi falls back from com.webos.service.wifi to com.palm.wifi', function (dir) {
  var uris = [];
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'connected', ssid: 'CafeOpen' } });
      uris.push(uri);
      if (uri === 'com.webos.service.wifi/connect') {
        return cb({ returnValue: false, errorText: 'Service does not exist' });
      }
      cb({ returnValue: true });
    }
  });
  var res;
  network.connectWifi({ ssid: 'CafeOpen', securityType: 'none' }, function (r) { res = r; });
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(uris, ['com.webos.service.wifi/connect', 'com.palm.wifi/connect']);
});

// 6. Wi-Fi scan merges and sorts connected first, then saved, then signal
test('scanWifi merges Luna and ConnMan results and sorts properly', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) { cb(null, fakeConnmanServices(), ''); },
    luna: function (uri, payload, cb) {
      cb({
        returnValue: true,
        foundNetworks: [
          { networkInfo: { ssid: 'StrongOpen', signalStrength: 95, availableSecurityTypes: ['none'] } },
          { networkInfo: { ssid: 'HomeWiFi', signalStrength: 82, availableSecurityTypes: ['psk'], connectState: 'ipConfigured', profileId: 1 } }
        ]
      });
    }
  });
  var out;
  network.scanWifi(function (r) { out = r; });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.networks[0].ssid, 'HomeWiFi');
  assert.strictEqual(out.networks[0].connected, true);
  assert.strictEqual(out.networks[1].ssid, 'StrongOpen');
  assert.strictEqual(out.networks[2].ssid, 'GuestNet');
});

var cmStatusWithEthFixture = {
  returnValue: true,
  isInternetConnectionAvailable: true,
  isInternetHttpConnectionAvailable: true,
  wifi: cmStatusFixture.wifi,
  wired: { state: 'connected', interfaceName: 'eth0', method: 'dhcp', ipAddress: '192.168.1.40', netmask: '255.255.255.0', gateway: '192.168.1.1', dns1: '192.168.1.1' }
};

var ethOnlineConnman = [
  ['/net/connman/service/ethernet_lan_cable', {
    Type: { data: 'ethernet' },
    Name: { data: 'Wired' },
    State: { data: 'online' },
    Favorite: { data: true },
    Ethernet: { data: { Interface: { data: 'eth0' } } }
  }]
];

// 7. Disconnect, forget, and auto-connect via ConnMan D-Bus
test('disconnect, forget, and setAutoConnect call net.connman.Service', function (dir) {
  var busCalls = [];
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      busCalls.push(args);
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(ethOnlineConnman), '');
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusWithEthFixture);
      cb({ returnValue: true });
    }
  });

  var d;
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk' }, function (r) { d = r; });
  assert.strictEqual(d.ok, true);
  assert.ok(busCalls.some(function (a) { return a.indexOf('Disconnect') !== -1; }));

  var f;
  network.forgetWifi({ servicePath: '/net/connman/service/wifi_home_psk' }, function (r) { f = r; });
  assert.strictEqual(f.ok, true);
  assert.ok(busCalls.some(function (a) { return a.indexOf('Remove') !== -1; }));

  var a;
  network.setAutoConnect({ servicePath: '/net/connman/service/wifi_home_psk', enabled: false }, function (r) { a = r; });
  assert.strictEqual(a.ok, true);
  assert.ok(busCalls.some(function (a) { return a.indexOf('AutoConnect') !== -1; }));
});

// 8. Graceful fallback when busctl is unavailable
test('setAutoConnect reports unsupported when busctl is absent', function (dir) {
  network.init({ stateDir: dir, hasBusctl: false, luna: function (u, p, cb) { cb({ returnValue: true }); } });
  var r;
  network.setAutoConnect({ ssid: 'HomeWiFi', enabled: true }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);
  assert.ok(/not supported/i.test(r.error));
});

// 9. Status reports capabilities and never leaks secrets
test('getStatus returns capabilities, presets, savedWifi, and IPv6 read-only', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) { cb(null, fakeConnmanServices(), ''); },
    luna: function (uri, payload, cb) { cb(cmStatusFixture); }
  });
  var out;
  network.getStatus(function (r) { out = r; });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.capabilities.ipv6Preserved, true);
  assert.strictEqual(out.capabilities.autoConnect, true);
  assert.strictEqual(out.status.active.ipv6.address, 'fe80::1');
  assert.strictEqual(out.savedWifi.length, 1);
  assert.strictEqual(out.savedWifi[0].ssid, 'HomeWiFi');
  assert.deepStrictEqual(out.presets.dnsCloudflare, ['1.1.1.1', '1.0.0.1']);
  assert.strictEqual(out.presets.staticIpv4.ip, '192.168.1.3');
  assert.strictEqual(out.rollbackMs, 30000);
});

// 10. ConnMan DNS fallback when Luna status omits DNS
test('getStatus falls back to ConnMan Nameservers and distinguishes empty vs unavailable', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      cb(null, JSON.stringify({
        data: [[
          [
            '/net/connman/service/wifi_home_psk',
            {
              Type: { data: 'wifi' },
              Name: { data: 'HomeWiFi' },
              State: { data: 'online' },
              Strength: { data: 80 },
              Favorite: { data: true },
              AutoConnect: { data: true },
              Security: { data: ['psk'] },
              Ethernet: { data: { Interface: { data: 'wlan0' } } },
              Nameservers: { data: ['9.9.9.9'] },
              'Nameservers.Configuration': { data: [] }
            }
          ]
        ]]
      }), '');
    },
    luna: function (uri, payload, cb) {
      cb({
        returnValue: true,
        wifi: { state: 'connected', ssid: 'HomeWiFi', interfaceName: 'wlan0', method: 'dhcp', ipAddress: '192.168.1.50', netmask: '255.255.255.0', gateway: '192.168.1.1' }
      });
    }
  });
  var out;
  network.getStatus(function (r) { out = r; });
  assert.deepStrictEqual(out.status.active.dns, ['9.9.9.9']);
  assert.strictEqual(out.status.active.dnsSource, 'connman');

  // When busctl is unavailable and Luna omits DNS, dnsSource is 'unavailable' (never Cloudflare preset).
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) {
        return cb({
          returnValue: true,
          wifi: { state: 'connected', ssid: 'HomeWiFi', interfaceName: 'wlan0', method: 'dhcp', ipAddress: '192.168.1.50', netmask: '255.255.255.0', gateway: '192.168.1.1' }
        });
      }
      cb({ returnValue: true, foundNetworks: [] });
    }
  });
  var out2;
  network.getStatus(function (r) { out2 = r; });
  assert.deepStrictEqual(out2.status.active.dns, []);
  assert.strictEqual(out2.status.active.dnsSource, 'unavailable');
});

// 11. Saved Wi-Fi fallback to getNetworks without misrepresenting scanned-only APs
test('getStatus falls back to wifi/getNetworks for saved networks only', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'disconnected' } });
      if (/getNetworks$/.test(uri)) {
        return cb({
          returnValue: true,
          foundNetworks: [
            { networkInfo: { ssid: 'SavedHome', profileId: 1, signalStrength: 70, availableSecurityTypes: ['psk'] } },
            { networkInfo: { ssid: 'NeighborAP', signalStrength: 90, availableSecurityTypes: ['psk'] } }
          ]
        });
      }
      cb({ returnValue: false, errorText: 'Unexpected' });
    }
  });
  var out;
  network.getStatus(function (r) { out = r; });
  assert.strictEqual(out.savedWifi.length, 1);
  assert.strictEqual(out.savedWifi[0].ssid, 'SavedHome');
});

// 12. Rollback with no backup falls back to DHCP; DNS reset failure reports partial
test('rollbackNow falls back to DHCP and reports partial when DNS reset fails', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      if (/setipv4$/.test(uri)) return cb({ returnValue: true });
      if (/setdns$/.test(uri)) return cb({ returnValue: false, errorCode: 9, errorText: 'Invalid schema' });
      cb({ returnValue: true });
    }
  });
  var out;
  network.rollbackNow(function (r) { out = r; });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.partial, true);
  assert.strictEqual(out.ipv4Restored, true);
  assert.strictEqual(out.dnsReset, false);
  assert.ok(/Invalid schema/i.test(out.warning));
});

// 13. Restore DHCP clears DNS via ConnMan Nameservers.Configuration when busctl is available
test('restoreDhcp clears DNS via ConnMan Nameservers.Configuration when available', function (dir) {
  var busCalls = [];
  var lunaCalls = [];
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      busCalls.push(args);
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(), '');
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) {
      lunaCalls.push({ uri: uri, payload: payload });
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      cb({ returnValue: true });
    }
  });
  var res;
  network.restoreDhcp({}, function (r) { res = r; });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.dnsReset, true);
  assert.ok(busCalls.some(function (a) { return a.indexOf('Nameservers.Configuration') !== -1; }));
  assert.strictEqual(lunaCalls.filter(function (c) { return /setdns$/.test(c.uri); }).length, 0);
});

// 14. Rollback reconnects Wi-Fi only when disconnected from snapshot SSID
test('rollbackNow reconnects Wi-Fi when snapshot SSID is disconnected', function (dir) {
  var calls = [];
  var connected = true;
  network.init({
    stateDir: dir,
    hasBusctl: false,
    rollbackMs: 30000,
    setTimeout: function () { return 1; },
    clearTimeout: function () {},
    luna: function (uri, payload, cb) {
      calls.push({ uri: uri, payload: payload });
      if (/getStatus$/.test(uri)) {
        if (connected) return cb(cmStatusFixture);
        return cb({ returnValue: true, wifi: { state: 'disconnected' }, wired: { state: 'disconnected' } });
      }
      cb({ returnValue: true });
    }
  });
  network.setIPv4({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1' }, function () {});
  // Simulate Wi-Fi dropping after bad manual IP.
  connected = false;
  var out;
  network.rollbackNow(function (r) { out = r; });
  assert.strictEqual(out.reconnected, true);
  assert.strictEqual(calls.filter(function (c) { return /wifi\/connect$/.test(c.uri); }).length, 1);
});

// 15. Distinct DNS property states: absent vs empty vs filtered-only vs connman vs connman-configured
test('mergeDnsFromConnman distinguishes absent, empty, filtered-only, effective, and configured DNS', function (dir) {
  function runWithProps(props) {
    network.init({
      stateDir: dir,
      hasBusctl: true,
      execFile: function (bin, args, opts, cb) {
        props.Type = { data: 'wifi' };
        props.Name = { data: 'HomeWiFi' };
        props.State = { data: 'online' };
        props.Favorite = { data: true };
        props.Ethernet = { data: { Interface: { data: 'wlan0' } } };
        cb(null, JSON.stringify({ data: [[['/net/connman/service/wifi_home_psk', props]]] }), '');
      },
      luna: function (uri, payload, cb) {
        cb({
          returnValue: true,
          wifi: { state: 'connected', ssid: 'HomeWiFi', interfaceName: 'wlan0', method: 'dhcp', ipAddress: '192.168.1.50', netmask: '255.255.255.0', gateway: '192.168.1.1' }
        });
      }
    });
    var res;
    network.getStatus(function (r) { res = r; });
    return res.status.active;
  }

  // Absent properties -> 'unavailable' (NOT 'empty').
  var absent = runWithProps({});
  assert.strictEqual(absent.dnsSource, 'unavailable');
  assert.deepStrictEqual(absent.dns, []);

  // Explicitly empty Nameservers -> 'empty'.
  var empty = runWithProps({ Nameservers: { data: [] } });
  assert.strictEqual(empty.dnsSource, 'empty');
  assert.deepStrictEqual(empty.dns, []);

  // Filtered-only (IPv6 only) -> 'unsupported'.
  var v6Only = runWithProps({ Nameservers: { data: ['2606:4700:4700::1111'] } });
  assert.strictEqual(v6Only.dnsSource, 'unsupported');
  assert.deepStrictEqual(v6Only.dns, []);

  // Effective Nameservers beats Nameservers.Configuration.
  var eff = runWithProps({ Nameservers: { data: ['9.9.9.9'] }, 'Nameservers.Configuration': { data: ['8.8.8.8'] } });
  assert.strictEqual(eff.dnsSource, 'connman');
  assert.deepStrictEqual(eff.dns, ['9.9.9.9']);

  // Configured only (Nameservers absent) -> 'connman-configured'.
  var cfgOnly = runWithProps({ 'Nameservers.Configuration': { data: ['8.8.8.8'] } });
  assert.strictEqual(cfgOnly.dnsSource, 'connman-configured');
  assert.deepStrictEqual(cfgOnly.dns, ['8.8.8.8']);
});

// 16. Combined DNS reset diagnostics preserve both ConnMan and Luna error reasons and keep backup
test('restoreDhcp preserves both ConnMan and Luna DNS reset errors and keeps backup', function (dir) {
  var backupPath = path.join(dir, 'network-backup.json');
  fs.writeFileSync(backupPath, JSON.stringify({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1', dns: ['1.1.1.1'] }));
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(), '');
      cb(new Error('ConnMan D-Bus denied'), '', 'ConnMan D-Bus denied');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      if (/setipv4$/.test(uri)) return cb({ returnValue: true });
      if (/setdns$/.test(uri)) return cb({ returnValue: false, errorCode: 9, errorText: 'Schema error' });
      cb({ returnValue: true });
    }
  });
  var res;
  network.restoreDhcp({}, function (r) { res = r; });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.partial, true);
  assert.strictEqual(res.ipv4Restored, true);
  assert.strictEqual(res.dnsReset, false);
  assert.ok(/ConnMan D-Bus denied/.test(res.dnsDetails.connmanError));
  assert.ok(/Schema error/.test(res.dnsDetails.lunaError));
  assert.strictEqual(fs.existsSync(backupPath), true);
});

// 17. Snapshot restoration handles partial IPv4 failure and ConnMan Connect fallback
test('rollbackNow continues recovery on IPv4 failure and falls back to ConnMan Connect', function (dir) {
  var busCalls = [];
  network.init({
    stateDir: dir,
    hasBusctl: true,
    rollbackMs: 30000,
    setTimeout: function () { return 1; },
    clearTimeout: function () {},
    execFile: function (bin, args, opts, cb) {
      busCalls.push(args);
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(), '');
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'disconnected' } });
      if (/setipv4$/.test(uri)) return cb({ returnValue: false, errorText: 'setipv4 refused' });
      if (/setdns$/.test(uri)) return cb({ returnValue: true });
      if (/wifi\/connect$/.test(uri)) return cb({ returnValue: false, errorText: 'credentials required' });
      cb({ returnValue: true });
    }
  });
  fs.writeFileSync(path.join(dir, 'network-backup.json'), JSON.stringify({
    iface: 'wifi', interfaceName: 'wlan0', ssid: 'HomeWiFi', method: 'dhcp', dns: ['192.168.1.1']
  }));
  var out;
  network.rollbackNow(function (r) { out = r; });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.partial, true);
  assert.strictEqual(out.ipv4Restored, false);
  assert.strictEqual(out.dnsRestored, true);
  assert.strictEqual(out.reconnected, true);
  assert.ok(busCalls.some(function (a) { return a.indexOf('Connect') !== -1; }));
});

// 18. Failed automatic rollback is surfaced in lastRollbackFailure
test('automatic rollback failure is surfaced in getStatus().lastRollbackFailure', function (dir) {
  var timers = [];
  network.init({
    stateDir: dir,
    hasBusctl: false,
    rollbackMs: 30000,
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function () {},
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      if (/setipv4$/.test(uri)) return cb(payload.method === 'manual' ? { returnValue: true } : { returnValue: false, errorText: 'rollback denied' });
      if (/setdns$/.test(uri)) return cb({ returnValue: false, errorText: 'dns denied' });
      cb({ returnValue: true });
    }
  });
  network.setIPv4({ method: 'manual', address: '192.168.1.3', netmask: '255.255.255.0', gateway: '192.168.1.1' }, function () {});
  timers[0]();
  var st;
  network.getStatus(function (r) { st = r; });
  assert.ok(st.lastRollbackFailure);
  assert.ok(/rollback denied/.test(st.lastRollbackFailure.error));
});

// 19. Structured capability report starts unverified write ops as unknown (not supported)
test('capabilities.report marks unprobed write ops unknown and autoConnect unsupported without busctl', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      cb({ returnValue: false, errorText: 'Unknown method' });
    }
  });
  var out;
  network.getStatus(function (r) { out = r; });
  assert.strictEqual(out.capabilities.report.status.status, 'supported');
  assert.strictEqual(out.capabilities.report.autoConnect.status, 'unavailable');
  assert.strictEqual(out.capabilities.report.wifiScan.status, 'unknown');
  assert.strictEqual(out.capabilities.report.staticIpv4.status, 'unknown');
});

// 20. busctl exists but ConnMan is unavailable -> autoConnect unavailable, no false 'supported'
test('busctl present with ConnMan unavailable does not report supported capabilities', function (dir) {
  var busCalls = [];
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      busCalls.push(args);
      cb(new Error('Failed to connect to bus'), '', 'Failed to connect to bus');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      cb({ returnValue: true, foundNetworks: [] });
    }
  });
  var out;
  network.getStatus(function (r) { out = r; });
  assert.strictEqual(out.capabilities.connmanReachable, false);
  assert.strictEqual(out.capabilities.report.autoConnect.status, 'unavailable');
  assert.strictEqual(out.capabilities.report.wifiDisconnect.status, 'unknown');
  assert.strictEqual(out.capabilities.report.wifiForget.status, 'unknown');
  assert.strictEqual(out.capabilities.report.dnsReset.status, 'unknown');
  // Discovery must never perform write calls.
  assert.ok(busCalls.every(function (a) { return a.indexOf('SetProperty') === -1 && a.indexOf('Disconnect') === -1 && a.indexOf('Remove') === -1; }));
});

// 21. ConnMan reachable, AutoConnect property missing -> unsupported; unrelated caps unaffected
test('missing AutoConnect property marks autoConnect unsupported without affecting unrelated caps', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      cb(null, JSON.stringify({
        data: [[
          ['/net/connman/service/wifi_home_psk', {
            Type: { data: 'wifi' },
            Name: { data: 'HomeWiFi' },
            State: { data: 'online' },
            Favorite: { data: true },
            Security: { data: ['psk'] },
            Ethernet: { data: { Interface: { data: 'wlan0' } } }
          }]
        ]]
      }), '');
    },
    luna: function (uri, payload, cb) { cb(cmStatusFixture); }
  });
  var out;
  network.getStatus(function (r) { out = r; });
  assert.strictEqual(out.capabilities.connmanReachable, true);
  assert.strictEqual(out.capabilities.report.autoConnect.status, 'unsupported');
  assert.strictEqual(out.capabilities.report.wifiScan.status, 'unknown');
  assert.strictEqual(out.capabilities.report.wifiConnect.status, 'unknown');
  assert.strictEqual(out.capabilities.report.dhcp.status, 'unknown');
  assert.strictEqual(out.capabilities.report.dnsReset.status, 'unknown');
});

// 22. Permission denied on setAutoConnect marks unsupported and blocks repeat writes
test('permission denied on setAutoConnect marks unsupported and rejects subsequent calls safely', function (dir) {
  var setCalls = 0;
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(), '');
      if (args.indexOf('SetProperty') !== -1) {
        setCalls++;
        return cb(new Error('Access denied'), '', 'Access denied');
      }
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) { cb(cmStatusFixture); }
  });
  var r1, r2, st;
  network.setAutoConnect({ servicePath: '/net/connman/service/wifi_home_psk', enabled: true }, function (r) { r1 = r; });
  assert.strictEqual(r1.ok, false);
  assert.strictEqual(setCalls, 1);

  network.getStatus(function (r) { st = r; });
  assert.strictEqual(st.capabilities.report.autoConnect.status, 'unsupported');

  network.setAutoConnect({ servicePath: '/net/connman/service/wifi_home_psk', enabled: true }, function (r) { r2 = r; });
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.status, 'unsupported');
  assert.strictEqual(r2.capability, 'autoConnect');
  assert.strictEqual(setCalls, 1);
});

// 23. ConnMan reachable with AutoConnect present still reports 'unknown' before a write succeeds
test('unprobed ConnMan write caps report unknown, not supported, until a call succeeds', function (dir) {
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(), '');
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) { cb(cmStatusFixture); }
  });
  var st1, st2;
  network.getStatus(function (r) { st1 = r; });
  assert.strictEqual(st1.capabilities.report.autoConnect.status, 'unknown');
  assert.strictEqual(st1.capabilities.report.wifiDisconnect.status, 'unknown');
  assert.strictEqual(st1.capabilities.report.wifiForget.status, 'unknown');
  assert.strictEqual(st1.capabilities.report.dnsReset.status, 'unknown');

  network.setAutoConnect({ servicePath: '/net/connman/service/wifi_home_psk', enabled: true }, function () {});
  network.getStatus(function (r) { st2 = r; });
  assert.strictEqual(st2.capabilities.report.autoConnect.status, 'supported');
});

// 24. Finding 1: Reject Ethernet, unknown, unsaved, and mismatched servicePaths
test('servicePath validation rejects Ethernet, unknown, unsaved, and mismatched SSIDs', function (dir) {
  var eth = [
    ['/net/connman/service/ethernet_lan_cable', {
      Type: { data: 'ethernet' },
      Name: { data: 'Wired' },
      State: { data: 'online' },
      Favorite: { data: true },
      Ethernet: { data: { Interface: { data: 'eth0' } } }
    }]
  ];
  var writeCalls = [];
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('GetServices') !== -1) return cb(null, fakeConnmanServices(eth), '');
      writeCalls.push(args);
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusWithEthFixture);
      writeCalls.push([uri]);
      cb({ returnValue: true });
    }
  });

  var r;
  // Ethernet path rejected on all three operations.
  network.disconnectWifi({ servicePath: '/net/connman/service/ethernet_lan_cable' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);
  network.forgetWifi({ servicePath: '/net/connman/service/ethernet_lan_cable' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);
  network.setAutoConnect({ servicePath: '/net/connman/service/ethernet_lan_cable', enabled: false }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);

  // Unknown valid-looking path rejected.
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_nonexistent_psk' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);
  network.forgetWifi({ servicePath: '/net/connman/service/wifi_nonexistent_psk' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);

  // Unsaved Wi-Fi service rejected for forget & autoConnect.
  network.forgetWifi({ servicePath: '/net/connman/service/wifi_guest_open' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);
  network.setAutoConnect({ servicePath: '/net/connman/service/wifi_guest_open', enabled: true }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);

  // Mismatched SSID + servicePath rejected.
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'WrongSSID' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);
  network.forgetWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'WrongSSID' }, function (res) { r = res; });
  assert.strictEqual(r.ok, false);

  // Zero write or Luna calls should have leaked through.
  assert.strictEqual(writeCalls.length, 0);

  // Matching saved Wi-Fi service path + SSID succeeds.
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'HomeWiFi' }, function (res) { r = res; });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(writeCalls.length, 1);
});

// 25. Finding 2: Rollback reconnectStatus distinguishes not_required, reconnected, failed, and DNS failure
test('rollback distinguishes already-connected, reconnected, failed reconnect, and DNS failure', function (dir) {
  var snap = { iface: 'wifi', interfaceName: 'wlan0', ssid: 'HomeWiFi', method: 'dhcp', dns: ['192.168.1.1'] };
  var backupFile = path.join(dir, 'network-backup.json');

  // Case 1: Original SSID remains connected -> ok: true, reconnectStatus: 'not_required'
  fs.writeFileSync(backupFile, JSON.stringify(snap));
  var connectCalls = 0;
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      if (/wifi\/connect$/.test(uri)) { connectCalls++; return cb({ returnValue: true }); }
      cb({ returnValue: true });
    }
  });
  var r1;
  network.rollbackNow(function (r) { r1 = r; });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.partial, false);
  assert.strictEqual(r1.reconnectStatus, 'not_required');
  assert.strictEqual(r1.reconnected, false);
  assert.strictEqual(connectCalls, 0);

  // Case 2: Disconnected & reconnect fails -> ok: false, partial: true, reconnectStatus: 'failed'
  fs.writeFileSync(backupFile, JSON.stringify(snap));
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'disconnected' } });
      if (/wifi\/connect$/.test(uri)) return cb({ returnValue: false, errorText: 'connect failed' });
      cb({ returnValue: true });
    }
  });
  var r2;
  network.rollbackNow(function (r) { r2 = r; });
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.partial, true);
  assert.strictEqual(r2.reconnectStatus, 'failed');
  assert.strictEqual(r2.reconnected, false);

  // Case 3: Already connected, DNS fails -> ok: false, partial: true, dnsRestored: false, not_required
  fs.writeFileSync(backupFile, JSON.stringify(snap));
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      if (/setdns$/.test(uri)) return cb({ returnValue: false, errorText: 'dns refused' });
      cb({ returnValue: true });
    }
  });
  var r3;
  network.rollbackNow(function (r) { r3 = r; });
  assert.strictEqual(r3.ok, false);
  assert.strictEqual(r3.partial, true);
  assert.strictEqual(r3.dnsRestored, false);
  assert.strictEqual(r3.reconnectStatus, 'not_required');

  // Case 4: Disconnected & reconnect succeeds -> ok: true, partial: false, reconnectStatus: 'reconnected', reconnected: true
  fs.writeFileSync(backupFile, JSON.stringify(snap));
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'disconnected' } });
      if (/wifi\/connect$/.test(uri)) return cb({ returnValue: true });
      cb({ returnValue: true });
    }
  });
  var r4;
  network.rollbackNow(function (r) { r4 = r; });
  assert.strictEqual(r4.ok, true);
  assert.strictEqual(r4.partial, false);
  assert.strictEqual(r4.reconnectStatus, 'reconnected');
  assert.strictEqual(r4.reconnected, true);
});

// 26. Fail closed when servicePath + ssid are supplied and ConnMan is unavailable; retain SSID-only fallback
test('disconnectWifi and forgetWifi fail closed with servicePath when ConnMan unavailable, allow SSID-only fallback', function (dir) {
  var lunaCalls = [];
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusWithEthFixture);
      lunaCalls.push({ uri: uri, payload: payload });
      cb({ returnValue: true });
    }
  });

  // With servicePath + ssid and ConnMan unavailable -> reject, zero Luna writes.
  var d1, f1;
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'HomeWiFi' }, function (r) { d1 = r; });
  network.forgetWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'HomeWiFi' }, function (r) { f1 = r; });
  assert.strictEqual(d1.ok, false);
  assert.strictEqual(f1.ok, false);
  assert.strictEqual(lunaCalls.length, 0);

  // With busctl present but ConnMan unreachable -> also reject when servicePath is supplied.
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) { cb(new Error('ConnMan down'), '', 'ConnMan down'); },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusWithEthFixture);
      lunaCalls.push({ uri: uri, payload: payload });
      cb({ returnValue: true });
    }
  });
  var d2, f2;
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'HomeWiFi' }, function (r) { d2 = r; });
  network.forgetWifi({ servicePath: '/net/connman/service/wifi_home_psk', ssid: 'HomeWiFi' }, function (r) { f2 = r; });
  assert.strictEqual(d2.ok, false);
  assert.strictEqual(f2.ok, false);
  assert.strictEqual(lunaCalls.length, 0);

  // SSID-only without servicePath -> retains Luna fallback.
  var d3, f3;
  network.disconnectWifi({ ssid: 'HomeWiFi' }, function (r) { d3 = r; });
  network.forgetWifi({ ssid: 'HomeWiFi' }, function (r) { f3 = r; });
  assert.strictEqual(d3.ok, true);
  assert.strictEqual(f3.ok, true);
  assert.strictEqual(lunaCalls.length, 2);
});

// 27. Route-level auth, read-token refusal, CSRF/Origin guard, and allowControl enforcement
test('network HTTP routes enforce auth, read-only token denial, CSRF/Origin, and allowControl', function (dir) {
  var EventEmitter = require('events');
  var routes = require('../server/lib/routes');
  var netStub = {
    getStatus: function (cb) { cb({ ok: true, status: {}, capabilities: {} }); },
    setIPv4: function (b, cb) { cb({ ok: true }); }
  };
  var cfg = { token: 'master-secret-token-1234', readToken: 'read-only-secret-token-5678', allowControl: true };
  routes.init({ config: cfg, networkManager: netStub, stateDir: dir });

  function callRoute(method, reqPath, headers, body) {
    var req = new EventEmitter();
    req.method = method;
    req.url = reqPath;
    req.headers = headers || { host: 'tv.local:8080' };
    req.connection = { remoteAddress: '192.168.1.50' };
    req.socket = req.connection;
    req.setEncoding = function () {};
    var res = {
      statusCode: 0,
      headers: {},
      body: '',
      writeHead: function (code, h) { this.statusCode = code; this.headers = h || {}; },
      setHeader: function () {},
      end: function (chunk) { if (chunk) this.body += chunk; }
    };
    routes.handleRequest(req, res);
    if (body !== undefined) {
      req.emit('data', typeof body === 'string' ? body : JSON.stringify(body));
      req.emit('end');
    }
    return res;
  }

  // Unauthenticated GET & POST -> 401.
  assert.strictEqual(callRoute('GET', '/api/network', { host: 'tv.local:8080' }).statusCode, 401);
  assert.strictEqual(callRoute('POST', '/api/network/ipv4', { host: 'tv.local:8080', 'content-type': 'application/json' }, { method: 'dhcp' }).statusCode, 401);

  // Read-only token GET & POST -> 403.
  var roHeaders = { host: 'tv.local:8080', authorization: 'Bearer read-only-secret-token-5678' };
  assert.strictEqual(callRoute('GET', '/api/network', roHeaders).statusCode, 403);
  assert.strictEqual(callRoute('POST', '/api/network/ipv4', { host: 'tv.local:8080', authorization: 'Bearer read-only-secret-token-5678', 'content-type': 'application/json' }, { method: 'dhcp' }).statusCode, 403);

  // CSRF: non-JSON Content-Type -> 415; cross-origin Origin -> 403.
  assert.strictEqual(callRoute('POST', '/api/network/ipv4', { host: 'tv.local:8080', authorization: 'Bearer master-secret-token-1234', 'content-type': 'text/plain' }, '{}').statusCode, 415);
  assert.strictEqual(callRoute('POST', '/api/network/ipv4', { host: 'tv.local:8080', authorization: 'Bearer master-secret-token-1234', 'content-type': 'application/json', origin: 'http://evil.example' }, { method: 'dhcp' }).statusCode, 403);

  // allowControl: false disables POST writes -> 403.
  cfg.allowControl = false;
  assert.strictEqual(callRoute('POST', '/api/network/ipv4', { host: 'tv.local:8080', authorization: 'Bearer master-secret-token-1234', 'content-type': 'application/json' }, { method: 'dhcp' }).statusCode, 403);
});

// 28. Temporary Wi-Fi switching lock rejects different SSIDs and disconnected/unknown states
test('connectWifi blocks different SSIDs and disconnected/unknown state, allows current SSID', function (dir) {
  var connectCalls = 0;
  var state = 'connected';
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) {
        if (state === 'connected') return cb(cmStatusFixture);
        if (state === 'disconnected') return cb({ returnValue: true, wifi: { state: 'disconnected' } });
        return cb({ returnValue: false, errorText: 'status unavailable' });
      }
      if (/wifi\/connect$/.test(uri)) connectCalls++;
      cb({ returnValue: true });
    }
  });

  // Different SSID rejected.
  var diff;
  network.connectWifi({ ssid: 'OtherNet', securityType: 'none' }, function (r) { diff = r; });
  assert.strictEqual(diff.ok, false);
  assert.strictEqual(diff.switchingLocked, true);
  assert.strictEqual(connectCalls, 0);

  // Disconnected state fails closed.
  state = 'disconnected';
  var disc;
  network.connectWifi({ ssid: 'HomeWiFi', securityType: 'auto' }, function (r) { disc = r; });
  assert.strictEqual(disc.ok, false);
  assert.strictEqual(disc.switchingLocked, true);
  assert.strictEqual(connectCalls, 0);

  // Unknown state fails closed.
  state = 'unknown';
  var unk;
  network.connectWifi({ ssid: 'HomeWiFi', securityType: 'auto' }, function (r) { unk = r; });
  assert.strictEqual(unk.ok, false);
  assert.strictEqual(unk.switchingLocked, true);
  assert.strictEqual(connectCalls, 0);

  // Current connected SSID remains permitted.
  state = 'connected';
  var same;
  network.connectWifi({ ssid: 'HomeWiFi', securityType: 'auto' }, function (r) { same = r; });
  assert.strictEqual(same.ok, true);
  assert.strictEqual(connectCalls, 1);

  // getStatus reports wifiSwitchingLocked: true.
  var st;
  network.getStatus(function (r) { st = r; });
  assert.strictEqual(st.wifiSwitchingLocked, true);
});

// 29. Internal recovery bypass is not exported on the public API
test('connectWifiInternal is not exported while connectWifi remains public', function () {
  assert.strictEqual(typeof network.connectWifi, 'function');
  assert.strictEqual(network.connectWifiInternal, undefined);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(network, 'connectWifiInternal'), false);
});

// 30. HTTP 403 enforcement for locked different-SSID POST /api/network/wifi/connect
test('POST /api/network/wifi/connect returns HTTP 403 switchingLocked for different SSID', function (dir) {
  var EventEmitter = require('events');
  var routes = require('../server/lib/routes');
  var connectCalls = 0;
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      if (/wifi\/connect$/.test(uri)) connectCalls++;
      cb({ returnValue: true });
    }
  });
  routes.init({
    config: { token: 'master-secret-token-1234', allowControl: true },
    networkManager: network,
    stateDir: dir
  });

  var req = new EventEmitter();
  req.method = 'POST';
  req.url = '/api/network/wifi/connect';
  req.headers = {
    host: 'tv.local:8080',
    authorization: 'Bearer master-secret-token-1234',
    'content-type': 'application/json',
    origin: 'http://tv.local:8080'
  };
  req.connection = { remoteAddress: '192.168.1.50' };
  req.socket = req.connection;
  req.setEncoding = function () {};
  var res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead: function (code, h) { this.statusCode = code; this.headers = h || {}; },
    setHeader: function () {},
    end: function (chunk) { if (chunk) this.body += chunk; }
  };

  routes.handleRequest(req, res);
  req.emit('data', JSON.stringify({ ssid: 'OtherNet', securityType: 'none' }));
  req.emit('end');

  assert.strictEqual(res.statusCode, 403);
  var parsed = JSON.parse(res.body);
  assert.strictEqual(parsed.ok, false);
  assert.strictEqual(parsed.switchingLocked, true);
  assert.strictEqual(connectCalls, 0);
});

// 31. Boot reconnect with switching lock enabled, missing profile, and other saved networks
test('start() reconnects only to previously configured lastWifiSsid under switching lock', function (dir) {
  var prefsPath = path.join(dir, 'network-prefs.json');
  var connectedSsids = [];

  // Case A: lastWifiSsid saved & exists in ConnMan -> reconnects despite WIFI_SWITCHING_LOCKED.
  fs.writeFileSync(prefsPath, JSON.stringify({ wifiReconnectOnBoot: true, lastWifiSsid: 'HomeWiFi' }));
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) { cb(null, fakeConnmanServices(), ''); },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'disconnected' }, wired: { state: 'disconnected' } });
      if (/wifi\/connect$/.test(uri)) connectedSsids.push(payload.ssid);
      cb({ returnValue: true });
    }
  });
  var rA;
  network.start(function (r) { rA = r; });
  assert.strictEqual(rA.ok, true);
  assert.deepStrictEqual(connectedSsids, ['HomeWiFi']);

  // Case B: lastWifiSsid missing from ConnMan while another saved network exists -> does NOT pick another.
  connectedSsids = [];
  fs.writeFileSync(prefsPath, JSON.stringify({ wifiReconnectOnBoot: true, lastWifiSsid: 'OldHomeWiFi' }));
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) { cb(null, fakeConnmanServices(), ''); },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb({ returnValue: true, wifi: { state: 'disconnected' }, wired: { state: 'disconnected' } });
      if (/wifi\/connect$/.test(uri)) connectedSsids.push(payload.ssid);
      cb({ returnValue: true });
    }
  });
  var rB;
  network.start(function (r) { rB = r; });
  assert.strictEqual(rB.ok, false);
  assert.strictEqual(connectedSsids.length, 0);

  // Case C: no lastWifiSsid recorded -> skips without choosing an arbitrary saved network.
  connectedSsids = [];
  fs.writeFileSync(prefsPath, JSON.stringify({ wifiReconnectOnBoot: true }));
  var rC;
  network.start(function (r) { rC = r; });
  assert.strictEqual(rC.ok, false);
  assert.strictEqual(rC.skipped, true);
  assert.strictEqual(connectedSsids.length, 0);
});

// 32. Ethernet-dependent Wi-Fi switching & disconnect protection + dynamic state change
test('SSID switching and disconnect require positively verified Ethernet and fail closed', function (dir) {
  var curCm = cmStatusWithEthFixture;
  var curBus = fakeConnmanServices(ethOnlineConnman);
  var connectCalls = 0;
  var disconnectCalls = 0;
  network.init({
    stateDir: dir,
    hasBusctl: true,
    execFile: function (bin, args, opts, cb) {
      if (args.indexOf('GetServices') !== -1) return cb(null, curBus, '');
      if (args.indexOf('Disconnect') !== -1) disconnectCalls++;
      cb(null, '', '');
    },
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(curCm);
      if (/wifi\/connect$/.test(uri)) connectCalls++;
      cb({ returnValue: true });
    }
  });

  // Verified Ethernet -> different-SSID switch & disconnect allowed.
  var swOk, disOk;
  network.connectWifi({ ssid: 'OtherNet', securityType: 'none' }, function (r) { swOk = r; });
  assert.strictEqual(swOk.ok, true);
  assert.strictEqual(connectCalls, 1);
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk' }, function (r) { disOk = r; });
  assert.strictEqual(disOk.ok, true);
  assert.strictEqual(disconnectCalls, 1);

  // Ethernet state changes to connecting (intermediate) -> switching & disconnect blocked.
  curCm = {
    returnValue: true,
    wifi: cmStatusFixture.wifi,
    wired: { state: 'connecting', interfaceName: 'eth0', ipAddress: '192.168.1.40' }
  };
  var swMid, disMid;
  network.connectWifi({ ssid: 'OtherNet', securityType: 'none' }, function (r) { swMid = r; });
  network.disconnectWifi({ servicePath: '/net/connman/service/wifi_home_psk' }, function (r) { disMid = r; });
  assert.strictEqual(swMid.ok, false);
  assert.strictEqual(swMid.switchingLocked, true);
  assert.strictEqual(disMid.ok, false);
  assert.strictEqual(disMid.disconnectLocked, true);
  assert.strictEqual(connectCalls, 1);
  assert.strictEqual(disconnectCalls, 1);

  // Ethernet disconnected / ConnMan malformed -> fails closed.
  curCm = cmStatusFixture;
  curBus = 'not-json{{{';
  var swNoEth, disNoEth;
  network.connectWifi({ ssid: 'OtherNet', securityType: 'none' }, function (r) { swNoEth = r; });
  network.disconnectWifi({ ssid: 'HomeWiFi' }, function (r) { disNoEth = r; });
  assert.strictEqual(swNoEth.ok, false);
  assert.strictEqual(swNoEth.switchingLocked, true);
  assert.strictEqual(disNoEth.ok, false);
  assert.strictEqual(disNoEth.disconnectLocked, true);
  assert.strictEqual(connectCalls, 1);
  assert.strictEqual(disconnectCalls, 1);

  // ConnMan contradicts Luna (reports ethernet idle) -> fails closed.
  curCm = cmStatusWithEthFixture;
  curBus = fakeConnmanServices([
    ['/net/connman/service/ethernet_lan_cable', {
      Type: { data: 'ethernet' },
      State: { data: 'idle' },
      Ethernet: { data: { Interface: { data: 'eth0' } } }
    }]
  ]);
  var swContra;
  network.connectWifi({ ssid: 'OtherNet', securityType: 'none' }, function (r) { swContra = r; });
  assert.strictEqual(swContra.ok, false);
  assert.strictEqual(swContra.switchingLocked, true);
});

// 33. HTTP 403 for disconnectLocked when Ethernet is not verified
test('POST /api/network/wifi/disconnect returns HTTP 403 disconnectLocked without Ethernet', function (dir) {
  var EventEmitter = require('events');
  var routes = require('../server/lib/routes');
  network.init({
    stateDir: dir,
    hasBusctl: false,
    luna: function (uri, payload, cb) {
      if (/getStatus$/.test(uri)) return cb(cmStatusFixture);
      cb({ returnValue: true });
    }
  });
  routes.init({
    config: { token: 'master-secret-token-1234', allowControl: true },
    networkManager: network,
    stateDir: dir
  });
  var req = new EventEmitter();
  req.method = 'POST';
  req.url = '/api/network/wifi/disconnect';
  req.headers = {
    host: 'tv.local:8080',
    authorization: 'Bearer master-secret-token-1234',
    'content-type': 'application/json',
    origin: 'http://tv.local:8080'
  };
  req.connection = { remoteAddress: '192.168.1.50' };
  req.socket = req.connection;
  req.setEncoding = function () {};
  var res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead: function (code, h) { this.statusCode = code; this.headers = h || {}; },
    setHeader: function () {},
    end: function (chunk) { if (chunk) this.body += chunk; }
  };
  routes.handleRequest(req, res);
  req.emit('data', JSON.stringify({ ssid: 'HomeWiFi' }));
  req.emit('end');
  assert.strictEqual(res.statusCode, 403);
  var parsed = JSON.parse(res.body);
  assert.strictEqual(parsed.ok, false);
  assert.strictEqual(parsed.disconnectLocked, true);
});

console.log('test-network.js: ' + passed + ' passed');
