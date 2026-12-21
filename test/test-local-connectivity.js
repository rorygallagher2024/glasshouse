'use strict';
// Exercise the local responder without opening a socket or touching the host firewall.
var fs = require('fs');
var assert = require('assert');
var vm = require('vm');
var path = require('path');
var EventEmitter = require('events').EventEmitter;
var source = fs.readFileSync(path.join(__dirname, '../server/lib/local-connectivity.js'), 'utf8');
var legacy = { exports: {}, __dirname: __dirname, require: function (name) {
  if (name === 'dns' || name === 'fs' || name === 'child_process') return {};
  return require(name);
}, Set: undefined, Promise: undefined, AbortController: undefined, URL: undefined };
vm.runInNewContext(source, legacy);
assert.strictEqual(legacy.exports.supported, false);
legacy.exports.start(function () { throw Error('unexpected Luna call'); });
legacy.exports.stop();
assert.throws(function () { legacy.exports.set(true); });
if (parseInt(process.versions.node, 10) < 16) {
  console.log('The local check is unavailable on this version of Node.');
  process.exit(0);
}
var changes = [], reads = [], target = '93.184.216.34', code = 204, failOwner = false;
var statusLine = 'Ipv4StatusUrl=http://lgtvonline.lge.com/';
var ipTablesNames = 'filter\nnat\n', natProbeOk = true;
var pidofPaths = ['/usr/bin/pidof'];
var busSockets = ['/var/run/dbus/system_bus_socket'], busCalls = [];
var testProcess = Object.create(process);
testProcess.env = {};
var disk = {
  constants: { X_OK: 1 },
  accessSync: function (name) {
    if (/\/pidof$/.test(name) && pidofPaths.indexOf(name) === -1) throw Error('unavailable');
  },
  rmSync: function () { throw Error('unexpected write'); },
  statSync: function (name) {
    if (busSockets.indexOf(name) === -1) throw Error('unavailable');
    return { isSocket: function () { return true; } };
  },
  readFileSync: function (name) {
    if (name === '/etc/connman/main.conf') return statusLine;
    if (name === '/proc/sys/net/ipv4/ip_local_port_range') return '32768 60999';
    if (name === '/proc/net/route') return 'eth0 00000000 0 0001 0 0 1 00000000';
    if (name === '/proc/net/ip_tables_names') {
      if (ipTablesNames === null) throw Error('ENOENT');
      return ipTablesNames;
    }
    throw Error(name);
  },
  existsSync: function () { return false; },
  readdirSync: function () { return ['4']; },
  readlinkSync: function () { return 'socket:[123]'; },
  promises: {
    readdir: function () { return Promise.resolve(['4']); },
    readlink: function () { return Promise.resolve('socket:[123]'); }
  }
};
var children = {
  execFile: function (cmd, args, opts, cb) {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    if (cmd === '/usr/bin/busctl') {
      var method = args[args.length - 1];
      assert.deepStrictEqual(Array.from(args), ['--address=unix:path=/var/run/dbus/system_bus_socket',
        '--json=short', 'call', 'net.connman', '/', 'net.connman.Manager', method]);
      busCalls.push(method);
      if (method === 'GetProperties') return process.nextTick(function () {
        cb(null, JSON.stringify({ data: [{ State: { data: 'ready' } }] }));
      });
      assert.strictEqual(method, 'GetServices');
      var entry = {
        State: { data: 'ready' },
        IPv4: { data: { Address: { data: '10.0.0.2' } } },
        Ethernet: { data: { Interface: { data: 'eth0' } } },
        Nameservers: { data: ['10.0.0.1'] }
      };
      return process.nextTick(function () {
        cb(null, { stdout: JSON.stringify({ data: [[['/service/ethernet', entry]]] }), stderr: '' });
      });
    }
    if (pidofPaths.indexOf(cmd) !== -1) {
      assert.deepStrictEqual(Array.from(args), ['connmand']);
      if (failOwner) return process.nextTick(function () { cb(Error('unavailable')); });
      return process.nextTick(function () { cb(null, { stdout: '1234\n', stderr: '' }); });
    }
    if (cmd === '/usr/sbin/iptables-restore') {
      assert(args.indexOf('--noflush') !== -1);
      var input = '';
      var stdin = { end: function (data) { input = String(data || ''); changes.push(input); process.nextTick(function () { cb(null, '', ''); }); } };
      return { stdin: stdin };
    }
    throw Error('unexpected command: ' + cmd);
  },
  execFileSync: function (cmd, args, opts) {
    if (pidofPaths.indexOf(cmd) !== -1) {
      assert.deepStrictEqual(Array.from(args), ['connmand']);
      if (failOwner) throw Error('unavailable');
      return '1234';
    }
    if (cmd === '/usr/sbin/iptables' && args.indexOf('nat') !== -1) {
      if (!natProbeOk) throw Error('no nat table');
      return '-P OUTPUT ACCEPT\n';
    }
    assert.strictEqual(cmd, '/usr/sbin/iptables-restore');
    assert(args.indexOf('--noflush') !== -1);
    changes.push(opts.input);
  }
};
function Resolver() {}
Resolver.prototype.cancel = function () {};
Resolver.prototype.setLocalAddress = function (addr) { assert.strictEqual(addr, '10.0.0.2'); };
Resolver.prototype.setServers = function (servers) { assert.strictEqual(servers[0], '10.0.0.1'); };
Resolver.prototype.resolve4 = function () {
  return target ? Promise.resolve([target]) : Promise.reject(Error('NXDOMAIN'));
};
var deps = {
  fs: disk, child_process: children, net: require('net'), util: require('util'),
  os: { networkInterfaces: function () { return { eth0: [{ address: '10.0.0.2', internal: false }] }; } },
  dns: { promises: { Resolver: Resolver } },
  https: { request: function (opts, callback) {
    reads.push(opts);
    var req = new EventEmitter();
    req.end = function () { callback({ statusCode: code, destroy: function () {} }); };
    return req;
  } }
};
var ctx = {
  exports: {}, __dirname: __dirname, process: testProcess, Buffer: Buffer,
  AbortController: AbortController, URL: URL, setTimeout: function () {}, clearTimeout: function () {},
  require: function (name) { assert(deps[name], name); return deps[name]; }
};
vm.createContext(ctx);
vm.runInContext(source, ctx);
assert.strictEqual(ctx.exports.supported, true);
assert.strictEqual(ctx.exports.customSupported, true);
busSockets = [];
assert.strictEqual(ctx.connmanArgs('GetServices')[0], '--json=short', 'keep the default bus when neither socket is found');
busSockets = ['/run/dbus/system_bus_socket', '/var/run/dbus/system_bus_socket'];
assert.strictEqual(ctx.connmanArgs('GetServices')[0], '--address=unix:path=/run/dbus/system_bus_socket');
testProcess.env.DBUS_SYSTEM_BUS_ADDRESS = 'unix:path=/custom/system_bus_socket';
assert.strictEqual(ctx.connmanArgs('GetServices')[0], '--json=short', 'preserve an explicit system bus environment');
delete testProcess.env.DBUS_SYSTEM_BUS_ADDRESS;
busSockets = ['/var/run/dbus/system_bus_socket'];
assert.strictEqual(ctx.isConnMan('123'), true, 'the original pidof path works');
pidofPaths = [];
assert.strictEqual(ctx.supported(), false, 'no executable pidof is unsupported');
pidofPaths = ['/bin/pidof'];
assert.strictEqual(ctx.supported(), true, 'pidof under /bin is supported');
statusLine = 'Ipv4StatusUrl=https://example.org/';
assert.strictEqual(ctx.supported(), false);
statusLine = 'Ipv4StatusUrl=http://lgtvonline.lge.com/';
ipTablesNames = 'filter\n';
natProbeOk = false;
assert.strictEqual(ctx.supported(), false, 'kernel without iptable_nat is unsupported');
natProbeOk = true;
assert.strictEqual(ctx.supported(), true, 'loadable iptable_nat succeeds when probe works');
// TakeDnsIpResolutionAsOnline=true sets dnsOnly as a note without disabling the HTTP checks (#2361).
assert.strictEqual(ctx.dnsOnly, false);
statusLine = '[General]\nIpv4StatusUrl=http://lgtvonline.lge.com/\nTakeDnsIpResolutionAsOnline=true\n';
assert.strictEqual(ctx.supported(), true, 'DNS-only flag still allows simulation and custom checks');
assert.strictEqual(ctx.dnsOnly, true, 'and records dnsOnly note');
ctx.dnsOnly = false;
statusLine = '[General]\nIpv4StatusUrl=http://lgtvonline.lge.com/\nTakeDnsIpResolutionAsOnline=false\n';
assert.strictEqual(ctx.supported(), true, 'switched off, the HTTP check is used');
assert.strictEqual(ctx.dnsOnly, false);
statusLine = '[General]\nIpv4StatusUrl=http://lgtvonline.lge.com/\n[Other]\nTakeDnsIpResolutionAsOnline=true\n';
assert.strictEqual(ctx.supported(), true, 'only [General] counts');
assert.strictEqual(ctx.dnsOnly, false);
statusLine = 'Ipv4StatusUrl=http://lgtvonline.lge.com/';
ipTablesNames = 'filter\nnat\n';
var partial = { exports: {}, __dirname: __dirname, require: ctx.require, AbortController: undefined };
vm.runInNewContext(source, partial);
assert(partial.exports.supported && !partial.exports.customSupported);
assert.throws(function () { partial.exports.checkedUrl('https://check.example.org/'); });
assert.strictEqual(changes.length, 0);
var api = ctx.exports;
var address = 'https://check.example.org/ok';
['file:///tmp', 'http://example.org/', 'https://127.0.0.1/', 'https://example.org:8443/',
 'https://u:p@example.org/', 'https://example.org/?token=a', 'https://example.org/#secret'].forEach(function (url) {
  assert.throws(function () { api.checkedUrl(url); });
});
assert.strictEqual(ctx.targets(['0.0.0.0'], '10.0.0.2')[0], '10.0.0.2');
assert.throws(function () { ctx.targets(['127.0.0.1'], '10.0.0.2'); });
var routes = ctx.defaults('eth0 00000000 0 0001 0 0 1 00ffffff\nwlan0 00000000 0 0003 0 0 20 00000000\neth0 00000000 0 0003 0 0 10 00000000');
assert.strictEqual(routes.length, 2);
assert.strictEqual(routes[0][0], 'eth0');
assert.strictEqual(ctx.isConnMan('123'), true, 'sync lookup uses the resolved pidof path');
assert.strictEqual(ctx.isConnMan('321'), false);
failOwner = true;
assert.strictEqual(ctx.isConnMan('123'), null);
var addr = '10.0.0.2', service = { addr: addr, name: 'eth0', dns: ['10.0.0.1'] };
var wanted = ctx.rules(addr, [target]);
var table = '-N GH_LG_ONLINE\n-A OUTPUT -p tcp -m tcp --dport 80 -j GH_LG_ONLINE\n';
assert.strictEqual(ctx.reconcile(table + wanted[0], wanted), false);
assert.strictEqual(ctx.reconcile(table, wanted), true);
assert.strictEqual(changes.length, 1);
assert(changes[0].indexOf(wanted[0]) !== -1);
ctx.network().then(function (found) {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(found)), service, 'GetServices uses the /var/run socket');
  return ctx.managerState();
}).then(function (state) {
  assert.strictEqual(state, 'ready', 'GetProperties uses the /var/run socket');
  assert.deepStrictEqual(busCalls, ['GetServices', 'GetProperties']);
  ctx.luna = function (uri, body, callback) {
    callback({ returnValue: true, isInternetConnectionAvailable: true, wifi: { checkingInternet: false } });
  };
  return ctx.webosStatus();
}).then(function (status) {
  assert.strictEqual(status.http, null, 'the HTTP-specific field is not fabricated');
  assert.strictEqual(status.internet, true, 'the general webOS internet status is preserved');
  ctx.network = function () { return Promise.resolve(service); };
  return api.testUrl(address);
}).then(function (result) {
  assert(result.ok && result.code === 204);
  assert.strictEqual(reads[0].hostname, target);
  assert.strictEqual(reads[0].servername, 'check.example.org');
  assert.strictEqual(reads[0].method, 'HEAD');
  assert.strictEqual(reads[0].rejectUnauthorized, true);
  assert.deepStrictEqual(Object.keys(reads[0].headers).sort(), ['Connection', 'Host']);
  code = 301;
  return api.testUrl(address);
}).then(function (result) {
  assert(!result.ok && result.code === 301);
  assert.strictEqual(reads.length, 2);
  target = '192.168.1.1';
  return api.testUrl(address);
}).then(function (result) {
  assert.strictEqual(result.reason, 'private');
  assert.strictEqual(reads.length, 2);
  ctx.service = service;
  vm.runInContext("profile=JSON.stringify(service);ip=service.addr;enabled=ready=true;addresses=['93.184.216.34'];listener={};last=Date.now()",ctx);
  assert(api.status().last);
  ctx.resetTrial();
  assert(!api.status().last);
  target = null;
  return ctx.run();
}).then(function () {
  assert(api.status().dnsIssue && api.status().ready);
  assert.strictEqual(changes.length, 1, 'a DNS refresh failure must not remove the last redirect');
  failOwner = false;
  return ctx.isConnManAsync('123');
}).then(function (owner) {
  assert.strictEqual(owner, true, 'async lookup uses the resolved pidof path');
  return ctx.isConnManAsync('321');
}).then(function (owner) {
  assert.strictEqual(owner, false, 'async pidof rejects other socket');
  failOwner = true;
  return ctx.isConnManAsync('123');
}).then(function (owner) {
  assert.strictEqual(owner, null, 'async pidof returns null when unavailable');
  return ctx.reconcileAsync(table, wanted);
}).then(function (changed) {
  assert.strictEqual(changed, true, 'reconcileAsync applies rules via iptables-restore');
  assert.strictEqual(changes.length, 2);
  assert(changes[1].indexOf(wanted[0]) !== -1);
  console.log('Local connectivity tests passed');
}).catch(function (error) { console.error(error); process.exitCode = 1; });
