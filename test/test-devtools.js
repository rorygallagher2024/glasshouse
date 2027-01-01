/**
 * test/test-devtools.js - Closing the WebAppMgr debugger to the network
 */

var assert = require('assert');
var fs = require('fs');
var childProcess = require('child_process');
var mockEnv = require('./mocks/mock-env').createMockEnv();
mockEnv.install();

// devtools.js takes execFile when it loads, so it is replaced first. Answers
// synchronously, which keeps each test synchronous.
var calls = [];
var answer = function () { return null; };
childProcess.execFile = function (file, args, opts, cb) {
  calls.push(file.split('/').pop() + ' ' + args[0]);
  var err = answer(file, args);
  cb(err, '', err && err.message);
};

// Each call's turn (lib/children) comes at once, so the tests stay synchronous;
// its spacing between starts is lib/children's own test's.
require('../server/lib/children').launch = function (fn) { fn(); };
var devtools = require('../server/lib/devtools');

var FLAG = '/var/luna/preferences/devmode_enabled';
var TABLES = '/proc/net/ip_tables_names';
var FILES = [FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables', '/sbin/iptables', '/sbin/ip6tables', TABLES];

// devtools.js waits a moment before a retry; it runs here at once, as execFile
// answers.
var realSetTimeout = setTimeout;

var table = '  sl  local_address rem_address st tx_queue rx_queue\n';
var table6 = table.replace('rem_address', 'remote_address');
var wildcard = '   0: 00000000:270E 00000000:0000 0A 0:0\n';
var dual = '   0: 00000000000000000000000000000000:270E 00000000000000000000000000000000:0000 0A 0:0\n';

function tv(present, fn, sockets) {
  FILES.forEach(function (f) { mockEnv.files[f] = present.indexOf(f) !== -1 ? '' : null; });
  calls = [];
  var logs = { log: [], warn: [], error: [] };
  var socks = sockets || { v4: table + wildcard, v6: table6 };
  var log = console.log, warn = console.warn, error = console.error;
  var read = fs.readFile;
  console.log = function (m) { logs.log.push(m); };
  console.warn = function (m) { logs.warn.push(m); };
  console.error = function (m) { logs.error.push(m); };
  fs.readFile = function (file, encoding, cb) {
    if (file === '/proc/net/tcp' || file === '/proc/net/tcp6') {
      var text = file === '/proc/net/tcp6' ? socks.v6 : socks.v4;
      if (text === null) return cb(new Error('unavailable'));
      return cb(null, text);
    }
    return read.apply(fs, arguments);
  };
  global.setTimeout = function (f) { f(); };
  try { return fn(logs); } finally {
    console.log = log; console.warn = warn; console.error = error;
    fs.readFile = read;
    global.setTimeout = realSetTimeout;
    answer = function () { return null; };
  }
}

function run() {
  var held = null;
  devtools.blockFromNetwork(function (h) { held = h; });
  assert.ok(held, 'called back');
  return held;
}

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('the initial check is pending', function () {
  assert.strictEqual(devtools.status(), null);
});

function snapshot(v4, v6) {
  var read = fs.readFile, result;
  fs.readFile = function (file, encoding, cb) {
    var text = file === '/proc/net/tcp6' ? v6 : v4;
    if (text === null) return cb(new Error('unavailable'));
    cb(null, text);
  };
  try { devtools.inspect(function (data) { result = data; }); }
  finally { fs.readFile = read; }
  return result;
}

test('only listeners on the debugger port count, including dual-stack sockets', function () {
  var info = snapshot(table + wildcard, table6);
  assert.equal(info.v4, 'network');
  assert.equal(info.v6, 'none');
  info = snapshot(table + wildcard.replace('270E', '270F'), table6 + dual.replace('0A', '01'));
  assert.equal(info.v4, 'none');
  assert.equal(info.v6, 'none');
  info = snapshot(table, table6 + dual);
  assert.equal(info.v4, 'network');
  assert.equal(info.v6, 'network');
  info = snapshot(table + wildcard.replace('00000000', '0100007F'), table6 + dual.replace('00000000:', '01000000:'));
  assert.equal(info.v4, 'local');
  assert.equal(info.v6, 'local');
});

test('a missing or unreadable socket table cannot confirm a quiet port', function () {
  assert.equal(snapshot(null, table6).v4, 'unknown');
  assert.equal(snapshot(table, null).v4, 'unknown');
  assert.equal(snapshot(table, '').v6, 'unknown');
  assert.equal(snapshot(table, table6 + 'bad line').v6, 'unknown');
  assert.equal(snapshot(table + wildcard, null).v4, 'network');
});

test('without Developer Mode nothing is touched', function () {
  tv(['/usr/sbin/iptables'], function () {
    assert.deepEqual(run(), []);
    assert.deepEqual(calls, []);
    assert.equal(devtools.status(), 'off');
  });
});

test('the rule is added for each family when it is missing', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function () {
    answer = function (file, args) { return args[0] === '-C' ? new Error('no rule') : null; };
    assert.deepEqual(run(), ['/usr/sbin/iptables', '/usr/sbin/ip6tables']);
    assert.deepEqual(calls, ['iptables -C', 'iptables -I', 'ip6tables -C', 'ip6tables -I']);
    assert.equal(devtools.status(), 'closed');
  });
});

