/**
 * test/test-read-token.js - the read token only opens approved read routes.
 *
 * Strict ES5: runs on node 0.12.
 */
var assert = require('assert');
var events = require('events');
var fs = require('fs');
var path = require('path');
var routes = require('../server/lib/routes');
var sonos = require('../server/lib/sonos');

console.log('Running test-read-token.js ...');

function createMockReq(opts) {
  opts = opts || {};
  var req = new events.EventEmitter();
  req.url = opts.url || '/';
  req.method = opts.method || 'GET';
  req.headers = opts.headers || {};
  req.connection = {
    remoteAddress: opts.remoteAddress !== undefined ? opts.remoteAddress : '192.168.1.100'
  };
  req.destroy = function () { req.destroyed = true; };
  return req;
}

function createMockRes(cb) {
  var res = {
    statusCode: null,
    headers: null,
    body: '',
    writeHead: function (code, headers) {
      res.statusCode = code;
      res.headers = headers;
    },
    end: function (chunk) {
      if (chunk) res.body += chunk.toString();
      if (cb) cb(res);
    }
  };
  return res;
}

var mainToken = 'main-token-value-123';
var readToken = 'read-token-value-123';
var answered = 0;
var requests = 0;

function request(method, url, headers, remoteAddress) {
  requests++;
  var response = null;
  routes.handleRequest(
    createMockReq({
      method: method,
      url: url,
      headers: headers || {},
      remoteAddress: remoteAddress
    }),
    createMockRes(function (res) {
      answered++;
      response = res;
    })
  );
  assert.ok(response, method + ' ' + url + ' did not answer synchronously');
  return response;
}

function expectStatus(method, url, headers, expected, remoteAddress) {
  var res = request(method, url, headers, remoteAddress);
  assert.strictEqual(res.statusCode, expected, method + ' ' + url + ': ' + res.body);
  return res;
}

function expectReadOnly(method, url, headers) {
  var res = expectStatus(method, url, headers, 403);
  assert.strictEqual(JSON.parse(res.body).error, 'read-only token', method + ' ' + url);
}

function expectAllowedRead(pathname, headers) {
  var res = request('GET', pathname, headers);
  assert.notStrictEqual(res.statusCode, 401, pathname + ' returned 401');
  assert.notStrictEqual(res.statusCode, 403, pathname + ' returned 403');
}

function readRoutesFromSource() {
  var sourcePath = path.join(__dirname, '../server/lib/routes.js');
  var source = fs.readFileSync(sourcePath, 'utf8');
  var literal = /var READ_ROUTES = \{([\s\S]*?)\n\};/.exec(source);
  assert.ok(literal, 'READ_ROUTES literal exists');
  var entries = {};
  var entryPattern = /'([^']+)'\s*:\s*true/g;
  var entry;
  while ((entry = entryPattern.exec(literal[1]))) entries[entry[1]] = true;
  return Object.keys(entries);
}

var logCalls = [];
var fullConfig = {
  token: mainToken,
  readToken: readToken,
  allowControl: true,
  web: { enabled: false },
  mqtt: { enabled: false },
  device: { id: 'lg' }
};
var statsFixture = {
  ok: true,
  oled: {},
  mac: 'aa:bb:cc:dd:ee:ff',
  address: '192.0.2.10',
  address6: '2001:db8::10',
  ssid: 'ExampleSSID',
  hostname: 'tv.example',
  remote: { mac: '11:22:33:44:55:66', battery: 80 }
};

function mqttStatus() {
  return {
    state: 'disabled', broker: '', tls: false, detail: '',
    since: Date.now(), lastPublish: 0, latencyMs: null
  };
}

