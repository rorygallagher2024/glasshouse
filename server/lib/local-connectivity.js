'use strict';
// Local ConnMan responder. Never change system DNS or the router.
var fs = require('fs'),
  os = require('os'),
  net = require('net'),
  dns = require('dns');
var childProcess = require('child_process');
var execFile = childProcess.execFile,
  execFileSync = childProcess.execFileSync;
var pidofPath = '';
function findPidof() {
  // Some webOS builds install pidof under /bin instead of /usr/bin.
  var paths = ['/usr/bin/pidof', '/bin/pidof', '/usr/sbin/pidof', '/sbin/pidof'];
  for (var i = 0; i < paths.length; i++) {
    try {
      fs.accessSync(paths[i], fs.constants.X_OK);
      return paths[i];
    } catch (_) {}
  }
  return '';
}
// The server must load even on TVs without promises or a per-query resolver.
// Check the tools once at startup. Network availability changes while running.
function supported() {
  var Resolver = dns.promises && dns.promises.Resolver;
  if (
    !Resolver ||
    typeof Resolver.prototype.setLocalAddress !== 'function' ||
    typeof Resolver.prototype.cancel !== 'function' ||
    typeof execFileSync !== 'function' ||
    typeof Promise === 'undefined' ||
    typeof Promise.prototype.finally !== 'function' ||
    typeof Set !== 'function' ||
    typeof fs.rmSync !== 'function' ||
    typeof require('util').promisify !== 'function'
  )
    return false;
  try {
    pidofPath = findPidof();
    if (!pidofPath) return false;
    ['/usr/bin/busctl', '/usr/sbin/iptables', '/usr/sbin/iptables-restore'].forEach(
      function (path) {
        fs.accessSync(path, fs.constants.X_OK);
      }
    );
    checkConfiguration();
    checkNatTable();
    return true;
  } catch (_) {
    return false;
  }
}
function checkNatTable() {
  try {
    var names = fs.readFileSync('/proc/net/ip_tables_names', 'utf8').trim().split(/\s+/);
    if (names.indexOf('nat') !== -1) return;
  } catch (_) {}
  // iptable_nat can be a loadable module that appears only on first iptables -t nat use.
  execFileSync('/usr/sbin/iptables', ['-w', '1', '-t', 'nat', '-S', 'OUTPUT'], opts);
}
// Some LG builds use DNS resolution alone for their online check. The HTTP
// responder cannot receive a request until that firmware option is disabled.
// Keep the original file and use a temporary overlay; the helper verifies
// the running ConnMan systemd service before restarting it.
var httpOverlay = '/run/glasshouse-connman-http';
function dnsOnlyCheck() {
  var general = false;
  return fs.readFileSync('/etc/connman/main.conf', 'utf8').split(/\r?\n/).some(function (line) {
    if (/^\s*\[/.test(line)) general = /^\s*\[General\]\s*$/.test(line);
    return general && /^\s*TakeDnsIpResolutionAsOnline\s*=\s*true\s*$/.test(line);
  });
}
function connmanHttp(action) {
  return execFileSync('/bin/sh', [__dirname + '/connman-http.sh', action, pidofPath], {
    encoding: 'utf8',
    timeout: 6000
  }).trim();
}
function prepareHttpCheck() {
  if (!dnsOnlyCheck() && !fs.existsSync(httpOverlay + '/restart')) return true;
  var result = connmanHttp('enable');
  if (result === 'restarting') return false;
  if (result !== 'ready') throw Error('ConnMan HTTP mode unavailable');
  return true;
}
function restoreHttpCheck() {
  if (!fs.existsSync(httpOverlay)) return false;
  return connmanHttp('restore') === 'restored';
}
function checkConfiguration() {
  if (
    fs
      .readFileSync('/etc/connman/main.conf', 'utf8')
      .split(/\r?\n/)
      .indexOf('Ipv4StatusUrl=http://' + host + '/') < 0
  )
    throw Error('Unsupported ConnMan URL');
  var range = fs
    .readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8')
    .trim()
    .split(/\s+/)
    .map(Number);
  if (!range[0] || !range[1] || (range[0] <= high && range[1] >= low))
    throw Error('Reserved relay ports overlap ephemeral range');
}
var low = 21000,
  high = 21511;
var customSupported = typeof URL === 'function' && typeof AbortController === 'function';
var execute;
var flag = __dirname + '/../local-connectivity.enabled';
var host = 'lgtvonline.lge.com',
  chain = 'GH_LG_ONLINE',
  port = 18762;
var jump = 'OUTPUT -p tcp --dport 80 -j ' + chain;
/** @type {{encoding:'utf8',timeout:number}} */
var opts = { encoding: 'utf8', timeout: 3000 };
// Custom checks use a single verified HTTPS connection pinned to a public IPv4.
// Re-resolve on each check. No proxy, redirects, cookies or credentials.
function checkedUrl(raw) {
  if (
    !customSupported ||
    typeof raw !== 'string' ||
    raw.length > 1024 ||
    !/^https:\/\//i.test(raw) ||
    /[\s\\?#@]/.test(raw)
  )
    throw Error('url');
  var u = new URL(raw);
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    u.href.length > 1024 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|lan|home|invalid|onion|lge\.com|lg\.com)$/.test(u.hostname)
  )
    throw Error('url');
  return u.href;
}
function publicTarget(a) {
  if (!net.isIPv4(a)) return false;
  var octets = a.split('.').map(Number),
    x = octets[0],
    y = octets[1],
    z = octets[2];
  return !(
    x === 0 ||
    x === 10 ||
    x === 127 ||
    x >= 224 ||
    (x === 100 && y >= 64 && y <= 127) ||
    (x === 169 && y === 254) ||
    (x === 172 && y >= 16 && y <= 31) ||
    (x === 192 && (y === 168 || (y === 0 && (z === 0 || z === 2)) || (y === 88 && z === 99))) ||
    (x === 198 && (y === 18 || y === 19 || (y === 51 && z === 100))) ||
    (x === 203 && y === 0 && z === 113) ||
    Object.values(os.networkInterfaces())
      .flat()
      .some(function (item) {
        return item.address === a;
      })
  );
}
var customUrl = '',
  savedUrl = '',
  customResult = null,
  job = null,
  testing = false;