test('a rule already in place is not added twice', function () {
  tv([FLAG, '/usr/sbin/iptables'], function () {
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(calls, ['iptables -C']);
  });
});

// Node 8.12.0 on webOS 6.5.3 aborts some children before they exec.
test('a check that dies of a signal is tried again, not read as no rule', function () {
  tv([FLAG, '/usr/sbin/iptables'], function () {
    var aborted = false;
    answer = function () {
      if (aborted) return null;
      aborted = true;
      var err = new Error('Command failed');
      err.signal = 'SIGABRT';
      return err;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(calls, ['iptables -C', 'iptables -C']);
  });
});

test('a call that hits its timeout is not tried again', function () {
  tv([FLAG, '/usr/sbin/iptables'], function () {
    answer = function () {
      var err = new Error('Command failed');
      err.signal = 'SIGTERM';
      err.killed = true;
      return err;
    };
    run();
    assert.deepEqual(calls, ['iptables -C', 'iptables -I']);
  });
});

test('a kernel without ip6_tables still gets the IPv4 rule', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function () {
    answer = function (file, args) {
      if (/ip6tables$/.test(file)) return new Error('Table does not exist');
      return args[0] === '-C' ? new Error('no rule') : null;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.equal(devtools.status(), 'closed4');
    assert.equal(snapshot(table, table6).missing, 'IPv6');
    answer = function () { return new Error('permission denied'); };
    run();
    assert.strictEqual(snapshot(table, table6).missing, null);
  });
});

test('a TV with only the IPv6 tool confirms only IPv6', function () {
  tv([FLAG, '/sbin/ip6tables'], function () {
    assert.deepEqual(run(), ['/sbin/ip6tables']);
    assert.equal(devtools.status(), 'closed6');
  });
});

test('missing ip6_tables logs info when IPv6 is not listening', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function (logs) {
    answer = function (file, args) {
      if (/ip6tables$/.test(file)) return new Error('Table does not exist');
      return args[0] === '-C' ? new Error('no rule') : null;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.equal(devtools.status(), 'closed4');
    assert.deepEqual(logs.log, ['devtools: port 9998 blocked on IPv4 (no IPv6 firewall; not listening on IPv6)']);
    assert.deepEqual(logs.warn, []);
  }, { v4: table + wildcard, v6: table6 });
});

test('missing ip6_tables logs info when IPv6 listens locally only', function () {
  var local6 = dual.replace('00000000:', '01000000:');
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function (logs) {
    answer = function (file) {
      return /ip6tables$/.test(file) ? new Error('Table does not exist') : null;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(logs.log, ['devtools: port 9998 blocked on IPv4 (no IPv6 firewall; local only on IPv6)']);
    assert.deepEqual(logs.warn, []);
  }, { v4: table + wildcard, v6: table6 + local6 });
});