routes.init({
  config: fullConfig,
  getMqttStatus: mqttStatus,
  fromHomebrewChannel: function () { return false; },
  telemetry: {
    collectStats: function (cb) { cb(statsFixture); },
    hdmiInputs: function (cb) { cb({ ok: true, inputs: [] }); },
    collectCpuProcesses: function (cb) { cb({ ok: true, processes: [] }); },
    inputNameMap: {},
    getSoundOutputs: function () { return []; }
  },
  oled: {
    oledProtControllable: function () { return false; },
    serviceMenuState: function (cb) { cb({ ok: true, app: false, lockable: false, writable: false }); }
  },
  logs: {
    getLogs: function (opts, cb) {
      logCalls.push({ endpoint: 'logs', redact: opts.redact });
      cb(null, { ok: true });
    },
    getPowerTimeouts: function (opts, cb) {
      logCalls.push({ endpoint: 'power-timeouts', redact: opts.redact });
      cb(null, { ok: true });
    },
    debugRemaining: function () { return 0; }
  },
  updater: {
    updateSummary: function () { return { ok: true }; }
  },
  privacy: {
    tvUpdatesBlocked: function () { return false; }
  },
  perfHistory: {
    query: function () { return { ok: true }; },
    activity: function () { return { ok: true }; }
  },
  history: {
    query: function () { return { hours: [] }; },
    status: function () { return { running: false }; }
  },
  screentime: {
    status: function () { return {}; }
  },
  audio: {
    status: function (cb) { cb({ ok: true }); },
    soundTestAvailable: function () { return false; }
  },
  lgSettings: {
    collect: function (sections, cb) { cb({ rows: [] }); }
  },
  game: {
    frameRate: function () { return { port: null, frameRate: 0, vrrType: 'off' }; },
    live: function () { return { ok: true }; }
  },
  iptv: {
    healthStatus: function () { return { ok: true }; }
  },
  luna: function (service, params, cb) { cb({}); }
});

(function testEveryReadRoute() {
  var paths = readRoutesFromSource();
  assert.ok(paths.length > 0, 'READ_ROUTES has entries');
  for (var i = 0; i < paths.length; i++) {
    var get = request('GET', paths[i], { authorization: 'Bearer ' + readToken });
    assert.notStrictEqual(get.statusCode, 401, paths[i] + ' GET returned 401');
    assert.notStrictEqual(get.statusCode, 403, paths[i] + ' GET returned 403');
    var head = request('HEAD', paths[i], { authorization: 'Bearer ' + readToken });
    assert.strictEqual(head.statusCode, get.statusCode, paths[i] + ' HEAD status differs from GET');
  }
  console.log('  ✓ every READ_ROUTES path accepts read-token GET and matching HEAD statuses');
})();

(function testHeadStats() {
  expectStatus('HEAD', '/api/stats', { authorization: 'Bearer ' + readToken }, 200);
  console.log('  ✓ readToken can HEAD /api/stats');
})();

(function testMainTokenHeadMatchesGet() {
  var paths = ['/api/audio', '/api/tv-activity'];
  for (var i = 0; i < paths.length; i++) {
    var get = request('GET', paths[i], { authorization: 'Bearer ' + mainToken });
    var head = request('HEAD', paths[i], { authorization: 'Bearer ' + mainToken });
    assert.strictEqual(head.statusCode, get.statusCode, paths[i] + ' main-token HEAD status differs from GET');
  }
  console.log('  ✓ main-token HEAD matches GET for audio and tv-activity');
})();

