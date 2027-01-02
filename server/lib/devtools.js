/*
 * Keeps WebAppMgr's remote debugger (DevTools, port 9998) on the TV itself.
 *
 * Developer Mode opens it to the whole network with no login, and the root
 * keeps Developer Mode on: its boot script is what starts the Homebrew
 * Channel's startup.sh, so switching it off is not the fix. Every app under
 * /media/developer is inspectable, so anyone on the network can run code
 * inside one that is on screen - the Homebrew Channel, whose service runs as
 * root, or the dashboard app, which the server trusts without a token.
 *
 * A firewall rule drops the port on every interface but loopback. It lives in
 * memory only, so a reboot clears it and the server adds it again on start; a
 * TV that loses root reverts to stock behaviour. ssh -L 9998:localhost:9998
 * still reaches the debugger.
 *
 * Some kernels have no firewall at all: a 50QNED80A6A on webOS 10 (LG's webOS
 * 25, kernel 5.4.268) has no ip_tables module and nothing under
 * /proc/net/netfilter (#699). There the port cannot be closed, which is
 * reported as such rather than as a rule that failed.
 *
 * allowNetworkDebugger in config.json leaves the port open for ares-inspect.
 * The rule outlives a server restart, so that start takes it out again.
 *
 * Strict ES5 for Node 0.12.2 on webOS 4.
 */
var fs = require('fs');
var execFile = require('child_process').execFile;
var children = require('./children');

var DEVMODE_FLAG = '/var/luna/preferences/devmode_enabled';
var RULE = ['INPUT', '-p', 'tcp', '--dport', '9998', '!', '-i', 'lo', '-j', 'DROP'];
var DIRS = ['/usr/sbin/', '/sbin/'];

// Present once the kernel has IPv4 filtering, built in or loaded by iptables
// on its first use, so still missing after a try means there is none.
var FILTER_TABLES = '/proc/net/ip_tables_names';

// For the dashboard: null until the first attempt ends, then 'closed' for
// both rules, 'closed4' or 'closed6' for just one family, 'open'
// (Developer Mode is on and the rule could not be added), 'unsupported' (open,
// and this TV has no firewall to close it with), 'allowed' (left open by
// allowNetworkDebugger) or 'off' (Developer Mode is off, so webOS does not
// open the port).
var state = null;
var missingFilter = null;

function findTool(name) {
  for (var i = 0; i < DIRS.length; i++) {
    if (fs.existsSync(DIRS[i] + name)) return DIRS[i] + name;
  }
  return null;
}

/*
 * Node 8.12.0 on webOS 6.5.3 can abort a child between fork and exec
 * (uv_close: Assertion `!uv__is_closing(handle)' failed, the child dying of
 * SIGABRT): every time when it is started from inside another child's exit
 * callback, as each call here after the first would be, and now and then at
 * server start whatever starts it. The shared turn (lib/children) starts
 * each from a timer, after the loop has finished closing handles, and spaces
 * starts out after the server starts. One that died before running is tried
 * once more: an aborted -C read as "no rule" would stack a second copy.
 */
function iptables(tool, args, cb, retried) {
  children.launch(function () {
    execFile(tool, args.concat(RULE), { timeout: 5000 }, function (err, stdout, stderr) {
      if (children.diedEarly(err) && !retried) {
        return setTimeout(function () { iptables(tool, args, cb, true); }, 200);
      }
      cb(err, stderr);
    });
  });
}

// Checked first so a restart does not stack a second copy of the rule.
// A C1 (webOS 6) has ip6tables but no ip6_tables in its kernel, so both calls
// fail there and that family is skipped.
function blockWith(tool, cb) {
  iptables(tool, ['-C'], function (err) {
    if (!err) return cb(true);
    iptables(tool, ['-I'], function (err2, stderr) {
      // Permission errors and timeouts are not evidence of a missing filter.
      if (err2 && /Table does not exist|module ip6?_tables not found/i.test(stderr || '')) {
        missingFilter = /ip6tables$/.test(tool) ? 'IPv6' : 'IPv4';
      }
      cb(!err2);
    });
  });
}

// A missing tool or kernel table says nothing about which addresses the TV
// can use. Only report the rules the firewall actually confirmed.
function coverage(held) {
  if (held.length === 2) return 'closed';
  return /ip6tables$/.test(held[0]) ? 'closed6' : 'closed4';
}