function readMode() {
  if (!fs.existsSync(flag)) return false;
  try {
    var raw = fs.readFileSync(flag, 'utf8').trim();
    if (raw === '1') return true;
    var cfg = JSON.parse(raw);
    if (!customSupported) return cfg.mode === 'simulate';
    savedUrl = checkedUrl(cfg.url);
    if (cfg.mode === 'custom') customUrl = savedUrl;
    return cfg.mode === 'custom' || cfg.mode === 'simulate';
  } catch (_) {
    return false;
  }
}
function saveMode(value, url) {
  var saved = url || savedUrl;
  if (!value && !saved) fs.rmSync(flag, { force: true });
  else {
    var body = saved ? JSON.stringify({ mode: url ? 'custom' : value ? 'simulate' : 'lg', url: saved }) : '1';
    fs.writeFileSync(flag + '.tmp', body + '\n', { mode: 384 /* 0600 */ });
    fs.renameSync(flag + '.tmp', flag);
  }
  customUrl = url;
  savedUrl = saved;
}
function checkHttps(raw, signal) {
  return network().then(function (service) {
    var u = new URL(checkedUrl(raw));
    if (signal.aborted || !service.dns.length) return { ok: false, reason: 'dns' };
    var resolver = new dns.promises.Resolver({ timeout: 1500, tries: 1 });
    resolver.setServers(service.dns);
    resolver.setLocalAddress(service.addr);
    function cancel() {
      resolver.cancel();
    }
    signal.addEventListener('abort', cancel, { once: true });
    return resolver
      .resolve4(u.hostname)
      .finally(function () {
        signal.removeEventListener('abort', cancel);
      })
      .then(
        function (ips) {
          if (signal.aborted) return { ok: false, reason: 'timeout' };
          if (!ips.length || !ips.every(publicTarget)) return { ok: false, reason: 'private' };
          return requestSite(u, ips[0], service.addr, signal);
        },
        function () {
          return { ok: false, reason: 'dns' };
        }
      );
  });
}
function requestSite(u, address, localAddress, signal) {
  return new Promise(function (resolve) {
    var req = require('https').request(
      {
        method: 'HEAD',
        hostname: address,
        localAddress: localAddress,
        port: 443,
        path: u.pathname,
        servername: u.hostname,
        headers: { Host: u.hostname, Connection: 'close' },
        rejectUnauthorized: true,
        agent: false,
        signal: signal,
        maxHeaderSize: 32768
      },
      function (res) {
        var code = res.statusCode;
        res.destroy();
        resolve({ ok: code >= 200 && code < 300, code: code });
      }
    );
    req.on('error', function (e) {
      return resolve({
        ok: false,
        reason: /CERT|TLS|SSL|VERIFY|SELF_SIGNED/.test(/** @type {NodeJS.ErrnoException} */ (e).code || '')
          ? 'tls'
          : 'connect'
      });
    });
    req.end();
  });
}
function startCheck(raw) {
  var controller = new AbortController();
  var timeout = setTimeout(function () {
    return controller.abort();
  }, 5000);
  var promise = checkHttps(raw, controller.signal)
    .catch(function () {
      return { ok: false, reason: 'connect' };
    })
    .then(function (result) {
      return controller.signal.aborted ? { ok: false, reason: 'timeout' } : result;
    })
    .finally(function () {
      return clearTimeout(timeout);
    });
  return { controller: controller, promise: promise };
}
exports.checkedUrl = checkedUrl;
exports.testUrl = function (url) {
  if (testing) return Promise.resolve({ ok: false, reason: 'busy' });
  testing = true;
  return startCheck(url).promise.finally(function () {
    testing = false;
  });
};
function answer(client, id, seq) {
  if (id !== epoch || seq !== trial || !ready) return client.destroy();
  if (!customUrl) return answerOnline(client, id, seq);
  if (!job) {
    last = 0;
    customResult = null;
    var current = startCheck(customUrl);
    job = current;
    current.promise.finally(function () {
      if (job === current) job = null;
    });
  }
  job.promise
    .then(function (result) {
      if (id !== epoch || seq !== trial || !ready) return client.destroy();
      customResult = result;
      cached = null;
      if (client.destroyed) return;
      if (!result.ok) {
        clearTimeout(probeTimer);
        client.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      answerOnline(client, id, seq);
    })
    .catch(function () {
      client.destroy();
    });
}
function answerOnline(client, id, seq) {
  client.end(
    'HTTP/1.1 200 OK\r\nX-ConnMan-Status: online\r\nConnection: close\r\nContent-Length: 3\r\n\r\nOK\n',
    function () {
      if (id === epoch && seq === trial) {
        last = Date.now();
        cached = null;
      }
    }
  );
}
exports.supported = supported();
exports.customSupported = exports.supported && customSupported;
if (exports.supported) execute = require('util').promisify(execFile);
var enabled = exports.supported && readMode(),
  ready = false,
  error = '',
  dnsIssue = false;
var epoch = 0,
  timer,
  luna,
  profile = '',
  addresses = [],
  expires = 0,
  ip = '',
  listener;
var pending = false,
  requestedAt = 0,
  last = 0,
  startedAt = 0,
  trial = 0,
  probeTimer;
var inFlight,
  cached,
  sampledAt = 0,
  serviceRequest;
var sockets = exports.supported ? new Set() : null;
function defaults(text) {
  return text
    .trim()
    .split('\n')
    .map(function (line) {
      return line.trim().split(/\s+/);
    })
    .filter(function (r) {
      return (
        r[1] === '00000000' &&
        r[7] === '00000000' &&
        (parseInt(r[3], 16) & 0x201) === 1 &&
        /^[\w.-]+$/.test(r[0])
      );
    })
    .sort(function (a, b) {
      return Number(a[6]) - Number(b[6]);
    });
}
// GetServices is priority ordered. Never return or log raw entries (credentials).
function activeService(rows, routes, interfaces) {
  for (var i = 0; i < routes.length; i++) {
    var name = routes[i][0];
    for (var j = 0; j < rows.length; j++) {
      var s = rows[j][1];
      var ipv4 = s.IPv4 && s.IPv4.data,
        ethernet = s.Ethernet && s.Ethernet.data;
      var addr = ipv4 && ipv4.Address && ipv4.Address.data;
      if (
        !s.State ||
        ['ready', 'online'].indexOf(s.State.data) < 0 ||
        !net.isIPv4(addr) ||
        !ethernet ||
        !ethernet.Interface ||
        ethernet.Interface.data !== name ||
        !interfaces[name] ||
        !interfaces[name].some(function (a) {
          return !a.internal && a.address === addr;
        })
      )
        continue;
      var servers = s.Nameservers && s.Nameservers.data;
      var list = Array.isArray(servers)
        ? servers.filter(function (v) {
            return typeof v === 'string' && net.isIP(v);
          })
        : [];
      return { name: name, addr: addr, dns: Array.from(new Set(list)) };
    }
  }
  throw Error('No active IPv4 service');
}
function connmanArgs(method) {
  var args = ['--json=short', 'call', 'net.connman', '/', 'net.connman.Manager', method];
  if (process.env.DBUS_SYSTEM_BUS_ADDRESS) return args;
  // Some TVs have separate /run and /var/run directories, with the bus in the latter.
  var socketPaths = ['/run/dbus/system_bus_socket', '/var/run/dbus/system_bus_socket'];
  for (var i = 0; i < socketPaths.length; i++) {
    try {
      if (fs.statSync(socketPaths[i]).isSocket()) {
        args.unshift('--address=unix:path=' + socketPaths[i]);
        break;
      }
    } catch (_) {}
  }
  return args;
}
function network() {
  if (!serviceRequest)
    serviceRequest = execute(
      '/usr/bin/busctl',
      connmanArgs('GetServices'),
      { timeout: 2000, maxBuffer: 1024 * 1024 }
    )
      .then(function (result) {
        var stdout = result.stdout;
        var routes = defaults(fs.readFileSync('/proc/net/route', 'utf8'));
        return activeService(JSON.parse(stdout).data[0], routes, os.networkInterfaces());
      })
      .catch(function () {
        throw Error('No active ConnMan service');
      })
      .finally(function () {
        serviceRequest = null;
      });
  return serviceRequest;
}
function resolve(service) {
  if (!service.dns.length) throw Error('No DNS servers');
  var resolver = new dns.promises.Resolver({ timeout: 2000, tries: 2 });
  resolver.setServers(service.dns);
  resolver.setLocalAddress(service.addr);
  return resolver.resolve4(host, { ttl: true }).then(function (rows) {
    var ttl = 300,
      addresses = [];
    rows.forEach(function (row) {
      if (addresses.indexOf(row.address) < 0) addresses.push(row.address);
      ttl = Math.min(ttl, row.ttl || 15);
    });
    return { list: addresses.sort(), ttl: 1000 * Math.max(15, ttl) };
  });
}
function targets(list, addr) {
  if (list.length === 1 && list[0] === '0.0.0.0') return [addr];
  if (
    !list.length ||
    list.length > 20 ||
    list.some(function (x) {
      return (
        !net.isIPv4(x) ||
        /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
          x
        ) ||
        +x.split('.')[0] >= 224
      );
    })
  )
    throw Error('Unsupported DNS response');
  return list;
}
// Only our relay uses this non-ephemeral source port range. Prevent recursion.
var cursor = low;
function rules(addr, dests) {
  return dests.map(function (dst) {
    return (
      '-A ' +
      chain +
      ' -s ' +
      addr +
      '/32 -d ' +
      dst +
      '/32 -p tcp -m tcp ! --sport ' +
      low +
      ':' +
      high +
      ' --dport 80 -j DNAT --to-destination ' +
      addr +
      ':' +
      port
    );
  });
}
function reconcileOps(table, wanted) {
  var lines = table.trim().split('\n'),
    exists = lines.includes('-N ' + chain);
  var hooks = lines.filter(function (x) {
    return x.startsWith('-A OUTPUT ') && x.endsWith(' -j ' + chain);
  });
  var own = lines.filter(function (x) {
    return x.startsWith('-A ' + chain + ' ');
  });
  if (!wanted.length && !exists && !hooks.length) return null;
  var hook = '-A ' + jump.replace('-p tcp ', '-p tcp -m tcp ');
  if (
    exists &&
    wanted.length &&
    hooks.length === 1 &&
    hooks[0] === hook &&
    own.join('\n') === wanted.join('\n')
  )
    return null;
  var ops = ['*nat'];
  if (exists) ops.push('-F ' + chain);
  else if (wanted.length) ops.push(':' + chain + ' - [0:0]');
  hooks.forEach(function (h) {
    ops.push('-D ' + h.slice(3));
  });
  if (wanted.length) ops.push.apply(ops, wanted.concat('-I ' + jump));
  else if (exists) ops.push('-X ' + chain);
  return ops.join('\n') + '\nCOMMIT\n';
}
function reconcile(table, wanted) {
  var input = reconcileOps(table, wanted);
  if (!input) return false;
  execFileSync('/usr/sbin/iptables-restore', ['-w', '1', '--noflush'], {
    encoding: opts.encoding,
    timeout: opts.timeout,
    input: input
  });
  return true;
}
function reconcileAsync(table, wanted) {
  var input = reconcileOps(table, wanted);
  if (!input) return Promise.resolve(false);
  return new Promise(function (resolve, reject) {
    var child = execFile('/usr/sbin/iptables-restore', ['-w', '1', '--noflush'], opts, function (err) {
      if (err) return reject(err);
      resolve(true);
    });
    if (child && child.stdin) child.stdin.end(input);
  });
}
var natArgs = ['-w', '1', '-t', 'nat', '-S'];
function clearRules() {
  reconcile(execFileSync('/usr/sbin/iptables', natArgs, opts), []);
}
function clearRulesAsync() {
  return execute('/usr/sbin/iptables', natArgs, opts).then(function (result) {
    return reconcileAsync(result.stdout, []);
  });
}
function remember(s) {
  sockets.add(s);
  s.once('close', function () {
    return sockets.delete(s);
  });
  s.on('error', function () {
    return s.destroy();
  });
  return s;
}
function hexIp(addr) {
  return Buffer.from(addr.split('.').map(Number).reverse()).toString('hex').toUpperCase();
}
// The local client's socket still records its original destination before DNAT.
// Refuse direct connections to the listener or ambiguous source-port matches.
function original(client, dests) {
  if (client.remoteAddress !== ip) return null;
  var src = hexIp(ip) + ':' + client.remotePort.toString(16).padStart(4, '0').toUpperCase();
  var matches = [];
  var lines = fs.readFileSync('/proc/net/tcp', 'utf8').trim().split('\n');
  lines.forEach(function (line) {
    var cols = line.trim().split(/\s+/);
    if (cols[1] !== src || cols[3] !== '01') return;
    var dest = dests.find(function (d) {
      return cols[2] === hexIp(d) + ':0050';
    });
    if (dest) matches.push({ dest: dest, inode: cols[9] });
  });
  return matches.length === 1 ? matches[0] : null;
}
// An unreadable owner is not evidence that the client belongs to another app.
function isConnMan(inode) {
  if (!inode || inode === '0') return null;
  try {
    var pid = execFileSync(pidofPath, ['connmand'], opts).trim();
    if (!/^\d+$/.test(pid)) return null;
    var dir = '/proc/' + pid + '/fd/';
    var uncertain = false;
    var found = fs.readdirSync(dir).some(function (fd) {
      try {
        return fs.readlinkSync(dir + fd) === 'socket:[' + inode + ']';
      } catch (_) {
        uncertain = true;
        return false;
      }
    });
    return found || (uncertain ? null : false);
  } catch (_) {
    return null;
  }
}
function isConnManAsync(inode) {
  if (!inode || inode === '0') return Promise.resolve(null);
  return execute(pidofPath, ['connmand'], opts).then(
    function (res) {
      var pid = String((res && res.stdout) || '').trim();
      if (!/^\d+$/.test(pid)) return null;
      var dir = '/proc/' + pid + '/fd/';
      var readdir = fs.promises && fs.promises.readdir;
      var readlink = fs.promises && fs.promises.readlink;
      if (typeof readdir === 'function' && typeof readlink === 'function') {
        return readdir(dir).then(
          function (fds) {
            var uncertain = false;
            return Promise.all(
              fds.map(function (fd) {
                return readlink(dir + fd).then(
                  function (target) {
                    return target === 'socket:[' + inode + ']';
                  },
                  function () {
                    uncertain = true;
                    return false;
                  }
                );
              })
            ).then(function (hits) {
              return hits.indexOf(true) !== -1 || (uncertain ? null : false);
            });
          },
          function () {
            return null;
          }
        );
      }
      var uncertainSync = false;
      var found = fs.readdirSync(dir).some(function (fd) {
        try {
          return fs.readlinkSync(dir + fd) === 'socket:[' + inode + ']';
        } catch (_) {
          uncertainSync = true;
          return false;
        }
      });
      return found || (uncertainSync ? null : false);
    },
    function () {
      return null;
    }
  );
}
// Pass other clients through unchanged, even for an IP shared with LG.
// The destination is derived from the socket, never from an HTTP header.
function relay(client, dest, prefix, attempt) {
  if (attempt === undefined) {
    attempt = 0;
  }
  if (client.destroyed) return;
  if (attempt > high - low) return client.destroy();
  var localPort = cursor;
  cursor = cursor === high ? low : cursor + 1;
  var upstream = remember(
    net.createConnection({ host: dest, port: 80, localAddress: ip, localPort: localPort })
  );
  var stop = function () {
    return upstream.destroy();
  };
  client.once('close', stop);
  upstream.setTimeout(15000, stop);
  var retryPort = false;
  upstream.once('error', function (e) {
    retryPort = e.code === 'EADDRINUSE' || e.code === 'EADDRNOTAVAIL';
  });
  upstream.once('close', function () {
    client.off('close', stop);
    if (retryPort) relay(client, dest, prefix, attempt + 1);
    else client.destroy();
  });
  upstream.once('connect', function () {
    upstream.setTimeout(0);
    if (prefix) upstream.write(prefix);
    upstream.pipe(client);
    client.pipe(upstream);
  });
}
function accept(client) {
  remember(client);
  var link;
  try {
    if (ready) link = original(client, targets(addresses, ip));
  } catch (_) {}
  if (!link) return client.destroy();
  var id = epoch,
    seq = trial;
  client.pause();
  client.setTimeout(3000, function () {
    return client.destroy();
  });
  isConnManAsync(link.inode)
    .then(function (owner) {
      if (client.destroyed || id !== epoch || seq !== trial || !ready) return client.destroy();
      if (owner === null) return client.destroy();
      if (!owner) {
        client.setTimeout(0);
        return relay(client, link.dest);
      }
      var data = Buffer.alloc(0);
      client.on('data', function read(chunk) {
        data = Buffer.concat([data, chunk]);
        if (data.length < 8192 && data.indexOf('\r\n\r\n') < 0) return;
        client.off('data', read);
        client.pause();
        client.setTimeout(0);
        var lines = data.toString('latin1').split('\r\n');
        var hosts = lines
          .filter(function (x) {
            return /^host:/i.test(x);
          })
          .map(function (x) {
            return x.slice(5).trim().toLowerCase();
          });
        if (
          !/^GET \/ HTTP\/1\.[01]$/.test(lines[0]) ||
          hosts.length !== 1 ||
          ![host, host + ':80'].includes(hosts[0])
        )
          return relay(client, link.dest, data);
        client.resume();
        try {
          answer(client, id, seq);
        } catch (_) {
          client.destroy();
        }
      });
      client.resume();
    })
    .catch(function () {
      client.destroy();
    });
}
function resetTrial() {
  if (job) job.controller.abort();
  job = null;
  customResult = null;
  clearTimeout(probeTimer);
  trial++;
  last = 0;
  cached = null;
  startedAt = process.uptime();
}
function closeState() {
  clearTimeout(timer);
  epoch++;
  resetTrial();
  if (listener) {
    listener.close();
    listener = null;
  }
  sockets.forEach(function (socket) {
    socket.destroy();
  });
  ip = profile = '';
  expires = 0;
  addresses = [];
  ready = false;
}
function close() {
  closeState();
  clearRules();
}
function closeAsync() {
  closeState();
  return clearRulesAsync();
}
function probe() {
  if (luna) luna('com.webos.service.connectionmanager/checkinternetstatus', {}, function () {});
}
function retry(e, dnsFailure) {
  if (dnsFailure === undefined) {
    dnsFailure = false;
  }
  var closing = closeAsync();
  var id = epoch;
  error = e.code || 'unavailable';
  dnsIssue = dnsFailure;
  closing
    .catch(function () {
      if (id !== epoch) return;
      error = 'unavailable';
      dnsIssue = false;
    })
    .finally(function () {
      if (id === epoch && enabled) timer = setTimeout(run, 15000);
    });
}
function open(addr) {
  var s = net.createServer(accept);
  listener = s;
  s.maxConnections = 64;
  return new Promise(function (ok, fail) {
    s.on('error', function (e) {
      if (listener === s && s.listening) retry(e);
      else fail(e);
    });
    s.listen(port, addr, function () {
      return ok(undefined);
    });
  });
}
function run() {
  if (!enabled) return;
  try {
    checkConfiguration();
    if (!prepareHttpCheck()) {
      // The daemon is restarting. Wait for its new process, then discover
      // the active service and install the redirect as usual.
      error = '';
      startedAt = process.uptime();
      timer = setTimeout(run, 2000);
      return Promise.resolve();
    }
  } catch (_) {
    retry({ code: 'connman-http-config' });
    return Promise.resolve();
  }
  var id = epoch,
    dnsFailure = false;
  return network()
    .then(function (service) {
      if (id !== epoch) return;
      var key = JSON.stringify(service);
      if (key === profile) return refresh(service);
      var closing = closeAsync();
      id = epoch;
      return closing.then(function () {
        if (id !== epoch) return;
        checkConfiguration();
        profile = key;
        ip = service.addr;
        error = '';
        dnsIssue = false;
        return open(ip).then(function () {
          return refresh(service);
        });
      });
    })
    .catch(failed);
  function refresh(service) {
    if (id !== epoch) return;
    if (Date.now() < expires) return install(addresses);
    dnsFailure = true;
    return resolve(service).then(function (result) {
      if (id !== epoch) return;
      expires = Date.now() + result.ttl;
      return install(result.list);
    });
  }
  function install(list) {
    var dests = targets(list, ip);
    dnsFailure = false;
    return execute('/usr/sbin/iptables', natArgs, opts).then(function (result) {
      if (id !== epoch) return;
      return reconcileAsync(result.stdout, rules(ip, dests)).then(function (repaired) {
        if (id !== epoch) return;
        var changed = !ready || dnsIssue || list.join() !== addresses.join();
        addresses = list;
        ready = true;
        error = '';
        dnsIssue = false;
        if (changed || repaired) {
          resetTrial();
          probe();
          var seq = trial;
          probeTimer = setTimeout(function () {
            if (enabled && seq === trial && ready && !last) probe();
          }, 5000);
        }
        var nextMs = Math.max(15000, Math.min(30000, expires - Date.now()));
        timer = setTimeout(run, nextMs);
      });
    });
  }
  function failed(e) {
    if (id !== epoch) return;
    if (dnsFailure && ready && listener && addresses.length) {
      // ConnMan can keep a cached address. Keep the matching rules until
      // a successful refresh, a network change, or the feature is disabled.
      dnsIssue = true;
      error = e.code || 'dns';
      expires = 0;
      timer = setTimeout(run, 15000);
    } else retry(e, dnsFailure);
  }
}
function stop(restore) {
  if (!exports.supported) return;
  enabled = false;
  try {
    close();
  } catch (_) {
    console.warn('local-connectivity cleanup failed');
  }
  if (restore) {
    try {
      restoreHttpCheck();
    } catch (_) {
      console.warn('ConnMan HTTP configuration restore failed');
    }
  }
}
exports.start = function (call) {
  if (!exports.supported) return;
  luna = call;
  // Keep the volatile configuration across a server restart. An explicit
  // stop (tvwebctl or uninstall) and LG mode restore it.
  process.once('exit', function () { stop(false); });
  if (enabled) run();
  else {
    clearRulesAsync().then(function () { restoreHttpCheck(); }).catch(function () {
      console.warn('local-connectivity cleanup failed');
    });
  }
};
exports.stop = function () { stop(true); };
exports.set = function (value, url) {
  if (url === undefined) {
    url = '';
  }
  if (!exports.supported) throw Error('Unsupported TV');
  if (url) url = checkedUrl(url);
  saveMode(value, url);
  enabled = value;
  error = '';
  dnsIssue = false;
  requestedAt = 0;
  var closing = closeAsync();
  var id = epoch;
  return closing.then(function () {
    if (id !== epoch) return;
    if (value) run();
    else if (!restoreHttpCheck()) probe();
  });
};
// The state reported by webOS can remain online long after a single probe.
exports.status = function () {
  return {
    enabled: enabled,
    ready: ready,
    customSupported: customSupported,
    custom: !!customUrl,
    url: savedUrl,
    result: customResult,
    probing: !!job,
    last: !!last,
    recent: !!last && Date.now() >= last && Date.now() - last < 60000,
    error: error,
    dnsIssue: dnsIssue,
    requestedAt: requestedAt,
    pending: pending,
    starting: enabled && !error && process.uptime() - startedAt < 15
  };
};
exports.forceCheck = function () {
  if (pending || (requestedAt && Date.now() >= requestedAt && Date.now() - requestedAt < 3000))
    return Promise.resolve(200);
  pending = true;
  resetTrial();
  var seq = trial;
  return new Promise(function (resolve) {
    var timeout = setTimeout(function () {
      resolve(false);
    }, 5000);
    luna('com.webos.service.connectionmanager/checkinternetstatus', {}, function (reply) {
      clearTimeout(timeout);
      resolve(!!reply && reply.returnValue === true);
    });
  })
    .then(function (accepted) {
      if (!accepted) return 502;
      if (seq !== trial) return 200;
      requestedAt = Date.now();
      if (enabled) startedAt = process.uptime();
      // The Luna reply acknowledges the request, not the result.
      return new Promise(function (resolve) {
        setTimeout(resolve, 1500);
      })
        .then(function () {
          return inFlight;
        })
        .then(function () {
          cached = null;
          return 200;
        });
    })
    .finally(function () {
      pending = false;
    });
};
// Read the real manager state independently of the local responder.
function managerState() {
  return new Promise(function (resolve) {
    require('child_process').execFile(
      '/usr/bin/busctl',
      connmanArgs('GetProperties'),
      { timeout: 2000, maxBuffer: 16384 },
      function (err, out) {
        if (err) return resolve(null);
        try {
          var value = JSON.parse(out).data[0].State.data;
          resolve(
            [
              'idle',
              'offline',
              'ready',
              'online',
              'association',
              'configuration',
              'disconnect',
              'failure'
            ].includes(value)
              ? value
              : null
          );
        } catch (_) {
          resolve(null);
        }
      }
    );
  });
}
function webosStatus() {
  return new Promise(function (resolve) {
    var timeout = setTimeout(function () {
      return resolve({});
    }, 2200);
    try {
      luna('com.palm.connectionmanager/getStatus', {}, function (r) {
        clearTimeout(timeout);
        resolve({
          checking: !!(r && ((r.wifi && r.wifi.checkingInternet) || (r.wired && r.wired.checkingInternet))),
          http:
            r && typeof r.isInternetHttpConnectionAvailable === 'boolean'
              ? r.isInternetHttpConnectionAvailable
              : null,
          internet:
            r && typeof r.isInternetConnectionAvailable === 'boolean'
              ? r.isInternetConnectionAvailable
              : null
        });
      });
    } catch (_) {
      clearTimeout(timeout);
      resolve({});
    }
  });
}
exports.readNetwork = function () {
  if (inFlight) return inFlight;
  if (cached && Date.now() >= sampledAt && Date.now() - sampledAt < 1500) return Promise.resolve(cached);
  inFlight = Promise.all([managerState(), webosStatus()])
    .then(function (values) {
      var state = values[0],
        webos = values[1];
      sampledAt = Date.now();
      var reachable = webos.http == null ? webos.internet : webos.http;
      if (reachable === false && last && Date.now() - last > 3000) last = 0;
      cached = Object.assign({ state: state }, webos);
      return cached;
    })
    .finally(function () {
      inFlight = null;
    });
  return inFlight;
};
exports.connectionDetails = function () {
  var details = { dns: [], host: host, ipv4: [] };
  return network()
    .then(function (service) {
      details.dns = service.dns;
      if (enabled && ready && JSON.stringify(service) === profile) {
        details.ipv4 = addresses.slice();
        return details;
      }
      return resolve(service).then(function (answer) {
        details.ipv4 = answer.list;
        return details;
      });
    })
    .catch(function () {
      return details;
    });
};
