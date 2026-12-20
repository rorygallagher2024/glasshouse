'use strict';
/*
 * Tests for server/lib/dlna-renderer.js: DIDL-Lite parsing, UPnP description
 * and SCPD XML, AVTransport / RenderingControl / ConnectionManager SOAP
 * actions, NextURI auto-advance, standby wake, and disabled gating.
 * Strict ES5.
 */
var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var util = require('../server/lib/util');
var dlna = require('../server/lib/dlna-renderer');

function fakeReq(method, headers, body) {
  var req = new EventEmitter();
  req.method = method || 'GET';
  req.headers = headers || {};
  req.socket = { remoteAddress: '192.168.1.50' };
  if (body !== undefined) {
    setImmediate(function () {
      if (body) req.emit('data', util.toBuffer(body));
      req.emit('end');
    });
  }
  return req;
}

function fakeRes(onDone) {
  var res = {
    status: 0,
    headers: {},
    body: '',
    writeHead: function (code, h) { this.status = code; this.headers = h || {}; },
    end: function (chunk) {
      if (chunk) this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      if (onDone) onDone(this);
    }
  };
  return res;
}

function fakeSocket() {
  var s = new EventEmitter();
  s.sent = [];
  s.bind = function (_port, cb) { if (cb) setImmediate(cb); };
  s.addMembership = function () {};
  s.setMulticastTTL = function () {};
  s.send = function (buf, _off, _len, port, addr) {
    s.sent.push({ text: buf.toString('utf8'), port: port, addr: addr });
  };
  s.close = function () {};
  return s;
}

// 1. Helpers: formatHms / parseHms / parseDidl
assert.strictEqual(dlna.formatHms(0), '0:00:00');
assert.strictEqual(dlna.formatHms(3661), '1:01:01');
assert.strictEqual(dlna.parseHms('0:04:12.500'), 252);
assert.strictEqual(dlna.parseHms('1:02:03'), 3723);

var sampleDidl = '&lt;DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"&gt;' +
  '&lt;item id="1" parentID="0" restricted="1"&gt;' +
  '&lt;dc:title&gt;Needin&amp;apos; You&lt;/dc:title&gt;' +
  '&lt;upnp:artist&gt;David Morales &amp;amp; Juliet Roberts&lt;/upnp:artist&gt;' +
  '&lt;upnp:album&gt;Classic House&lt;/upnp:album&gt;' +
  '&lt;upnp:albumArtURI&gt;http://192.168.1.20:8095/cover.jpg&lt;/upnp:albumArtURI&gt;' +
  '&lt;res protocolInfo="http-get:*:audio/flac:*" duration="0:05:10"&gt;http://192.168.1.20:8095/stream.flac&lt;/res&gt;' +
  '&lt;/item&gt;&lt;/DIDL-Lite&gt;';

var parsed = dlna.parseDidl(sampleDidl, 'http://192.168.1.20:8095/stream.flac');
assert.strictEqual(parsed.title, "Needin' You");
assert.strictEqual(parsed.artist, 'David Morales & Juliet Roberts');
assert.strictEqual(parsed.album, 'Classic House');
assert.strictEqual(parsed.artUrl, 'http://192.168.1.20:8095/cover.jpg');
assert.strictEqual(parsed.duration, 310);
assert.strictEqual(parsed.codec, 'FLAC');
console.log('  ✓ parseDidl, formatHms, and parseHms decode metadata and durations');

// 2. Disabled renderer rejects /dlna/* with 404
var launched = [];
var woken = 0;
var curVol = 30;
var curMute = false;
var savedCfg = null;
var standby = false;

dlna.init({
  config: { enabled: false },
  socket: fakeSocket,
  luna: function (uri, params, cb) { launched.push({ uri: uri, params: params }); if (cb) cb({ returnValue: true }); },
  tvApp: function (_action, cb) { if (cb) cb({ ok: true }); },
  saveConfig: function (c) { savedCfg = c; },
  getPort: function () { return 8080; },
  getDefaultName: function () { return 'Glasshouse (LG C2)'; },
  getVolume: function (cb) { cb(curVol, curMute); },
  setVolume: function (v, cb) { curVol = v; if (cb) cb(true); },
  setMute: function (m, cb) { curMute = m; if (cb) cb(true); },
  isStandby: function () { return standby; },
  wake: function (cb) { woken++; if (cb) cb(true); },
  log: function () {}
});

var rDisabled = fakeRes();
assert.strictEqual(dlna.handleHttp('/dlna/description.xml', fakeReq('GET'), rDisabled), true);
assert.strictEqual(rDisabled.status, 404);

