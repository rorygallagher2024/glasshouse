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
var disk = {
  constants: { X_OK: 1 },
  accessSync: function () {},
  rmSync: function () { throw Error('unexpected write'); },
  readFileSync: function (name) {
    if (name === '/etc/connman/main.conf') return statusLine;
    if (name === '/proc/sys/net/ipv4/ip_local_port_range') return '32768 60999';
    throw Error(name);
  },
  existsSync: function () { return false; },
  readdirSync: function () { return ['4']; },
  readlinkSync: function () { return 'socket:[123]'; }
};
var children = {
  execFile: function () { throw Error('unexpected command'); },
  execFileSync: function (cmd, args, opts) {
    if (cmd === '/usr/bin/pidof') {
      if (failOwner) throw Error('unavailable');
      return '1234';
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
  os: { networkInterfaces: function () { return {}; } },
  dns: { promises: { Resolver: Resolver } },
  https: { request: function (opts, callback) {
    reads.push(opts);
    var req = new EventEmitter();
    req.end = function () { callback({ statusCode: code, destroy: function () {} }); };
    return req;
  } }
};
var ctx = {
  exports: {}, __dirname: __dirname, process: process, Buffer: Buffer,
  AbortController: AbortController, URL: URL, setTimeout: function () {}, clearTimeout: function () {},
  require: function (name) { assert(deps[name], name); return deps[name]; }
};
vm.createContext(ctx);
vm.runInContext(source, ctx);
assert.strictEqual(ctx.exports.supported, true);
assert.strictEqual(ctx.exports.customSupported, true);
statusLine = 'Ipv4StatusUrl=https://example.org/';
assert.strictEqual(ctx.supported(), false);
statusLine = 'Ipv4StatusUrl=http://lgtvonline.lge.com/';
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
assert.strictEqual(ctx.isConnMan('123'), true);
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
ctx.network = function () { return Promise.resolve(service); };
api.testUrl(address).then(function (result) {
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
  console.log('Local connectivity tests passed');
}).catch(function (error) { console.error(error); process.exitCode = 1; });
