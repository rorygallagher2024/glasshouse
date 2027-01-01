'use strict';

var http = require('http');
var validHost = require('./util').isPrivateIPv4;
var keepAliveAgent = http.Agent ? new http.Agent({ keepAlive: true, maxSockets: 2 }) : undefined;

// Values obtained from the Arc's DeviceProperties.GetZoneInfo HTAudioIn field.
var formats = {
  0: 'No input connected', 2: 'Stereo PCM', 7: 'Dolby Digital 2.0', 18: 'Dolby Digital 5.1',
  21: 'No input', 22: 'No audio', 59: 'Dolby Atmos (Dolby Digital Plus)',
  61: 'Dolby Atmos (Dolby TrueHD)', 63: 'Dolby Atmos (Dolby MAT)',
  33554434: 'Stereo PCM', 33554454: 'Stereo PCM (silent)', 33554488: 'Dolby Digital 2.0',
  33554490: 'Dolby Digital Plus 2.0', 33554492: 'Dolby TrueHD 2.0', 33554494: 'Dolby Multichannel PCM 2.0',
  84934658: 'Multichannel PCM 5.1', 84934713: 'Dolby Digital 5.1',
  84934714: 'Dolby Digital Plus 5.1', 84934716: 'Dolby TrueHD 5.1',
  84934718: 'Dolby Multichannel PCM 5.1', 84934721: 'DTS Surround 5.1',
  118489090: 'Multichannel PCM 7.1', 118489146: 'Dolby Digital Plus 7.1', 118489148: 'Dolby TrueHD 7.1'
};
var models = ['Sonos Arc', 'Sonos Arc SL', 'Sonos Arc Ultra', 'Sonos Beam', 'Sonos Beam (Gen 1)',
  'Sonos Beam (Gen 2)', 'Sonos Ray'];
var types = {night: 'NightMode', speech: 'DialogLevel'};
var modes = ['night', 'speech', 'loudness'];
var services = {DeviceProperties: '/DeviceProperties/Control', AVTransport: '/MediaRenderer/AVTransport/Control',
  RenderingControl: '/MediaRenderer/RenderingControl/Control'};

function element(xml, name) {
  var hit = new RegExp('<(?:[\\w-]+:)?' + name + '(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?' + name + '>').exec(xml);
  return hit ? hit[1] : null;
}

// Node 0.12 leaves a kept connection without an error listener while it is idle, so the
// soundbar resetting one would end the server.
function ignoreError() {}
function guardSocket(socket) {
  if (socket.listeners('error').indexOf(ignoreError) === -1) socket.on('error', ignoreError);
}

function read(host, path, headers, data, done) {
  var req, timer, ended = false;
  function finish(error, result) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    done(error, result);
  }
  req = http.request({host: host, port: 1400, path: path, method: data ? 'POST' : 'GET', headers: headers, agent: keepAliveAgent}, function (res) {
    var body = '', size = 0;
    if (res.statusCode !== 200) {
      req.abort();
      return finish(new Error('Sonos HTTP status ' + res.statusCode));
    }
    res.setEncoding('utf8');
    res.on('error', finish);
    res.on('aborted', function () { finish(new Error('Sonos response interrupted')); });
    res.on('data', function (chunk) {
      size += Buffer.byteLength(chunk);
      if (size > 131072) { req.abort(); return finish(new Error('Sonos response exceeded its limit')); }
      body += chunk;
    });
    res.on('end', function () { finish(null, body); });
  });
  req.on('socket', guardSocket);
  req.on('error', finish);
  timer = setTimeout(function () { req.abort(); finish(new Error('Sonos request timed out')); }, 1800);
  req.end(data || '');
}

// One that fails has its identity checked again before the next: another device can have its address.
function soap(host, service, action, args, done) {
  var urn = 'urn:schemas-upnp-org:service:' + service + ':1';
  var data = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
    's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:' + action + ' xmlns:u="' + urn +
    '">' + args + '</u:' + action + '></s:Body></s:Envelope>';
  read(host, services[service], {'SOAPACTION': '"' + urn + '#' + action + '"',
    'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(data)}, data, function (error, body) {
    if (error) delete known[host];
    done(error, body);
  });
}

var entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\''};
function roomName(doc) {
  return (element(doc, 'roomName') || '').replace(/&(amp|lt|gt|quot|apos);/g, function (all, name) {
    return entities[name];
  }).trim().slice(0, 64);
}

function identify(host, done) {
  if (!validHost(host)) return done('address');
  read(host, '/xml/device_description.xml', {}, null, function (error, doc) {
    if (error) return done('unreachable');
    var id = element(doc, 'UDN'), model = element(doc, 'modelName');
    if (models.indexOf(model) === -1 || !/^uuid:RINCON_[A-F0-9]{12}01400$/i.test(id)) return done('unsupported');
    done(null, { host: host, id: id, model: model, room: roomName(doc) });
  });
}

// Reading the bar's state trusts a check of its identity for a minute, so a
// poll is five requests, not six. A change always checks again first.
var IDENTITY_MS = 60000;
var known = {};
/** @type {function({host: string, id: string}): void} */
var notReached = function () {};
var reached = function () {};

function resolve(target, fresh, done) {
  var hit = known[target.host];
  if (!fresh && hit && hit.device.id === target.id && Date.now() - hit.at < IDENTITY_MS) {
    return process.nextTick(function () { done(null, hit.device); });
  }
  identify(target.host, function (error, device) {
    if (error || device.id !== target.id) {
      delete known[target.host];
      done(error || 'identity');
      return notReached(target);
    }
    known[target.host] = {device: device, at: Date.now()};
    reached();
    done(null, device);
  });
}

function modeArguments(mode) {
  return '<InstanceID>0</InstanceID>' + (mode === 'loudness'
    ? '<Channel>Master</Channel>' : '<EQType>' + types[mode] + '</EQType>');
}

function getMode(host, mode, done) {
  var loudness = mode === 'loudness';
  soap(host, 'RenderingControl', loudness ? 'GetLoudness' : 'GetEQ', modeArguments(mode), function (error, body) {
    var v = body && element(body, loudness ? 'CurrentLoudness' : 'CurrentValue');
    done(error || (v !== '0' && v !== '1' ? new Error('Unknown Sonos setting state') : null), v === '1');
  });
}

// The soundbar's own volume, { level: 0 to 100, muted }, for lib/networkvolume.js.
function getVolume(config, done) {
  resolve(config, false, function (error, device) {
    if (error) return done(error);
    var args = '<InstanceID>0</InstanceID><Channel>Master</Channel>';
    var level, muted, failed = null, left = 2;
    function part(err) {
      failed = failed || err;
      if (--left === 0) done(failed, failed ? null : {level: level, muted: muted});
    }
    soap(device.host, 'RenderingControl', 'GetVolume', args, function (err, xml) {
      var v = !err && element(xml, 'CurrentVolume');
      level = Number(v);
      part(err || (/^\d{1,3}$/.test(v) && level <= 100 ? null : new Error('Unknown Sonos volume')));
    });
    soap(device.host, 'RenderingControl', 'GetMute', args, function (err, xml) {
      var v = !err && element(xml, 'CurrentMute');
      muted = v === '1';
      part(err || (v === '0' || v === '1' ? null : new Error('Unknown Sonos mute state')));
    });
  });
}

function readSignal(host, done) {
  var result = {format: null, formatCode: null, source: null};
  var left = 2;
  function part() { if (--left === 0) done(result); }
  soap(host, 'DeviceProperties', 'GetZoneInfo', '', function (err, xml) {
    var code = !err && element(xml, 'HTAudioIn');
    if (/^\d+$/.test(code)) {
      result.formatCode = Number(code);
      result.format = formats[code] || null;
    }
    part();
  });
  soap(host, 'AVTransport', 'GetMediaInfo', '<InstanceID>0</InstanceID>', function (err, xml) {
    var source = !err && element(xml, 'CurrentURI');
    if (typeof source === 'string') result.source = /^x-sonos-htastream:/.test(source) ? 'tv' : (source ? 'other' : 'idle');
    part();
  });
}

// Arc Ultra has four speech levels. Even a current value of 0 or 1 is not a switch.
function supportsMode(model, mode) {
  return mode !== 'speech' || model !== 'Sonos Arc Ultra';
}

