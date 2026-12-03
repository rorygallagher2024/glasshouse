'use strict';

var http = require('http');
var net = require('net');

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
// The original Arc uses boolean DialogLevel. Arc Ultra has a separate level.
var types = {night: 'NightMode', speech: 'DialogLevel'};
var services = {DeviceProperties: '/DeviceProperties/Control', AVTransport: '/MediaRenderer/AVTransport/Control',
  RenderingControl: '/MediaRenderer/RenderingControl/Control'};

function element(xml, name) {
  var hit = new RegExp('<(?:[\\w-]+:)?' + name + '(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?' + name + '>').exec(xml);
  return hit ? hit[1] : null;
}

function read(host, path, headers, data, done) {
  var req, timer, ended = false;
  function finish(error, result) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    done(error, result);
  }
  req = http.request({host: host, port: 1400, path: path, method: data ? 'POST' : 'GET', headers: headers}, function (res) {
    var body = '', size = 0;
    if (res.statusCode !== 200) {
      req.abort();
      return finish(new Error('Sonos HTTP status ' + res.statusCode));
    }
    res.setEncoding('utf8');
    res.on('data', function (chunk) {
      size += Buffer.byteLength(chunk);
      if (size > 131072) { req.abort(); return finish(new Error('Sonos response exceeded its limit')); }
      body += chunk;
    });
    res.on('end', function () { finish(null, body); });
  });
  req.on('error', finish);
  timer = setTimeout(function () { req.abort(); finish(new Error('Sonos request timed out')); }, 1800);
  req.end(data || '');
}

function soap(host, service, action, args, done) {
  var urn = 'urn:schemas-upnp-org:service:' + service + ':1';
  var data = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
    's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:' + action + ' xmlns:u="' + urn +
    '">' + args + '</u:' + action + '></s:Body></s:Envelope>';
  read(host, services[service], {'SOAPACTION': '"' + urn + '#' + action + '"',
    'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(data)}, data, done);
}

// Take exactly an RFC 1918 literal. No DNS, redirect, user info or custom ports.
function validHost(host) {
  if (typeof host !== 'string' || !net.isIPv4(host)) return false;
  var parts = host.split('.').map(Number);
  if (parts.join('.') !== host) return false;
  return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168);
}

function identify(host, done) {
  if (!validHost(host)) return done('address');
  read(host, '/xml/device_description.xml', {}, null, function (error, doc) {
    if (error) return done('unreachable');
    var id = element(doc, 'UDN'), model = element(doc, 'modelName');
    if (model !== 'Sonos Arc' || !/^uuid:RINCON_[A-F0-9]{12}01400$/i.test(id)) return done('unsupported');
    done(null, { host: host, id: id, model: model });
  });
}

function resolve(target, done) {
  identify(target.host, function (error, device) {
    if (error) return done(error);
    if (device.id !== target.id) return done('identity');
    done(null, device);
  });
}

function eqArguments(mode) { return '<InstanceID>0</InstanceID><EQType>' + types[mode] + '</EQType>'; }

function getEq(host, mode, done) {
  soap(host, 'RenderingControl', 'GetEQ', eqArguments(mode), function (error, body) {
    var v = body && element(body, 'CurrentValue');
    done(error || (v !== '0' && v !== '1' ? new Error('Unknown Sonos setting state') : null), v === '1');
  });
}

function getStatus(config, done) {
  resolve(config, function (error, device) {
    if (error) return done(error);
    var host = device.host;
    var result = {model: device.model, modes: {night: null, speech: null},
      format: null, formatCode: null, source: null};
    var left = 4;
    function part() { if (--left === 0) done(null, result); }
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
    Object.keys(types).forEach(function (mode) {
      getEq(host, mode, function (err, value) {
        if (!err) result.modes[mode] = value;
        part();
      });
    });
  });
}

function setMode(config, mode, enabled, done) {
  if (!Object.prototype.hasOwnProperty.call(types, mode) || typeof enabled !== 'boolean') {
    return done('invalid');
  }
  resolve(config, function (error, device) {
    if (error) return done(error);
    var host = device.host;
    soap(host, 'RenderingControl', 'SetEQ', eqArguments(mode) + '<DesiredValue>' + Number(enabled) +
      '</DesiredValue>', function (err) {
      if (err) return done('unreachable');
      getEq(host, mode, function (readError, actual) {
        if (readError || actual !== enabled) return done('readback');
        done(null, {mode: mode, enabled: actual});
      });
    });
  });
}

exports.validHost = validHost;
exports.identify = identify;
exports.status = getStatus;
exports.setMode = setMode;