test('missing ip6tables binary logs info when IPv6 is not listening', function () {
  tv([FLAG, '/usr/sbin/iptables'], function (logs) {
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(logs.log, ['devtools: port 9998 blocked on IPv4 (no IPv6 firewall; not listening on IPv6)']);
    assert.deepEqual(logs.warn, []);
  }, { v4: table + wildcard, v6: table6 });
});

test('missing ip6_tables warns when IPv6 listens on the network', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function (logs) {
    answer = function (file) {
      return /ip6tables$/.test(file) ? new Error('Table does not exist') : null;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(logs.log, []);
    assert.deepEqual(logs.warn, ['devtools: port 9998 block confirmed only on IPv4']);
  }, { v4: table + wildcard, v6: table6 + dual });
});

test('missing ip6_tables warns when the IPv6 socket table is unreadable', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function (logs) {
    answer = function (file) {
      return /ip6tables$/.test(file) ? new Error('Table does not exist') : null;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(logs.log, []);
    assert.deepEqual(logs.warn, ['devtools: port 9998 block confirmed only on IPv4']);
  }, { v4: table + wildcard, v6: null });
});

test('unexpected ip6tables failure warns even when IPv6 is not listening', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function (logs) {
    answer = function (file) {
      return /ip6tables$/.test(file) ? new Error('permission denied') : null;
    };
    assert.deepEqual(run(), ['/usr/sbin/iptables']);
    assert.deepEqual(logs.log, []);
    assert.deepEqual(logs.warn, ['devtools: port 9998 block confirmed only on IPv4']);
  }, { v4: table + wildcard, v6: table6 });
});

test('closed6 logs info when IPv4 is quiet and warns on a dual-stack listener', function () {
  tv([FLAG, '/sbin/ip6tables'], function (logs) {
    assert.deepEqual(run(), ['/sbin/ip6tables']);
    assert.deepEqual(logs.log, ['devtools: port 9998 blocked on IPv6 (no IPv4 firewall; not listening on IPv4)']);
    assert.deepEqual(logs.warn, []);
  }, { v4: table, v6: table6 });

  tv([FLAG, '/sbin/ip6tables'], function (logs) {
    assert.deepEqual(run(), ['/sbin/ip6tables']);
    assert.deepEqual(logs.log, []);
    assert.deepEqual(logs.warn, ['devtools: port 9998 block confirmed only on IPv6']);
  }, { v4: table, v6: table6 + dual });
});

test('the dashboard is told when the port could not be closed', function () {
  tv([FLAG, '/usr/sbin/iptables', TABLES], function () {
    answer = function () { return new Error('not permitted'); };
    assert.deepEqual(run(), []);
    assert.equal(devtools.status(), 'open');
  });
});

// A 50QNED80A6A (webOS 10): iptables is there, the kernel's filter table is not (#699).
test('a kernel without a firewall is reported as one', function () {
  tv([FLAG, '/usr/sbin/iptables'], function () {
    answer = function () { return new Error("can't initialize iptables table `filter'"); };
    assert.deepEqual(run(), []);
    assert.equal(devtools.status(), 'unsupported');
  });
});

test('a TV without iptables is reported as having no firewall', function () {
  tv([FLAG], function () {
    assert.deepEqual(run(), []);
    assert.deepEqual(calls, []);
    assert.equal(devtools.status(), 'unsupported');
  });
});

test('the tools are found in /sbin too', function () {
  tv([FLAG, '/sbin/iptables'], function () {
    assert.deepEqual(run(), ['/sbin/iptables']);
  });
});

function runLeaveOpen() {
  var held = null;
  devtools.leaveOpen(function (h) { held = h; });
  assert.ok(held, 'called back');
  return held;
}