(function testStatsNetworkIdentityTrim() {
  var hidden = ['mac', 'address', 'address6', 'ssid', 'hostname'];
  var read = JSON.parse(expectStatus('GET', '/api/stats', {
    authorization: 'Bearer ' + readToken
  }, 200).body);
  for (var i = 0; i < hidden.length; i++) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(read, hidden[i]), false, hidden[i] + ' is omitted');
  }
  assert.strictEqual(Object.prototype.hasOwnProperty.call(read.remote, 'mac'), false);
  assert.strictEqual(read.remote.battery, 80);
  assert.strictEqual(read.ok, true);
  assert.ok(read.oled);

  var settings = JSON.parse(expectStatus('GET', '/api/stats?with=settings', {
    authorization: 'Bearer ' + readToken
  }, 200).body);
  for (i = 0; i < hidden.length; i++) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(settings, hidden[i]), false, hidden[i] + ' is omitted with settings');
  }
  assert.strictEqual(Object.prototype.hasOwnProperty.call(settings.remote, 'mac'), false);
  assert.strictEqual(settings.remote.battery, 80);
  assert.ok(settings.lgSettings);

  routes.init({
    config: fullConfig,
    piccapStatus: function (cb) { cb({ running: false }); }
  });
  var copied = JSON.parse(expectStatus('GET', '/api/stats', {
    authorization: 'Bearer ' + readToken
  }, 200).body);
  for (i = 0; i < hidden.length; i++) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(copied, hidden[i]), false, hidden[i] + ' is omitted from copied stats');
  }
  assert.strictEqual(Object.prototype.hasOwnProperty.call(copied.remote, 'mac'), false);
  assert.strictEqual(copied.remote.battery, 80);

  routes.init({ config: fullConfig });
  var main = JSON.parse(expectStatus('GET', '/api/stats', {
    authorization: 'Bearer ' + mainToken
  }, 200).body);
  assert.strictEqual(main.mac, statsFixture.mac);
  assert.strictEqual(main.address, statsFixture.address);
  assert.strictEqual(main.address6, statsFixture.address6);
  assert.strictEqual(main.ssid, statsFixture.ssid);
  assert.strictEqual(main.hostname, statsFixture.hostname);
  assert.strictEqual(main.remote.mac, statsFixture.remote.mac);
  assert.strictEqual(main.remote.battery, 80);

  var mainSettings = JSON.parse(expectStatus('GET', '/api/stats?with=settings', {
    authorization: 'Bearer ' + mainToken
  }, 200).body);
  assert.strictEqual(mainSettings.mac, statsFixture.mac);
  assert.strictEqual(mainSettings.remote.mac, statsFixture.remote.mac);
  assert.strictEqual(statsFixture.mac, 'aa:bb:cc:dd:ee:ff');
  assert.strictEqual(statsFixture.remote.mac, '11:22:33:44:55:66');
  console.log('  ✓ read-token stats omit network identity without mutating telemetry; main-token stats are unchanged');
})();

(function testSonosIdentityTrim() {
  var sonosId = 'RINCON_11223344556601400';
  var config = {
    token: mainToken,
    readToken: readToken,
    allowControl: true,
    web: { enabled: false },
    sonos: { host: '192.0.2.20', id: sonosId }
  };
  var originalStatus = sonos.status;
  sonos.status = function (target, cb) {
    cb(null, { model: 'Sonos Arc' });
  };
  routes.init({
    config: config,
    audio: {
      status: function (cb) { cb({ ok: true }); },
      soundTestAvailable: function () { return false; }
    },
    lgSettings: {
      collect: function (sections, cb) { cb({ rows: [] }); }
    },
    telemetry: {
      inputNameMap: {},
      getSoundOutputs: function () { return []; }
    }
  });
  try {
    var read = JSON.parse(expectStatus('GET', '/api/audio?with=settings&sonos=1', {
      authorization: 'Bearer ' + readToken
    }, 200).body);
    assert.ok(read.sonos);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(read.sonos, 'id'), false);

    var main = JSON.parse(expectStatus('GET', '/api/audio?with=settings&sonos=1', {
      authorization: 'Bearer ' + mainToken
    }, 200).body);
    assert.strictEqual(main.sonos.id, sonosId);
    console.log('  ✓ read-token audio omits the Sonos id; main-token audio retains it');
  } finally {
    sonos.status = originalStatus;
  }
})();

(function testReadTokenDenials() {
  var denied = [
    ['POST', '/api/audio'],
    ['POST', '/api/screentime'],
    ['POST', '/api/iptv/health'],
    ['POST', '/api/control'],
    ['GET', '/api/settings'],
    ['GET', '/api/backup'],
    ['GET', '/api/sysinfo'],
    ['GET', '/api/ssh'],
    ['GET', '/api/processes'],
    ['GET', '/api/storage'],
    ['GET', '/api/caps/../settings'],
    ['GET', '/api/caps/'],
    ['GET', '/api//settings'],
    ['GET', '/api/caps%2F..%2Fsettings']
  ];
  for (var i = 0; i < denied.length; i++) {
    expectReadOnly(denied[i][0], denied[i][1], { authorization: 'Bearer ' + readToken });
  }
  console.log('  ✓ readToken receives 403 read-only token for writes, private routes and path probes');
})();

