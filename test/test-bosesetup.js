'use strict';

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var bose = require('../server/lib/bose');
var auth = require('../server/lib/boseauth');
var login = require('../server/lib/boselogin');
var finder = require('../server/lib/bosefind');
var setup = require('../server/lib/bosesetup');

var dir = path.join(os.tmpdir(), 'bosesetup-' + process.pid);
var file = path.join(dir, 'bose.json');
fs.mkdirSync(dir);

function jwt(seconds) {
  return 'h.' + new Buffer(JSON.stringify({exp: Math.floor(Date.now() / 1000) + seconds})).toString('base64') + '.s';
}
var found = [], pending = false, loginError = null, volumeErrors = 0, changes = 0, exchanged = 0;
finder.find = function (host, done) {
  done(null, found.filter(function (s) { return !host || s.host === host; }));
};
bose.fingerprint = function (host, done) { done(null, new Array(65).join('a')); };
var volumeError = 'unavailable', control = 'network', readies = 0;
bose.volume = function (bar, done) { done(volumeErrors-- > 0 ? volumeError : null, {level: 5, muted: false}); };
bose.name = function (bar, done) { done(null, 'Living room'); };
login.begin = function () { pending = true; return 'https://myboseid.bose.com/x'; };
login.cancel = function () { pending = false; };
login.pending = function () { return pending; };
login.finish = function (text, done) {
  if (!pending) return done('expired');
  if (loginError === 'address') return done(loginError);
  pending = loginError === 'ENOTFOUND';
  done(loginError, loginError ? null : {id_token: 'secret-id', refresh_token: 'secret-refresh'});
};
auth.exchange = function (id, key, done) { exchanged++; done(null, {access_token: jwt(28800)}); };

var writable = true, sameHost = true, previous, saved, access, renewals = 0;
var advertised;
var showSettings = false, writes = 0, requests = [], failing = {};
var accessories = {controllable: {rears: true, subs: false}, enabled: {rears: true},
  rears: [{available: true, configurationStatus: 'VALID'}], subs: []};
var resources = {
  '/accessories': accessories,
  '/content/nowPlaying': {source: {sourceID: 'PRODUCT'}, container: {contentItem: {source: 'PRODUCT', sourceAccount: 'TV'}}},
  '/audio/eqSelect': {mode: 'EQ_OFF', properties: {supportedModes: ['EQ_OFF', 'EQ_RETAIL_A', 'EQ_AIQ_A']}},
  '/audio/format': {format: 'LPCM', channels: '2.0'},
  '/audio/mode': {value: 'NORMAL', properties: {supportedValues: ['NORMAL', 'DIALOG']}},
  '/audio/surround': {value: 0, properties: {min: -100, max: 100, step: 10}},
  '/audio/subwooferGain': {value: 0, properties: {min: -100, max: 100, step: 10}}
};
bose.settingRequest = function (device, method, path, body, done) {
  requests.push(path);
  if (failing[path]) return done(failing[path]);
  if (path === '/system/capabilities' && advertised) return done(null, advertised);
  if (path === '/system/capabilities') return done(null, {group: [
    {apiGroup: 'system', endpoints: [{endpoint: '/accessories'}, {endpoint: '/content/nowPlaying'}]},
    {apiGroup: 'audio', endpoints: Object.keys(resources).filter(function (name) {
      return name.indexOf('/audio/') === 0;
    }).map(function (name) { return {endpoint: name}; })}
  ]});
  assert(resources[path] && path !== '/audio/subwooferGain');
  if (method !== 'GET') {
    writes++;
    if (path === '/audio/eqSelect') {
      assert.strictEqual(method, 'PUT');
      assert.deepEqual(body, {mode: 'EQ_AIQ_A'});
      resources[path].mode = body.mode;
    } else {
      assert.strictEqual(method, 'POST');
      resources[path].value = body.value;
    }
  }
  done(null, resources[path]);
};
function setting(key, value) { return {action: 'setting', host: '192.168.1.7', key: key, value: value}; }
function rejected(r) {
  assert.strictEqual(r.reason, 'setting');
  assert.strictEqual(writes, 0);
}

function call(body, next) {
  setup.handle({url: showSettings === 'live' ? '/?settings=live' : showSettings ? '/?settings=1' : '/', method: body ? 'POST' : 'GET'}, {}, {
    writable: writable,
    hostAllowed: function () { return sameHost; },
    readJsonBody: function (req, res, cb) { cb(body); },
    send: function (res, status, text) {
      assert(!/secret|h\.ey/.test(text), 'no token leaves the TV');
      var reply = JSON.parse(text);
      reply.status = status;
      next(reply);
    }
  });
}