test('allowNetworkDebugger takes out a rule an earlier start left', function () {
  tv([FLAG, '/usr/sbin/iptables', '/usr/sbin/ip6tables'], function () {
    assert.deepEqual(runLeaveOpen(), []);
    assert.deepEqual(calls, ['iptables -C', 'iptables -D', 'ip6tables -C', 'ip6tables -D']);
    assert.equal(devtools.status(), 'allowed');
  });
});

test('allowNetworkDebugger leaves a TV without the rule alone', function () {
  tv([FLAG, '/usr/sbin/iptables'], function () {
    answer = function () { return new Error('no rule'); };
    assert.deepEqual(runLeaveOpen(), []);
    assert.deepEqual(calls, ['iptables -C']);
    assert.equal(devtools.status(), 'allowed');
  });
});

test('a rule left in place only counts for its own family', function () {
  tv([FLAG, '/usr/sbin/iptables'], function () {
    answer = function (file, args) { return args[0] === '-D' ? new Error('not permitted') : null; };
    assert.deepEqual(runLeaveOpen(), ['/usr/sbin/iptables']);
    assert.equal(devtools.status(), 'closed4');
  });
});

test('allowNetworkDebugger without Developer Mode touches nothing', function () {
  tv(['/usr/sbin/iptables'], function () {
    assert.deepEqual(runLeaveOpen(), []);
    assert.deepEqual(calls, []);
    assert.equal(devtools.status(), 'off');
  });
});

test('the rule drops 9998 from everything but loopback', function () {
  assert.equal(devtools.RULE.join(' '), 'INPUT -p tcp --dport 9998 ! -i lo -j DROP');
});

test('setNetworkDebuggerAllowed toggles the firewall rule and writes config', function () {
  var controls = require('../server/lib/controls');
  var written = null;
  controls.init({
    config: { allowControl: true, allowNetworkDebugger: false },
    devtools: devtools,
    writeSettings: function (patch, cb) { written = patch; cb(null); },
    updateSummary: function () { return { ok: true, devtools: devtools.status() }; }
  });

  tv([FLAG, '/usr/sbin/iptables'], function () {
    controls.doControl('setNetworkDebuggerAllowed', true, function (res) {
      assert.strictEqual(res.ok, true);
      assert.strictEqual(written.allowNetworkDebugger, true);
      assert.strictEqual(devtools.status(), 'allowed');
    });

    written = null;
    calls = [];
    controls.doControl('setNetworkDebuggerAllowed', 'retry', function (res) {
      assert.equal(res.devtools, 'allowed', 'a stale retry must respect the saved preference');
      assert.deepEqual(calls, []);
      assert.strictEqual(written, null);
    });
    controls.doControl('setNetworkDebuggerAllowed', false, function (res) {
      assert.strictEqual(res.ok, true);
      assert.strictEqual(written.allowNetworkDebugger, false);
      written = null;
      calls = [];
      controls.doControl('setNetworkDebuggerAllowed', 'retry', function (result) {
        assert.equal(result.devtools, 'closed4');
        assert.deepEqual(calls, ['iptables -C']);
        assert.strictEqual(written, null);
      });
      assert.strictEqual(devtools.status(), 'closed4');
    });
  });
});

test('setNetworkDebuggerAllowed is refused when controls are disabled', function () {
  var controls = require('../server/lib/controls');
  controls.init({
    config: { allowControl: false },
    devtools: devtools
  });
  controls.doControl('setNetworkDebuggerAllowed', true, function (res) {
    assert.strictEqual(res.ok, false);
  });
});

var failures = 0;
tests.forEach(function (t) {
  try {
    t[1]();
    console.log('  ✓ ' + t[0]);
  } catch (e) {
    failures++;
    console.log('  ✗ ' + t[0] + '\n      ' + e.message);
  }
});
FILES.forEach(function (f) { delete mockEnv.files[f]; });
mockEnv.restore();
process.exit(failures ? 1 : 0);
