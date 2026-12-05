'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var http = require('http');
var sonos = require('../server/lib/sonos');
var id = 'uuid:RINCON_AABBCCDDEEFF01400';
var mode = '0';
var loudness = '0';
var settingReads = 0;
var requestedWrite = false;

['10.0.0.2', '172.16.0.3', '172.31.255.4', '192.168.1.6'].forEach(function (host) {
  assert(sonos.validHost(host));
});
['127.0.0.1', '169.254.169.254', '172.32.1.1', '192.168.01.2', '192.168.1.7:1400',
  'https://192.168.1.7', '224.0.0.1', 'example.com', null].forEach(function (host) {
  assert(!sonos.validHost(host));
});

var original = http.request;
http.request = function (options, onResponse) {
  assert.strictEqual(options.host, '192.168.1.6');
  assert.strictEqual(options.port, 1400);
  var req = new EventEmitter();
  req.abort = function () {};
  req.end = function (data) {
    var body;
    if (options.path === '/xml/device_description.xml') {
      body = '<root><device><UDN>' + id + '</UDN><modelName>Sonos Arc</modelName></device></root>';
    } else if (/#GetZoneInfo/.test(options.headers.SOAPACTION)) {
      body = '<HTAudioIn>84934658</HTAudioIn>';
    } else if (/#GetMediaInfo/.test(options.headers.SOAPACTION)) {
      body = '<CurrentURI>x-sonos-htastream:tv</CurrentURI>';
    } else if (/#GetLoudness/.test(options.headers.SOAPACTION)) {
      assert(/<Channel>Master<\/Channel>/.test(data));
      ++settingReads;
      body = '<CurrentLoudness>' + loudness + '</CurrentLoudness>';
    } else if (/#SetLoudness/.test(options.headers.SOAPACTION)) {
      assert(/<Channel>Master<\/Channel>/.test(data));
      loudness = /<DesiredLoudness>([01])<\/DesiredLoudness>/.exec(data)[1];
      body = '<SetLoudnessResponse/>';
    } else if (/#SetEQ/.test(options.headers.SOAPACTION)) {
      assert(/<EQType>DialogLevel<\/EQType>/.test(data));
      assert(/<DesiredValue>1<\/DesiredValue>/.test(data));
      requestedWrite = true;
      mode = '1';
      body = '<SetEQResponse/>';
    } else {
      assert(/#GetEQ/.test(options.headers.SOAPACTION));
      ++settingReads;
      body = '<CurrentValue>' + mode + '</CurrentValue>';
    }
    var res = new EventEmitter();
    res.statusCode = 200;
    res.setEncoding = function () {};
    process.nextTick(function () { onResponse(res); res.emit('data', body); res.emit('end'); });
  };
  return req;
};

sonos.identify('192.168.1.6', function (error, device) {
  assert.ifError(error);
  assert.strictEqual(device.id, id);
  sonos.status(device, function (err, value) {
    assert.ifError(err);
    assert.strictEqual(value.format, 'Multichannel PCM 5.1');
    assert.strictEqual(value.source, 'tv');
    assert.strictEqual(value.modes.speech, false);
    assert.strictEqual(value.modes.loudness, false);
    sonos.setMode({ host: device.host, id: 'other' }, 'speech', true, function (mismatch) {
      assert.strictEqual(mismatch, 'identity');
      assert.strictEqual(requestedWrite, false);
      sonos.setMode(device, 'speech', true, function (writeError, readback) {
        assert.ifError(writeError);
        assert(requestedWrite);
        assert.strictEqual(readback.enabled, true);
        sonos.setMode(device, 'loudness', true, function (loudnessError, result) {
          assert.ifError(loudnessError);
          assert.strictEqual(result.mode, 'loudness');
          assert.strictEqual(result.enabled, true);
          sonos.setMode(device, 'loudness', false, function (offError, off) {
            assert.ifError(offError);
            assert.strictEqual(off.mode, 'loudness');
            assert.strictEqual(off.enabled, false);
            var previousReads = settingReads;
            sonos.signal(device, function (signalError, signal) {
              assert.ifError(signalError);
              assert.strictEqual(signal.format, 'Multichannel PCM 5.1');
              assert.strictEqual(signal.formatCode, 84934658);
              assert.strictEqual(signal.source, 'tv');
              assert.strictEqual(settingReads, previousReads, 'signal capture skips soundbar setting reads');
              http.request = original;
              console.log('Sonos address, device identity, input format and setting readback passed');
            });
          });
        });
      });
    });
  });
});