setup.init({file: file, retryMs: 1, control: function () { return control; }, ready: function () { readies++; }, changed: function () { changes++; }});
process.on('exit', function () {
  try { fs.unlinkSync(file); } catch (e) {}
  fs.rmdirSync(dir);
});

setup.setSelected(false);
call({action: 'connect', host: ''}, function (r) { assert.strictEqual(r.status, 409); });
setup.setSelected(true);
var steps = [
  [null, function (r) { assert(r.ok && !r.paired && !r.login); assert.strictEqual(setup.target(), null); }],
  [{action: 'connect', host: '8.8.8.8'}, function (r) { assert.strictEqual(r.reason, 'address'); }],
  [{action: 'connect', host: ''}, function (r) {
    assert.strictEqual(r.reason, 'notFound');
    found = [{host: '192.168.1.7', id: 'a', name: 'Bar', pname: 'Bose Soundbar 700'}, {host: '192.168.1.8', id: 'b'}];
  }],
  [{action: 'connect', host: ''}, function (r) {
    assert.strictEqual(r.reason, 'several');
    assert.deepEqual(r.list, [{host: '192.168.1.7', name: 'Bar', pname: 'Bose Soundbar 700'},
      {host: '192.168.1.8', name: '', pname: ''}]);
    assert(!r.login && !pending);
    found = [found[0]];
  }],
  [{action: 'finish', address: 'x'}, function (r) { assert.strictEqual(r.reason, 'expired'); }],
  [{action: 'connect', host: ''}, function (r) {
    assert(r.ok && /^https:\/\/myboseid/.test(r.login) && r.host === '192.168.1.7' && !r.paired);
    loginError = 'address';
  }],
  [{action: 'finish', address: 'x'}, function (r) { assert(r.reason === 'paste' && r.login); loginError = 'ENOTFOUND'; }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(r.reason === 'cloud' && r.login, 'the same address can be given again');
    loginError = null;
    volumeErrors = 3;
  }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(r.reason === 'speaker' && !r.login && !r.paired);
    assert(!fs.existsSync(file), 'nothing is kept for a soundbar that did not answer');
    volumeErrors = 1;
  }],
  [{action: 'connect', host: '192.168.1.7'}, function (r) { assert(r.login); }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(r.ok && r.paired && !r.login && !r.signedOut);
    assert.strictEqual(r.name, 'Living room');
    assert.strictEqual(r.model, 'Bose Soundbar 700');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).model, r.model);
    assert.strictEqual(changes, 1);
    assert.strictEqual(fs.statSync(file).mode & 511, 384, 'only the owner can read the tokens');
    assert.strictEqual(setup.target().id, 'a');
    assert.strictEqual(exchanged, 2, 'a token just issued is not renewed at once');
    assert.deepEqual(r.current, {state: 'connected', level: 5, muted: false, control: 'network'});
    showSettings = true;
  }],
  [null, function (r) {
    assert.deepEqual(r.current.rows.map(function (row) { return row.key; }), ['input', 'format', 'mode', 'eqSelect', 'surround', 'rears']);
    assert.strictEqual(r.current.rows[0].value, 'TV');
    assert.strictEqual(r.current.rows[1].value, 'LPCM 2.0');
    assert.strictEqual(r.current.rows[5].value, '1 / 1');
    assert.deepEqual(r.current.rows[3].options, ['EQ_OFF', 'EQ_AIQ_A']);
    requests = [];
    showSettings = 'live';
  }],
  [null, function (r) {
    assert.deepEqual(requests, ['/content/nowPlaying', '/audio/format']);
    assert.strictEqual(r.current.rows.length, 2);
    advertised = ['/content/nowPlaying', {path: '/audio/format', methods: ['POST']}];
    showSettings = true;
  }],
  [null, function () {
    requests = [];
    showSettings = 'live';
  }],
  [null, function (r) {
    assert.deepEqual(requests, ['/content/nowPlaying']);
    assert.deepEqual(r.current.rows, [{key: 'input', value: 'TV'}]);
    advertised = [];
    showSettings = true;
  }],
  [null, function () {
    requests = [];
    showSettings = 'live';
  }],
  [null, function (r) {
    assert.deepEqual(requests, []);
    assert.deepEqual(r.current.rows, []);
    advertised = null;
    showSettings = true;
    failing = {'/system/capabilities': 'unavailable'};
  }],
  [null, function (r) {
    assert.deepEqual(r.current.rows, []);
    assert.strictEqual(r.current.partial, true, 'no answer about what it supports');
    failing = {'/audio/mode': 'unavailable'};
  }],
  [null, function (r) {
    assert.strictEqual(r.current.rows.length, 5);
    assert.strictEqual(r.current.partial, true, 'nor about one setting');
    failing = {'/audio/mode': 'refused'};
  }],
  [null, function (r) {
    assert.strictEqual(r.current.rows.length, 5);
    assert.strictEqual(r.current.partial, undefined, 'a refusal is an answer');
    failing = {};
  }],
  [setting('eqSelect', 'EQ_RETAIL_A'), rejected],
  [setting('contentType', 'VIDEO'), rejected],
  [setting('surround', 15), rejected],
  [setting('mode', 'MOVIE'), rejected],
  [setting('subwooferGain', 10), rejected],
  [setting('../system', 0), rejected],
  [setting('surround', 20), function (r) {
    assert(r.ok);
    assert.strictEqual(writes, 1);
    assert.strictEqual(r.current.rows[4].value, 20);
    accessories.controllable.rears = false;
  }],
  [setting('surround', 30), function (r) {
    assert.strictEqual(r.reason, 'setting');
    assert.strictEqual(writes, 1);
    assert.strictEqual(r.current.rows.length, 5);
  }],
  [setting('eqSelect', 'EQ_AIQ_A'), function (r) {
    assert(r.ok);
    assert.strictEqual(r.current.rows[3].value, 'EQ_AIQ_A');
  }],
  [setting('mode', 'DIALOG'), function (r) {
    assert(r.ok);
    assert.strictEqual(r.current.rows[2].value, 'DIALOG');
    showSettings = false;
    volumeErrors = 1;
    control = 'cec';
  }],
  [null, function (r) {
    assert.deepEqual(r.current, {state: 'noAnswer', control: 'cec'}, 'paired is not the same as answering');
    assert(!r.renewing);
    volumeErrors = 1;
    volumeError = 'denied';
  }],
  [null, function (r) {
    assert.strictEqual(r.current.state, 'denied');
    // The router gives it another address; another speaker has the old one.
    var before = JSON.parse(fs.readFileSync(file, 'utf8'));
    found = [{host: '192.168.1.7', id: 'b'}, {host: '192.168.1.99', id: 'a'}];
    readies = 0;
    setup.target().notReached();
    assert.strictEqual(setup.target().host, '192.168.1.99');
    assert.strictEqual(readies, 1, 'asked there at once');
    var after = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(after.host, '192.168.1.99');
    after.host = before.host;
    before.make = 'bose'; // added as it is loaded
    assert.deepEqual(after, before, 'and nothing else is changed');
    found = [{host: '192.168.1.5', id: 'a'}];
    setup.target().notReached();
    assert.strictEqual(setup.target().host, '192.168.1.99', 'not looked for again at once');
    previous = setup.target();
    saved = fs.readFileSync(file, 'utf8');
    readies = 0;
    volumeErrors = 1;
    volumeError = 'unavailable';
  }],
  // Refresh looks for it at once, however lately it was looked for.
  [{action: 'retry'}, function (r) {
    assert(r.ok && !r.login);
    assert.strictEqual(r.host, '192.168.1.5');
    assert.strictEqual(r.current.state, 'connected');
    assert(readies >= 1, 'the volume goes back to the network');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).host, '192.168.1.5');
    assert.strictEqual(r.model, 'Bose Soundbar 700', 'a missing PNAME does not clear the model');
    // Simulate a pairing from before the model was saved.
    delete previous.model;
    found = [{host: '192.168.1.5', id: 'a', pname: 'Bose Soundbar 700'}];
  }],
  [{action: 'connect', host: '192.168.1.5'}, function (r) {
    assert(r.ok && !r.login);
    assert.strictEqual(r.model, 'Bose Soundbar 700', 'Reconnect fills in the model at the same address');
    saved = fs.readFileSync(file, 'utf8');
    found = [{host: '192.168.1.5', id: 'b'}];
  }],
  // Reconnect must follow the paired ID even if another Bose answers at the old address.
  [{action: 'connect', host: '192.168.1.5'}, function (r) {
    assert.strictEqual(r.reason, 'notFound');
    assert(!r.login && !pending && r.paired);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), saved);
    found.push({host: '192.168.1.9', id: 'a'});
  }],
  [{action: 'connect', host: '192.168.1.5'}, function (r) {
    assert(r.ok && !r.login && r.paired);
    assert.strictEqual(r.host, '192.168.1.9');
    assert.strictEqual(setup.target(), previous);
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).host, r.host);
    found = [{host: '192.168.1.6', id: 'a'}];
    volumeErrors = 1;
  }],
  // The same soundbar still takes its sign-in, so Connect asks for none.
  [{action: 'connect', host: '192.168.1.6'}, function (r) {
    assert(r.ok && r.paired && !r.login);
    assert.strictEqual(r.host, '192.168.1.6');
    assert.strictEqual(setup.target(), previous, 'and the pairing is the one it was');
    saved = fs.readFileSync(file, 'utf8');
    volumeErrors = 3;
  }],
  [{action: 'connect', host: '192.168.1.6'}, function (r) {
    assert(!r.login && r.paired, 'a timeout never starts a sign-in');
    assert.strictEqual(r.reason, 'noAnswer');
    assert.strictEqual(setup.target(), previous);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), saved);
    previous.signedOut = function () { return true; };
  }],
  [{action: 'connect', host: '192.168.1.6'}, function (r) {
    assert(r.login && r.signedOut, 'a rejected refresh needs sign-in even with a working access token');
    assert.strictEqual(r.current.state, 'connected');
    previous.signedOut = function () { return false; };
    access = previous.accessToken;
    previous.accessToken = function () { return null; };
    previous.renewing = function () { return true; };
    previous.onWake = function () { renewals++; };
    found = [{host: '192.168.1.77', id: 'a'}];
  }],
  [{action: 'connect', host: '192.168.1.77'}, function (r) {
    assert(!r.login && r.paired && r.current.state === 'noToken');
    assert.strictEqual(r.host, '192.168.1.77');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).host, r.host);
    assert.strictEqual(renewals, 1);
  }],
  [null, function () { assert.strictEqual(renewals, 1, 'polling leaves the backoff alone'); }],
  [{action: 'retry'}, function (r) {
    assert.strictEqual(renewals, 2);
    assert.strictEqual(r.current.state, 'noToken');
    previous.accessToken = access;
    previous.renewing = function () { return false; };
    found = [{host: '192.168.1.88', id: 'a'}];
    volumeErrors = 3;
  }],
  [{action: 'connect', host: '192.168.1.88'}, function (r) {
    assert.strictEqual(renewals, 2, 'a working sign-in is left alone');
    assert.strictEqual(r.reason, 'noAnswer');
    assert.strictEqual(r.host, '192.168.1.77');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).host, r.host);
    volumeErrors = 3;
    volumeError = 'denied';
  }],
  [{action: 'connect', host: ''}, function (r) {
    assert(r.login, 'one that refuses it is signed in to again');
    saved = fs.readFileSync(file, 'utf8');
    volumeError = 'unavailable';
    found = [{host: '192.168.1.8', id: 'b'}];
  }],
  [{action: 'connect'}, function (r) {
    assert(r.login);
    login.finish = function (text, done) {
      pending = false;
      done(null, {id_token: 'secret-id', refresh_token: new Array(16386).join('x')});
    };
  }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(!r.ok && r.paired);
    assert.strictEqual(setup.target(), previous);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), saved);
    assert.strictEqual(changes, 1);
    var bar = setup.target(), signedOut = bar.signedOut;
    assert(!setup.untold());
    bar.signedOut = function () { return true; };
    assert(setup.untold());
    setup.told();
    assert(!setup.untold());
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).told, true, 'also after a restart');
    bar.usable = function () { return false; };
  }],
  [null, function (r) {
    assert(r.paired && r.signedOut);
    assert.strictEqual(r.current.state, 'signedOut');
    writable = false;
  }],
  [{action: 'forget'}, function (r) { assert.strictEqual(r.status, 403); writable = true; sameHost = false; }],
  [{action: 'forget'}, function (r) { assert.strictEqual(r.status, 403); sameHost = true; }],
  [{action: 'other'}, function (r) { assert.strictEqual(r.status, 400); }],
  [{action: 'forget'}, function (r) {
    assert(r.ok && !r.paired && !fs.existsSync(file));
    assert.strictEqual(setup.target(), null);
    assert.strictEqual(changes, 2);
    console.log('test-bosesetup.js passed');
  }]
];
var ran = 0;
(function next() {
  if (ran === steps.length) return;
  var step = steps[ran++];
  call(step[0], function (reply) { step[1](reply); next(); });
})();
process.on('exit', function () { assert.strictEqual(ran, steps.length); });