// 3. Enable renderer, verify description.xml and SCPD XMLs
dlna.configure({ enabled: true, name: 'Living Room TV' }, function (st) {
  assert.strictEqual(st.enabled, true);
  assert.strictEqual(st.name, 'Living Room TV');
  assert.ok(savedCfg && savedCfg.uuid);

  var rDesc = fakeRes();
  dlna.handleHttp('/dlna/description.xml', fakeReq('GET'), rDesc);
  assert.strictEqual(rDesc.status, 200);
  assert.ok(rDesc.body.indexOf('<friendlyName>Living Room TV</friendlyName>') !== -1);
  assert.ok(rDesc.body.indexOf('urn:schemas-upnp-org:device:MediaRenderer:1') !== -1);

  var rScpd = fakeRes();
  dlna.handleHttp('/dlna/scpd/AVTransport.xml', fakeReq('GET'), rScpd);
  assert.strictEqual(rScpd.status, 200);
  assert.ok(rScpd.body.indexOf('<name>SetAVTransportURI</name>') !== -1);

  // 4. SOAP SetAVTransportURI + SetNextAVTransportURI + Play (with standby wake)
  standby = true;
  var setUriSoap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
    '<u:SetAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">' +
    '<InstanceID>0</InstanceID>' +
    '<CurrentURI>http://192.168.1.20:8095/track1.flac</CurrentURI>' +
    '<CurrentURIMetaData>' + sampleDidl + '</CurrentURIMetaData>' +
    '</u:SetAVTransportURI></s:Body></s:Envelope>';

  dlna.handleHttp('/dlna/control/AVTransport', fakeReq('POST', { soapaction: '"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI"' }, setUriSoap), fakeRes(function (res1) {
    assert.strictEqual(res1.status, 200);
    var ps = dlna.playerState();
    assert.strictEqual(ps.title, "Needin' You");
    assert.strictEqual(ps.codec, 'FLAC');

    var nextSoap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
      '<u:SetNextAVTransportURI xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">' +
      '<InstanceID>0</InstanceID>' +
      '<NextURI>http://192.168.1.20:8095/track2.mp3</NextURI>' +
      '<NextURIMetaData>&lt;DIDL-Lite&gt;&lt;item&gt;&lt;dc:title&gt;Next Song&lt;/dc:title&gt;&lt;/item&gt;&lt;/DIDL-Lite&gt;</NextURIMetaData>' +
      '</u:SetNextAVTransportURI></s:Body></s:Envelope>';

    dlna.handleHttp('/dlna/control/AVTransport', fakeReq('POST', { soapaction: '"urn:schemas-upnp-org:service:AVTransport:1#SetNextAVTransportURI"' }, nextSoap), fakeRes(function (resNext) {
      assert.strictEqual(resNext.status, 200);

      var playSoap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:Play xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID><Speed>1</Speed></u:Play></s:Body></s:Envelope>';
      dlna.handleHttp('/dlna/control/AVTransport', fakeReq('POST', { soapaction: '"urn:schemas-upnp-org:service:AVTransport:1#Play"' }, playSoap), fakeRes(function (resPlay) {
        assert.strictEqual(resPlay.status, 200);
        assert.strictEqual(dlna.playerState().state, 'PLAYING');
        assert.strictEqual(woken, 1);

        // 5. RenderingControl SetVolume / GetVolume
        var volSoap = '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:SetVolume xmlns:u="urn:schemas-upnp-org:service:RenderingControl:1"><InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>42</DesiredVolume></u:SetVolume></s:Body></s:Envelope>';
        dlna.handleHttp('/dlna/control/RenderingControl', fakeReq('POST', { soapaction: '"urn:schemas-upnp-org:service:RenderingControl:1#SetVolume"' }, volSoap), fakeRes(function (resVol) {
          assert.strictEqual(resVol.status, 200);
          assert.strictEqual(curVol, 42);

          // 6. Track ended auto-advances to NextURI
          var afterEnd = dlna.report({ ended: true });
          assert.strictEqual(afterEnd.state, 'PLAYING');
          assert.strictEqual(afterEnd.uri, 'http://192.168.1.20:8095/track2.mp3');
          assert.strictEqual(afterEnd.title, 'Next Song');

          // 7. Second ended with no NextURI transitions to STOPPED
          var afterEnd2 = dlna.report({ ended: true });
          assert.strictEqual(afterEnd2.state, 'STOPPED');

          dlna.stop();
          console.log('  ✓ UPnP XML, SOAP AVTransport/RenderingControl, standby wake, and NextURI advance work');
          console.log('test-dlna-renderer.js: all passed');
        }));
      }));
    }));
  }));
});
