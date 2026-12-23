'use strict';

var http = require('http');
var net = require('net');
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
    if (models.indexOf(model) === -1 || !/^uuid:RINCON_[A-F0-9]{12}01400$/i.test(id)) return done('unsupported');
    done(null, { host: host, id: id, model: model });
  });
}

// Reading the bar's state trusts a check of its identity for a minute, so a
// poll is five requests, not six. A change always checks again first.
var IDENTITY_MS = 60000;
var known = {};

function resolve(target, fresh, done) {
  var hit = known[target.host];
  if (!fresh && hit && hit.device.id === target.id && Date.now() - hit.at < IDENTITY_MS) {
    return process.nextTick(function () { done(null, hit.device); });
  }
  identify(target.host, function (error, device) {
    if (error || device.id !== target.id) {
      delete known[target.host];
      return done(error || 'identity');
    }
    known[target.host] = {device: device, at: Date.now()};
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

// The soundbar's own volume, { level: 0 to 100, muted }, for lib/sonosvolume.js.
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
    var result = {model: device.model, modes: {night: null, speech: null, loudness: null},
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

function localAddressFor(host, done) {
  var doneCalled = false;
  var sock = net.connect({host: host, port: 1400});
  var timer = setTimeout(function () {
    finish(new Error('Local address lookup timed out'));
  }, 1000);
  if (timer.unref) timer.unref();
  function finish(err, addr) {
    if (doneCalled) return;
    doneCalled = true;
    clearTimeout(timer);
    try { sock.destroy(); } catch (e) {}
    done(err, addr);
  }
  sock.on('connect', function () {
    var addr = sock.localAddress || '';
    if (addr.indexOf('::ffff:') === 0) addr = addr.slice(7);
    finish(addr ? null : new Error('No local address'), addr);
  });
  sock.on('error', function (err) { finish(err); });
}

function parseNotifyAttr(xml, attr) {
  var re = new RegExp(attr + '\\s+channel=(?:"|&quot;)Master(?:"|&quot;)\\s+val=(?:"|&quot;)(\\d+)(?:"|&quot;)');
  var m = re.exec(xml);
  return m ? Number(m[1]) : -1;
}

function subscribeEvents(config, onEvent, onError) {
  var stopped = false;
  var server = null;
  var renewTimer = null;
  var sid = null;
  var deviceHost = null;
  var callbackUrl = null;

  function sendSubscribe(isRenew) {
    if (stopped || !deviceHost) return;
    var headers = {'HOST': deviceHost + ':1400', 'TIMEOUT': 'Second-1800', 'Content-Length': 0};
    if (isRenew && sid) {
      headers.SID = sid;
    } else {
      headers.CALLBACK = '<' + callbackUrl + '>';
      headers.NT = 'upnp:event';
    }
    var ended = false;
    var req = http.request({
      host: deviceHost, port: 1400, path: '/MediaRenderer/RenderingControl/Event',
      method: 'SUBSCRIBE', headers: headers, agent: keepAliveAgent
    }, function (res) {
      res.resume();
      if (ended || stopped) return;
      ended = true;
      clearTimeout(timer);
      if (res.statusCode !== 200) {
        sid = null;
        if (onError) onError(new Error('Sonos GENA subscribe status ' + res.statusCode));
        return;
      }
      if (res.headers && res.headers.sid) sid = String(res.headers.sid);
    });
    var timer = setTimeout(function () {
      if (ended) return;
      ended = true;
      req.abort();
      if (!stopped && onError) onError(new Error('Sonos GENA subscribe timed out'));
    }, 1800);
    if (timer.unref) timer.unref();
    req.on('error', function (err) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (!stopped && onError) onError(err);
    });
    req.end();
  }

  resolve(config, false, function (error, device) {
    if (stopped) return;
    if (error) { if (onError) onError(error); return; }
    deviceHost = device.host;
    localAddressFor(deviceHost, function (addrErr, localIp) {
      if (stopped) return;
      if (addrErr) { if (onError) onError(addrErr); return; }
      server = http.createServer(function (req, res) {
        var body = '';
        var size = 0;
        req.setEncoding('utf8');
        req.on('data', function (chunk) {
          size += Buffer.byteLength(chunk);
          if (size <= 65536) body += chunk;
        });
        req.on('end', function () {
          res.writeHead(200, {'Content-Length': 0, 'Connection': 'close'});
          res.end();
          if (stopped || !onEvent) return;
          var vol = parseNotifyAttr(body, 'Volume');
          var muteVal = parseNotifyAttr(body, 'Mute');
          if ((vol >= 0 && vol <= 100) || muteVal === 0 || muteVal === 1) {
            onEvent({
              level: (vol >= 0 && vol <= 100) ? vol : -1,
              muted: muteVal === 1 ? true : (muteVal === 0 ? false : null)
            });
          }
        });
      });
      server.on('error', function (err) { if (!stopped && onError) onError(err); });
      server.listen(0, localIp, function () {
        if (stopped) { try { server.close(); } catch (e) {} return; }
        var addr = server.address();
        callbackUrl = 'http://' + localIp + ':' + addr.port + '/notify';
        sendSubscribe(false);
        renewTimer = setInterval(function () { sendSubscribe(true); }, 900000);
        if (renewTimer.unref) renewTimer.unref();
      });
    });
  });

  return {
    stop: function () {
      if (stopped) return;
      stopped = true;
      if (renewTimer) { clearInterval(renewTimer); renewTimer = null; }
      if (sid && deviceHost) {
        try {
          var ureq = http.request({
            host: deviceHost, port: 1400, path: '/MediaRenderer/RenderingControl/Event',
            method: 'UNSUBSCRIBE', headers: {'HOST': deviceHost + ':1400', 'SID': sid}
          }, function (res) { res.resume(); });
          ureq.on('error', function () {});
          ureq.end();
        } catch (e) {}
      }
      if (server) { try { server.close(); } catch (e) {} server = null; }
    }
  };
}

exports.validHost = validHost;
exports.identify = identify;
exports.status = getStatus;
exports.setMode = setMode;
exports.volume = getVolume;
exports.setRelativeVolume = setRelativeVolume;
exports.setVolume = setVolume;
exports.setMute = setMute;
exports.subscribeEvents = subscribeEvents;
// Drops the identities checked so far, for the tests' simulated bars.
exports.forget = function () { known = {}; };