(function testLogsAlwaysRedactedForReadToken() {
  var before = logCalls.length;
  expectStatus('GET', '/api/logs', { authorization: 'Bearer ' + readToken }, 200);
  assert.strictEqual(logCalls[before].endpoint, 'logs');
  assert.strictEqual(logCalls[before].redact, true);
  before = logCalls.length;
  expectStatus('GET', '/api/logs/power-timeouts', { authorization: 'Bearer ' + readToken }, 200);
  assert.strictEqual(logCalls[before].endpoint, 'power-timeouts');
  assert.strictEqual(logCalls[before].redact, true);

  before = logCalls.length;
  expectStatus('GET', '/api/logs', { authorization: 'Bearer ' + mainToken }, 200);
  assert.strictEqual(logCalls[before].endpoint, 'logs');
  assert.strictEqual(logCalls[before].redact, false);
  before = logCalls.length;
  expectStatus('GET', '/api/logs/power-timeouts', { authorization: 'Bearer ' + mainToken }, 200);
  assert.strictEqual(logCalls[before].endpoint, 'power-timeouts');
  assert.strictEqual(logCalls[before].redact, false);
  console.log('  ✓ readToken log views are redacted; main-token log views keep their existing default');
})();

(function testReadTokenCredentialForms() {
  expectStatus('GET', '/api/caps', { authorization: 'Bearer ' + readToken }, 200);
  expectReadOnly('POST', '/api/control', { authorization: 'Bearer ' + readToken });
  expectReadOnly('POST', '/api/remotekeys/observe', { authorization: 'Bearer ' + readToken });
  expectReadOnly('POST', '/api/remotekeys/layout', { authorization: 'Bearer ' + readToken });
  expectStatus('GET', '/api/caps?k=' + readToken, {}, 200);
  expectReadOnly('POST', '/api/control?k=' + readToken, {});
  expectStatus('GET', '/api/caps', { cookie: 'tvweb_k=' + readToken }, 401);
  expectStatus('GET', '/api/caps', { authorization: 'bearer ' + readToken }, 200);
  expectStatus('GET', '/api/caps', { authorization: 'Bearer ' + readToken + 'x' }, 401);
  console.log('  ✓ readToken supports Bearer, lowercase bearer and ?k=, but not cookies or partial matches');
})();

(function testMainTokenAndLoopbackRemainFullAccess() {
  expectStatus('GET', '/api/settings', { authorization: 'Bearer ' + mainToken }, 200);
  expectStatus('GET', '/api/settings?k=' + mainToken, {}, 200);
  expectStatus('GET', '/api/settings', { cookie: 'tvweb_k=' + mainToken }, 200);
  expectStatus('GET', '/api/settings', {}, 200, '127.0.0.1');
  var mixed = request('POST', '/api/control?k=' + mainToken, {
    authorization: 'Bearer ' + readToken
  });
  assert.notStrictEqual(mixed.statusCode, 403, 'main token keeps full access when both tokens are present');
  console.log('  ✓ main-token credentials and TV loopback retain full access');
})();

(function testMissingReadTokenConfiguration() {
  routes.init({
    config: {
      token: mainToken,
      allowControl: true,
      web: { enabled: false }
    }
  });
  expectStatus('GET', '/api/caps', { authorization: 'Bearer ' + readToken }, 401);
  console.log('  ✓ readToken is rejected when it is not configured');
})();

(function testNoMainTokenRemainsOpen() {
  routes.init({ config: { web: { enabled: false } } });
  expectStatus('GET', '/api/settings', {}, 200);
  console.log('  ✓ API remains open when no main token is configured');
})();

(function testWebsocketAuthUsesMainToken() {
  routes.init({ config: fullConfig });
  assert.strictEqual(routes.authed({}, createMockReq({
    headers: { authorization: 'Bearer ' + readToken }
  })), false);
  assert.strictEqual(routes.authed({}, createMockReq({
    headers: { authorization: 'Bearer ' + mainToken }
  })), true);
  console.log('  ✓ routes.authed continues to accept only the main token for websocket auth');
})();

assert.strictEqual(answered, requests, 'every HTTP request answered');
console.log('  ✓ every HTTP request received a response (' + answered + ')');
console.log('ALL test-read-token.js assertions passed!\n');