// Calls back with the tools that now hold the rule.
function blockFromNetwork(cb) {
  cb = cb || function () {};
  if (!fs.existsSync(DEVMODE_FLAG)) { state = 'off'; return cb([]); }
  missingFilter = null;
  state = null;
  var tools = ['iptables', 'ip6tables'].map(findTool).filter(Boolean);
  var held = [];
  (function next(i) {
    if (i >= tools.length) {
      if (held.length) {
        state = coverage(held);
        if (state === 'closed') {
          console.log('devtools: port 9998 bound to TV only');
          return cb(held);
        }
        var covered = state === 'closed4' ? 'IPv4' : 'IPv6';
        var uncovered = state === 'closed4' ? 'IPv6' : 'IPv4';
        var noFirewall = tools.length < 2 || missingFilter === uncovered;
        if (!noFirewall) {
          console.warn('devtools: port 9998 block confirmed only on ' + covered);
          return cb(held);
        }
        // Most LG kernels omit ip6_tables while the debugger listens on IPv4
        // only, so confirm the uncovered protocol is quiet before warning.
        return inspect(function (listeners) {
          var other = uncovered === 'IPv6' ? listeners.v6 : listeners.v4;
          if (other === 'none' || other === 'local') {
            console.log('devtools: port 9998 blocked on ' + covered + ' (no ' + uncovered + ' firewall; ' +
              (other === 'local' ? 'local only on ' : 'not listening on ') + uncovered + ')');
          } else {
            console.warn('devtools: port 9998 block confirmed only on ' + covered);
          }
          cb(held);
        });
      } else if (!tools.length || !fs.existsSync(FILTER_TABLES)) {
        state = 'unsupported';
        console.warn('devtools: port 9998 block unconfirmed: firewall unavailable' +
          (tools.length ? ' (its kernel has no ip_tables)' : ' (no iptables)'));
      } else {
        state = 'open';
        console.error('devtools: could not close port 9998 to the network');
      }
      return cb(held);
    }
    blockWith(tools[i], function (ok) {
      if (ok) held.push(tools[i]);
      next(i + 1);
    });
  })(0);
}

// Calls back with whether the rule is gone; a missing rule counts as gone.
function unblockWith(tool, cb) {
  iptables(tool, ['-C'], function (err) {
    if (err) return cb(true);
    iptables(tool, ['-D'], function (err2) { cb(!err2); });
  });
}

// Calls back with the tools that still hold the rule.
function leaveOpen(cb) {
  cb = cb || function () {};
  if (!fs.existsSync(DEVMODE_FLAG)) { state = 'off'; return cb([]); }
  missingFilter = null;
  state = null;
  var tools = ['iptables', 'ip6tables'].map(findTool).filter(Boolean);
  var held = [];
  (function next(i) {
    if (i >= tools.length) {
      state = held.length ? coverage(held) : 'allowed';
      if (held.length) console.error('devtools: could not reopen port 9998 to the network');
      else console.log('devtools: port 9998 left open to the network (allowNetworkDebugger)');
      return cb(held);
    }
    unblockWith(tools[i], function (gone) {
      if (!gone) held.push(tools[i]);
      next(i + 1);
    });
  })(0);
}

// /proc/net/tcp{,6} on webOS lists addresses as little-endian 32-bit
// words. Only a complete read with a recognised header can show no listener.
function listener(text, ipv6) {
  var lines = text.trim().split(/\n/);
  if (!/^sl\s+local_address\s+(?:rem|remote)_address\s+st\s/.test(lines[0])) return 'unknown';
  var result = 'none';
  for (var i = 1; i < lines.length; i++) {
    var fields = lines[i].trim().split(/\s+/);
    var local = /^([\da-f]+):([\da-f]{4})$/i.exec(fields[1]);
    if (!local || local[1].length !== (ipv6 ? 32 : 8) || !/^[\da-f]{2}$/i.test(fields[3])) return 'unknown';
    if (parseInt(local[2], 16) !== 9998 || fields[3].toUpperCase() !== '0A') continue;
    var addr = local[1].toUpperCase();
    if (ipv6 ? addr === '00000000000000000000000001000000' : addr.slice(-2) === '7F') {
      result = 'local';
    } else {
      if (ipv6 && (/^0+$/.test(addr) || /^0{16}FFFF0000/.test(addr))) return 'dual';
      result = 'network';
    }
  }
  return result;
}

// Read on demand by the dashboard, and once after partial blocking when the
// uncovered protocol has no firewall. Never send addresses or other sockets to
// a client. An IPv6 wildcard may also accept IPv4 connections.
function inspect(cb) {
  var result = { missing: missingFilter, v4: 'unknown', v6: 'unknown' };
  fs.readFile('/proc/net/tcp6', 'utf8', function (err, text) {
    var v6 = err ? 'unknown' : listener(text, true);
    result.v6 = v6 === 'dual' ? 'network' : v6;
    fs.readFile('/proc/net/tcp', 'utf8', function (err4, text4) {
      var v4 = err4 ? 'unknown' : listener(text4, false);
      if (v6 === 'dual') v4 = 'network';
      if (v6 === 'unknown' && v4 !== 'network') v4 = 'unknown';
      result.v4 = v4;
      cb(result);
    });
  });
}

function status() { return state; }

module.exports = { inspect: inspect, blockFromNetwork: blockFromNetwork, leaveOpen: leaveOpen, status: status, RULE: RULE };