function getStatus(config, done) {
  resolve(config, false, function (error, device) {
    if (error) return done(error);
    var host = device.host;
    var result = {model: device.model, room: device.room, modes: {night: null, speech: null, loudness: null},
      format: null, formatCode: null, source: null};
    var available = modes.filter(function (mode) { return supportsMode(device.model, mode); });
    var left = 1 + available.length;
    function part() { if (--left === 0) done(null, result); }
    readSignal(host, function (signal) {
      result.format = signal.format;
      result.formatCode = signal.formatCode;
      result.source = signal.source;
      part();
    });
    available.forEach(function (mode) {
      getMode(host, mode, function (err, value) {
        if (!err) result.modes[mode] = value;
        part();
      });
    });
  });
}

function setMode(config, mode, enabled, done) {
  if (modes.indexOf(mode) === -1 || typeof enabled !== 'boolean') {
    return done('invalid');
  }
  resolve(config, true, function (error, device) {
    if (error) return done(error);
    if (!supportsMode(device.model, mode)) return done('invalid');
    var host = device.host;
    getMode(host, mode, function (checkError, current) {
      if (checkError) return done('readback');
      if (current === enabled) return done(null, {mode: mode, enabled: current});
      var loudness = mode === 'loudness';
      var valueTag = loudness ? 'DesiredLoudness' : 'DesiredValue';
      soap(host, 'RenderingControl', loudness ? 'SetLoudness' : 'SetEQ',
        modeArguments(mode) + '<' + valueTag + '>' + Number(enabled) + '</' + valueTag + '>', function (err) {
        if (err) return done('unreachable');
        getMode(host, mode, function (readError, actual) {
          if (readError || actual !== enabled) return done('readback');
          done(null, {mode: mode, enabled: actual});
        });
      });
    });
  });
}

function setRelativeVolume(config, delta, done) {
  var adj = Math.round(Number(delta) || 0);
  if (adj > 5) adj = 5;
  if (adj < -5) adj = -5;
  if (adj === 0) {
    return process.nextTick(function () { done(null, {level: null}); });
  }
  resolve(config, false, function (error, device) {
    if (error) return done(error);
    var args = '<InstanceID>0</InstanceID><Channel>Master</Channel><Adjustment>' + adj + '</Adjustment>';
    soap(device.host, 'RenderingControl', 'SetRelativeVolume', args, function (err, xml) {
      if (err) return done(err);
      var v = element(xml, 'NewVolume');
      var level = /^\d{1,3}$/.test(v) ? Number(v) : null;
      if (level !== null && level > 100) level = null;
      done(null, {level: level});
    });
  });
}

function setVolume(config, level, done) {
  var targetLevel = Math.max(0, Math.min(100, Math.round(Number(level) || 0)));
  resolve(config, false, function (error, device) {
    if (error) return done(error);
    var args = '<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>' + targetLevel + '</DesiredVolume>';
    soap(device.host, 'RenderingControl', 'SetVolume', args, function (err) {
      done(err, err ? null : {level: targetLevel});
    });
  });
}

function setMute(config, muted, done) {
  var desired = muted ? 1 : 0;
  resolve(config, false, function (error, device) {
    if (error) return done(error);
    var args = '<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredMute>' + desired + '</DesiredMute>';
    soap(device.host, 'RenderingControl', 'SetMute', args, function (err) {
      done(err, err ? null : {muted: !!muted});
    });
  });
}

// opts.notReached(target): a paired soundbar is not at its address, opts.reached(): it is.
exports.init = function (opts) {
  notReached = opts.notReached;
  reached = opts.reached;
};
exports.validHost = validHost;
exports.identify = identify;
exports.status = getStatus;
exports.setMode = setMode;
exports.volume = getVolume;
exports.setRelativeVolume = setRelativeVolume;
exports.setVolume = setVolume;
exports.setMute = setMute;
// What it moves by for one of the TV's keys over CEC (a Beam Gen 2).
exports.cecStep = 2;
// The soundbar at a paired address, checked to be the one paired, for lib/sonosevents.js.
exports.resolve = function (target, done) { resolve(target, false, done); };
// Drops the identities checked so far, for the tests' simulated bars.
exports.forget = function () { known = {}; };
