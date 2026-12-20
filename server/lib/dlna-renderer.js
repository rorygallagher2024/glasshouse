'use strict';
/*
 * lib/dlna-renderer.js - Opt-in UPnP/DLNA MediaRenderer for Glasshouse.
 *
 * Advertises the TV as a UPnP AV MediaRenderer:1 over SSDP so controllers
 * such as Music Assistant, Home Assistant, BubbleUPnP, or Plex/Jellyfin can
 * push audio directly to the TV. Playback runs in a lightweight OLED-safe
 * Now Playing app (com.tvweb.dlna, assets/dlna.html) that stays closed when
 * idle (0 MB RAM). On TVs that stay connected in Active Standby (webOS 5+),
 * receiving Play wakes the TV automatically before launching the player.
 *
 * Strict ES5: runs on Node 0.10 / 0.12.
 */
var crypto = require('crypto');
var dgram = require('dgram');
var http = require('http');
var https = require('https');
var os = require('os');
var url = require('url');
var util = require('./util');

var APP_ID = 'com.tvweb.dlna';
var SSDP_ADDR = '239.255.255.250';
var SSDP_PORT = 1900;
var SSDP_MAX_AGE = 1800;
var SSDP_ALIVE_MS = 5 * 60 * 1000;
var MAX_SOAP_BODY = 256 * 1024;
var MAX_ART_BYTES = 2 * 1024 * 1024;
var ART_TIMEOUT_MS = 6000;
var EVENT_TIMEOUT_MS = 4000;
var WAKE_DELAY_MS = 1500;
var LEGACY_TLS = parseInt(process.versions.node, 10) < 12;

var PROTOCOL_SINKS = [
  'http-get:*:audio/flac:*',
  'http-get:*:audio/x-flac:*',
  'http-get:*:audio/mpeg:*',
  'http-get:*:audio/mp3:*',
  'http-get:*:audio/mp4:*',
  'http-get:*:audio/aac:*',
  'http-get:*:audio/x-aac:*',
  'http-get:*:audio/ogg:*',
  'http-get:*:audio/wav:*',
  'http-get:*:audio/x-wav:*',
  'http-get:*:audio/L16:*',
  'http-get:*:audio/webm:*',
  'http-get:*:*:*'
].join(',');

var DEVICE_TYPE = 'urn:schemas-upnp-org:device:MediaRenderer:1';
var AVT_TYPE = 'urn:schemas-upnp-org:service:AVTransport:1';
var RCS_TYPE = 'urn:schemas-upnp-org:service:RenderingControl:1';
var CM_TYPE = 'urn:schemas-upnp-org:service:ConnectionManager:1';

var socketFn = function () { return dgram.createSocket({ type: 'udp4', reuseAddr: true }); };
var lunaFn = null;
var tvAppFn = null;
var saveConfigFn = null;
var getPortFn = function () { return 8080; };
var getDefaultNameFn = function () { return 'Glasshouse TV'; };
var getVolumeFn = function (cb) { cb(25, false); };
var setVolumeFn = function (vol, cb) { if (cb) cb(true); };
var setMuteFn = function (muted, cb) { if (cb) cb(true); };
var isStandbyFn = function () { return false; };
var wakeFn = function (cb) { if (cb) cb(true); };
var logFn = function (line) { console.log('dlna-renderer: ' + line); };

var cfg = {
  enabled: false,
  name: '',
  uuid: ''
};

var BOOT_ID = Math.floor(Date.now() / 1000);
var ssdpSocket = null;
var aliveTimer = null;
var appInstalled = false;
var seenControllers = {};
var eventSubs = { AVTransport: [], RenderingControl: [], ConnectionManager: [] };

var playback = {
  seq: 0,
  cmdSeq: 0,
  state: 'STOPPED',   // STOPPED | PLAYING | PAUSED_PLAYBACK | TRANSITIONING
  uri: '',
  metaXml: '',
  title: '',
  artist: '',
  album: '',
  artUrl: '',
  codec: '',
  duration: 0,
  position: 0,
  seekTo: null,
  seekSeq: 0,
  nextUri: '',
  nextMetaXml: '',
  nextInfo: null,
  updatedAt: 0
};

function makeUuid() {
  var b = crypto.randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  var hex = b.toString('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

function escXml(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&amp;/g, '&');
}

function formatHms(secs) {
  var s = Math.max(0, Math.floor(Number(secs) || 0));
  var h = Math.floor(s / 3600);
  var m = Math.floor((s % 3600) / 60);
  var r = s % 60;
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return h + ':' + pad(m) + ':' + pad(r);
}

function parseHms(str) {
  if (!str) return 0;
  var m = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/.exec(String(str).trim());
  if (!m) return 0;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}

function codecFromProtocol(proto, uri) {
  var p = String(proto || '').toLowerCase();
  if (p.indexOf('flac') !== -1) return 'FLAC';
  if (p.indexOf('mpeg') !== -1 || p.indexOf('mp3') !== -1) return 'MP3';
  if (p.indexOf('mp4') !== -1 || p.indexOf('aac') !== -1) return 'AAC';
  if (p.indexOf('ogg') !== -1) return 'OGG';
  if (p.indexOf('wav') !== -1 || p.indexOf('l16') !== -1) return 'PCM';
  if (p.indexOf('webm') !== -1 || p.indexOf('opus') !== -1) return 'OPUS';
  var u = String(uri || '').toLowerCase().split('?')[0];
  if (/\.flac$/.test(u)) return 'FLAC';
  if (/\.mp3$/.test(u)) return 'MP3';
  if (/\.(m4a|aac|mp4)$/.test(u)) return 'AAC';
  if (/\.ogg$/.test(u)) return 'OGG';
  if (/\.wav$/.test(u)) return 'WAV';
  return '';
}

function tagText(xml, tag) {
  var re = new RegExp('<(?:[a-zA-Z0-9_-]+:)?' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?' + tag + '>', 'i');
  var m = re.exec(xml);
  return m ? decodeXml(m[1]).trim() : '';
}

function parseDidl(rawMeta, uri) {
  var xml = String(rawMeta || '');
  if (xml.indexOf('&lt;') !== -1 && xml.indexOf('<DIDL-Lite') === -1) xml = decodeXml(xml);
  var title = tagText(xml, 'title');
  var artist = tagText(xml, 'artist') || tagText(xml, 'creator') || tagText(xml, 'albumArtist');
  var album = tagText(xml, 'album');
  var artUrl = tagText(xml, 'albumArtURI');
  var duration = 0;
  var codec = '';
  var resMatch = /<res\b([^>]*)>/i.exec(xml);
  if (resMatch) {
    var attrs = resMatch[1];
    var durM = /\bduration="([^"]+)"/i.exec(attrs);
    if (durM) duration = parseHms(durM[1]);
    var protoM = /\bprotocolInfo="([^"]+)"/i.exec(attrs);
    if (protoM) codec = codecFromProtocol(protoM[1], uri);
  }
  if (!codec) codec = codecFromProtocol('', uri);
  return { title: title, artist: artist, album: album, artUrl: artUrl, duration: duration, codec: codec };
}

function friendlyName() {
  var n = String(cfg.name || '').trim();
  return n || getDefaultNameFn();
}

function lanIpv4() {
  var ifaces;
  try { ifaces = os.networkInterfaces(); } catch (e) { return '127.0.0.1'; }
  var names = Object.keys(ifaces || {});
  for (var i = 0; i < names.length; i++) {
    var list = ifaces[names[i]] || [];
    for (var j = 0; j < list.length; j++) {
      var a = list[j];
      if (a && a.family === 'IPv4' && !a.internal && a.address) return a.address;
    }
  }
  return '127.0.0.1';
}

function isLocalIp(addr) {
  var ip = String(addr || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (/^fe80:/i.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip)) return true;
  var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  var a = +m[1], b = +m[2];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function locationUrl(req) {
  var host = req && req.headers && req.headers.host;
  if (host && !/^127\.0\.0\.1|^localhost/i.test(host)) return 'http://' + host + '/dlna/description.xml';
  return 'http://' + lanIpv4() + ':' + getPortFn() + '/dlna/description.xml';
}

function ssdpTargets() {
  return [
    { nt: 'upnp:rootdevice', usn: 'uuid:' + cfg.uuid + '::upnp:rootdevice' },
    { nt: 'uuid:' + cfg.uuid, usn: 'uuid:' + cfg.uuid },
    { nt: DEVICE_TYPE, usn: 'uuid:' + cfg.uuid + '::' + DEVICE_TYPE },
    { nt: AVT_TYPE, usn: 'uuid:' + cfg.uuid + '::' + AVT_TYPE },
    { nt: RCS_TYPE, usn: 'uuid:' + cfg.uuid + '::' + RCS_TYPE },
    { nt: CM_TYPE, usn: 'uuid:' + cfg.uuid + '::' + CM_TYPE }
  ];
}

function sendSsdpPacket(msg, addr, port) {
  if (!ssdpSocket) return;
  try {
    var buf = util.toBuffer(msg);
    ssdpSocket.send(buf, 0, buf.length, port, addr);
  } catch (e) {}
}

function sendNotify(nts) {
  var loc = locationUrl(null);
  var list = ssdpTargets();
  for (var i = 0; i < list.length; i++) {
    var lines = [
      'NOTIFY * HTTP/1.1',
      'HOST: ' + SSDP_ADDR + ':' + SSDP_PORT,
      'CACHE-CONTROL: max-age=' + SSDP_MAX_AGE,
      'LOCATION: ' + loc,
      'NT: ' + list[i].nt,
      'NTS: ' + nts,
      'SERVER: Linux/3.x UPnP/1.0 Glasshouse/1.0',
      'USN: ' + list[i].usn,
      'BOOTID.UPNP.ORG: ' + BOOT_ID,
      'CONFIGID.UPNP.ORG: 1',
      '', ''
    ];
    sendSsdpPacket(lines.join('\r\n'), SSDP_ADDR, SSDP_PORT);
  }
}

function handleMSearch(text, rinfo) {
  var stM = /^ST:\s*(.+)$/im.exec(text);
  if (!stM) return;
  var st = stM[1].trim();
  var loc = locationUrl(null);
  var targets = ssdpTargets();
  var matched = [];
  if (st.toLowerCase() === 'ssdp:all') matched = targets;
  else {
    for (var i = 0; i < targets.length; i++) {
      if (targets[i].nt === st) matched.push(targets[i]);
    }
  }
  if (!matched.length) return;
  var nowStr = new Date().toUTCString();
  for (var j = 0; j < matched.length; j++) {
    var lines = [
      'HTTP/1.1 200 OK',
      'CACHE-CONTROL: max-age=' + SSDP_MAX_AGE,
      'DATE: ' + nowStr,
      'EXT:',
      'LOCATION: ' + loc,
      'SERVER: Linux/3.x UPnP/1.0 Glasshouse/1.0',
      'ST: ' + matched[j].nt,
      'USN: ' + matched[j].usn,
      'BOOTID.UPNP.ORG: ' + BOOT_ID,
      'CONFIGID.UPNP.ORG: 1',
      '', ''
    ];
    sendSsdpPacket(lines.join('\r\n'), rinfo.address, rinfo.port);
  }
}

function startSsdp() {
  if (ssdpSocket) return;
  try {
    var sock = socketFn();
    ssdpSocket = sock;
    sock.on('error', function (err) {
      logFn('ssdp error: ' + (err && err.message ? err.message : err));
    });
    sock.on('message', function (buf, rinfo) {
      if (!cfg.enabled || !rinfo || !isLocalIp(rinfo.address)) return;
      var text = buf.toString('utf8');
      if (/^M-SEARCH\s+\*\s+HTTP\/1\.[01]/i.test(text)) handleMSearch(text, rinfo);
    });
    sock.bind(SSDP_PORT, function () {
      var ip = lanIpv4();
      try {
        if (ip && ip !== '127.0.0.1') sock.addMembership(SSDP_ADDR, ip);
        else sock.addMembership(SSDP_ADDR);
      } catch (e) {
        try { sock.addMembership(SSDP_ADDR); } catch (e2) {}
      }
      try {
        if (ip && ip !== '127.0.0.1' && sock.setMulticastInterface) sock.setMulticastInterface(ip);
      } catch (e) {}
      try { sock.setMulticastTTL(4); } catch (e) {}
      sendNotify('ssdp:alive');
      setTimeout(function () { if (cfg.enabled && ssdpSocket) sendNotify('ssdp:alive'); }, 300);
    });
    aliveTimer = setInterval(function () {
      if (cfg.enabled) sendNotify('ssdp:alive');
    }, SSDP_ALIVE_MS);
    if (aliveTimer.unref) aliveTimer.unref();
  } catch (e) {
    logFn('ssdp bind failed: ' + (e && e.message ? e.message : e));
    ssdpSocket = null;
  }
}

function stopSsdp() {
  if (aliveTimer) { clearInterval(aliveTimer); aliveTimer = null; }
  if (ssdpSocket) {
    sendNotify('ssdp:byebye');
    try { ssdpSocket.close(); } catch (e) {}
    ssdpSocket = null;
  }
}

// ------------------------------------------------------------------ UPnP XML

function descriptionXml() {
  return '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<root xmlns="urn:schemas-upnp-org:device-1-0">\n' +
    '  <specVersion><major>1</major><minor>0</minor></specVersion>\n' +
    '  <device>\n' +
    '    <deviceType>' + DEVICE_TYPE + '</deviceType>\n' +
    '    <friendlyName>' + escXml(friendlyName()) + '</friendlyName>\n' +
    '    <manufacturer>Glasshouse</manufacturer>\n' +
    '    <modelName>Glasshouse DLNA Receiver</modelName>\n' +
    '    <modelNumber>1.0</modelNumber>\n' +
    '    <UDN>uuid:' + escXml(cfg.uuid) + '</UDN>\n' +
    '    <serviceList>\n' +
    '      <service>\n' +
    '        <serviceType>' + AVT_TYPE + '</serviceType>\n' +
    '        <serviceId>urn:upnp-org:serviceId:AVTransport</serviceId>\n' +
    '        <SCPDURL>/dlna/scpd/AVTransport.xml</SCPDURL>\n' +
    '        <controlURL>/dlna/control/AVTransport</controlURL>\n' +
    '        <eventSubURL>/dlna/event/AVTransport</eventSubURL>\n' +
    '      </service>\n' +
    '      <service>\n' +
    '        <serviceType>' + RCS_TYPE + '</serviceType>\n' +
    '        <serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId>\n' +
    '        <SCPDURL>/dlna/scpd/RenderingControl.xml</SCPDURL>\n' +
    '        <controlURL>/dlna/control/RenderingControl</controlURL>\n' +
    '        <eventSubURL>/dlna/event/RenderingControl</eventSubURL>\n' +
    '      </service>\n' +
    '      <service>\n' +
    '        <serviceType>' + CM_TYPE + '</serviceType>\n' +
    '        <serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId>\n' +
    '        <SCPDURL>/dlna/scpd/ConnectionManager.xml</SCPDURL>\n' +
    '        <controlURL>/dlna/control/ConnectionManager</controlURL>\n' +
    '        <eventSubURL>/dlna/event/ConnectionManager</eventSubURL>\n' +
    '      </service>\n' +
    '    </serviceList>\n' +
    '  </device>\n' +
    '</root>';
}

function scpdAction(name, args) {
  var out = '<action><name>' + name + '</name><argumentList>';
  for (var i = 0; i < args.length; i++) {
    out += '<argument><name>' + args[i][0] + '</name><direction>' + args[i][1] + '</direction><relatedStateVariable>' + args[i][2] + '</relatedStateVariable></argument>';
  }
  return out + '</argumentList></action>';
}

function scpdVar(name, type, sendEvents, extra) {
  return '<stateVariable sendEvents="' + (sendEvents ? 'yes' : 'no') + '"><name>' + name + '</name><dataType>' + type + '</dataType>' + (extra || '') + '</stateVariable>';
}

var SCPD_AVT = '<?xml version="1.0" encoding="utf-8"?>' +
  '<scpd xmlns="urn:schemas-upnp-org:service-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><actionList>' +
  scpdAction('SetAVTransportURI', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['CurrentURI', 'in', 'AVTransportURI'], ['CurrentURIMetaData', 'in', 'AVTransportURIMetaData']]) +
  scpdAction('SetNextAVTransportURI', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['NextURI', 'in', 'NextAVTransportURI'], ['NextURIMetaData', 'in', 'NextAVTransportURIMetaData']]) +
  scpdAction('GetMediaInfo', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['NrTracks', 'out', 'NumberOfTracks'], ['MediaDuration', 'out', 'CurrentMediaDuration'], ['CurrentURI', 'out', 'AVTransportURI'], ['CurrentURIMetaData', 'out', 'AVTransportURIMetaData'], ['NextURI', 'out', 'NextAVTransportURI'], ['NextURIMetaData', 'out', 'NextAVTransportURIMetaData'], ['PlayMedium', 'out', 'PlaybackStorageMedium'], ['RecordMedium', 'out', 'PossibleRecordStorageMedia'], ['WriteStatus', 'out', 'RecordMediumWriteStatus']]) +
  scpdAction('GetTransportInfo', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['CurrentTransportState', 'out', 'TransportState'], ['CurrentTransportStatus', 'out', 'TransportStatus'], ['CurrentSpeed', 'out', 'TransportPlaySpeed']]) +
  scpdAction('GetPositionInfo', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Track', 'out', 'CurrentTrack'], ['TrackDuration', 'out', 'CurrentTrackDuration'], ['TrackMetaData', 'out', 'CurrentTrackMetaData'], ['TrackURI', 'out', 'CurrentTrackURI'], ['RelTime', 'out', 'RelativeTimePosition'], ['AbsTime', 'out', 'AbsoluteTimePosition'], ['RelCount', 'out', 'RelativeCounterPosition'], ['AbsCount', 'out', 'AbsoluteCounterPosition']]) +
  scpdAction('GetDeviceCapabilities', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['PlayMedia', 'out', 'PossiblePlaybackStorageMedia'], ['RecMedia', 'out', 'PossibleRecordStorageMedia'], ['RecQualityModes', 'out', 'PossibleRecordQualityModes']]) +
  scpdAction('GetTransportSettings', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['PlayMode', 'out', 'CurrentPlayMode'], ['RecQualityMode', 'out', 'CurrentRecordQualityMode']]) +
  scpdAction('Stop', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID']]) +
  scpdAction('Play', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Speed', 'in', 'TransportPlaySpeed']]) +
  scpdAction('Pause', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID']]) +
  scpdAction('Seek', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Unit', 'in', 'A_ARG_TYPE_SeekMode'], ['Target', 'in', 'A_ARG_TYPE_SeekTarget']]) +
  scpdAction('GetCurrentTransportActions', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Actions', 'out', 'CurrentTransportActions']]) +
  '</actionList><serviceStateTable>' +
  scpdVar('LastChange', 'string', true) +
  scpdVar('A_ARG_TYPE_InstanceID', 'ui4', false) +
  scpdVar('A_ARG_TYPE_SeekMode', 'string', false, '<allowedValueList><allowedValue>REL_TIME</allowedValue></allowedValueList>') +
  scpdVar('A_ARG_TYPE_SeekTarget', 'string', false) +
  scpdVar('AVTransportURI', 'string', false) +
  scpdVar('AVTransportURIMetaData', 'string', false) +
  scpdVar('NextAVTransportURI', 'string', false) +
  scpdVar('NextAVTransportURIMetaData', 'string', false) +
  scpdVar('TransportState', 'string', false, '<allowedValueList><allowedValue>STOPPED</allowedValue><allowedValue>PLAYING</allowedValue><allowedValue>PAUSED_PLAYBACK</allowedValue><allowedValue>TRANSITIONING</allowedValue><allowedValue>NO_MEDIA_PRESENT</allowedValue></allowedValueList>') +
  scpdVar('TransportStatus', 'string', false, '<allowedValueList><allowedValue>OK</allowedValue><allowedValue>ERROR_OCCURRED</allowedValue></allowedValueList>') +
  scpdVar('TransportPlaySpeed', 'string', false, '<allowedValueList><allowedValue>1</allowedValue></allowedValueList>') +
  scpdVar('NumberOfTracks', 'ui4', false) +
  scpdVar('CurrentTrack', 'ui4', false) +
  scpdVar('CurrentTrackDuration', 'string', false) +
  scpdVar('CurrentMediaDuration', 'string', false) +
  scpdVar('CurrentTrackMetaData', 'string', false) +
  scpdVar('CurrentTrackURI', 'string', false) +
  scpdVar('RelativeTimePosition', 'string', false) +
  scpdVar('AbsoluteTimePosition', 'string', false) +
  scpdVar('RelativeCounterPosition', 'i4', false) +
  scpdVar('AbsoluteCounterPosition', 'i4', false) +
  scpdVar('PlaybackStorageMedium', 'string', false) +
  scpdVar('PossiblePlaybackStorageMedia', 'string', false) +
  scpdVar('PossibleRecordStorageMedia', 'string', false) +
  scpdVar('RecordMediumWriteStatus', 'string', false) +
  scpdVar('PossibleRecordQualityModes', 'string', false) +
  scpdVar('CurrentPlayMode', 'string', false) +
  scpdVar('CurrentRecordQualityMode', 'string', false) +
  scpdVar('CurrentTransportActions', 'string', false) +
  '</serviceStateTable></scpd>';

var SCPD_RCS = '<?xml version="1.0" encoding="utf-8"?>' +
  '<scpd xmlns="urn:schemas-upnp-org:service-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><actionList>' +
  scpdAction('GetMute', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Channel', 'in', 'A_ARG_TYPE_Channel'], ['CurrentMute', 'out', 'Mute']]) +
  scpdAction('SetMute', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Channel', 'in', 'A_ARG_TYPE_Channel'], ['DesiredMute', 'in', 'Mute']]) +
  scpdAction('GetVolume', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Channel', 'in', 'A_ARG_TYPE_Channel'], ['CurrentVolume', 'out', 'Volume']]) +
  scpdAction('SetVolume', [['InstanceID', 'in', 'A_ARG_TYPE_InstanceID'], ['Channel', 'in', 'A_ARG_TYPE_Channel'], ['DesiredVolume', 'in', 'Volume']]) +
  '</actionList><serviceStateTable>' +
  scpdVar('LastChange', 'string', true) +
  scpdVar('A_ARG_TYPE_InstanceID', 'ui4', false) +
  scpdVar('A_ARG_TYPE_Channel', 'string', false, '<allowedValueList><allowedValue>Master</allowedValue></allowedValueList>') +
  scpdVar('Mute', 'boolean', false) +
  scpdVar('Volume', 'ui2', false, '<allowedValueRange><minimum>0</minimum><maximum>100</maximum><step>1</step></allowedValueRange>') +
  '</serviceStateTable></scpd>';

var SCPD_CM = '<?xml version="1.0" encoding="utf-8"?>' +
  '<scpd xmlns="urn:schemas-upnp-org:service-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><actionList>' +
  scpdAction('GetProtocolInfo', [['Source', 'out', 'SourceProtocolInfo'], ['Sink', 'out', 'SinkProtocolInfo']]) +
  scpdAction('GetCurrentConnectionIDs', [['ConnectionIDs', 'out', 'CurrentConnectionIDs']]) +
  scpdAction('GetCurrentConnectionInfo', [['ConnectionID', 'in', 'A_ARG_TYPE_ConnectionID'], ['RcsID', 'out', 'A_ARG_TYPE_RcsID'], ['AVTransportID', 'out', 'A_ARG_TYPE_AVTransportID'], ['ProtocolInfo', 'out', 'A_ARG_TYPE_ProtocolInfo'], ['PeerConnectionManager', 'out', 'A_ARG_TYPE_ConnectionManager'], ['PeerConnectionID', 'out', 'A_ARG_TYPE_ConnectionID'], ['Direction', 'out', 'A_ARG_TYPE_Direction'], ['Status', 'out', 'A_ARG_TYPE_ConnectionStatus']]) +
  '</actionList><serviceStateTable>' +
  scpdVar('SourceProtocolInfo', 'string', true) +
  scpdVar('SinkProtocolInfo', 'string', true) +
  scpdVar('CurrentConnectionIDs', 'string', true) +
  scpdVar('A_ARG_TYPE_ConnectionID', 'i4', false) +
  scpdVar('A_ARG_TYPE_RcsID', 'i4', false) +
  scpdVar('A_ARG_TYPE_AVTransportID', 'i4', false) +
  scpdVar('A_ARG_TYPE_ProtocolInfo', 'string', false) +
  scpdVar('A_ARG_TYPE_ConnectionManager', 'string', false) +
  scpdVar('A_ARG_TYPE_Direction', 'string', false) +
  scpdVar('A_ARG_TYPE_ConnectionStatus', 'string', false) +
  '</serviceStateTable></scpd>';

// ------------------------------------------------------------------ GENA Events

function avtLastChangeXml() {
  var inner = '<Event xmlns="urn:schemas-upnp-org:metadata-1-0/AVT/"><InstanceID val="0">' +
    '<TransportState val="' + escXml(playback.state) + '"/>' +
    '<TransportStatus val="OK"/>' +
    '<CurrentTransportActions val="Play,Pause,Stop,Seek"/>' +
    '<AVTransportURI val="' + escXml(playback.uri) + '"/>' +
    '<CurrentTrackURI val="' + escXml(playback.uri) + '"/>' +
    '<AVTransportURIMetaData val="' + escXml(playback.metaXml) + '"/>' +
    '<CurrentTrackMetaData val="' + escXml(playback.metaXml) + '"/>' +
    '<CurrentTrackDuration val="' + escXml(formatHms(playback.duration)) + '"/>' +
    '<CurrentMediaDuration val="' + escXml(formatHms(playback.duration)) + '"/>' +
    '</InstanceID></Event>';
  return '<?xml version="1.0" encoding="utf-8"?>' +
    '<e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0"><e:property><LastChange>' +
    escXml(inner) +
    '</LastChange></e:property></e:propertyset>';
}

function rcsLastChangeXml(vol, muted) {
  var inner = '<Event xmlns="urn:schemas-upnp-org:metadata-1-0/RCS/"><InstanceID val="0">' +
    '<Volume channel="Master" val="' + Math.max(0, Math.min(100, Math.round(vol))) + '"/>' +
    '<Mute channel="Master" val="' + (muted ? '1' : '0') + '"/>' +
    '</InstanceID></Event>';
  return '<?xml version="1.0" encoding="utf-8"?>' +
    '<e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0"><e:property><LastChange>' +
    escXml(inner) +
    '</LastChange></e:property></e:propertyset>';
}

function cmEventXml() {
  return '<?xml version="1.0" encoding="utf-8"?>' +
    '<e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0">' +
    '<e:property><SourceProtocolInfo></SourceProtocolInfo></e:property>' +
    '<e:property><SinkProtocolInfo>' + escXml(PROTOCOL_SINKS) + '</SinkProtocolInfo></e:property>' +
    '<e:property><CurrentConnectionIDs>0</CurrentConnectionIDs></e:property>' +
    '</e:propertyset>';
}

function sendGenaNotify(sub, xmlBody) {
  var p;
  try { p = url.parse(sub.callback); } catch (e) { return; }
  if (!p || p.protocol !== 'http:' || !p.hostname || !isLocalIp(p.hostname)) return;
  var bodyBuf = util.toBuffer(xmlBody);
  var seq = sub.seq++;
  var req = http.request({
    hostname: p.hostname,
    port: p.port || 80,
    path: p.path || '/',
    method: 'NOTIFY',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      'Content-Length': bodyBuf.length,
      'NT': 'upnp:event',
      'NTS': 'upnp:propchange',
      'SID': sub.sid,
      'SEQ': String(seq)
    }
  }, function (res) { res.resume(); });
  req.setTimeout(EVENT_TIMEOUT_MS, function () { req.abort(); });
  req.on('error', function () {});
  req.end(bodyBuf);
}

function pruneSubs(svc) {
  var now = Date.now();
  var list = eventSubs[svc] || [];
  var kept = [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].expiresAt > now) kept.push(list[i]);
  }
  eventSubs[svc] = kept;
  return kept;
}

function notifyService(svc) {
  var list = pruneSubs(svc);
  if (!list.length) return;
  if (svc === 'AVTransport') {
    var body = avtLastChangeXml();
    for (var i = 0; i < list.length; i++) sendGenaNotify(list[i], body);
  } else if (svc === 'RenderingControl') {
    getVolumeFn(function (vol, muted) {
      var body2 = rcsLastChangeXml(vol, muted);
      for (var j = 0; j < list.length; j++) sendGenaNotify(list[j], body2);
    });
  } else if (svc === 'ConnectionManager') {
    var body3 = cmEventXml();
    for (var k = 0; k < list.length; k++) sendGenaNotify(list[k], body3);
  }
}

function handleEvent(svc, req, res) {
  if (!eventSubs[svc]) { res.writeHead(404); return res.end(); }
  var list = pruneSubs(svc);
  if (req.method === 'UNSUBSCRIBE') {
    var sid = String(req.headers.sid || '');
    eventSubs[svc] = list.filter(function (s) { return s.sid !== sid; });
    res.writeHead(200);
    return res.end();
  }
  if (req.method !== 'SUBSCRIBE') {
    res.writeHead(405);
    return res.end();
  }
  var timeoutSec = 1800;
  var tm = /Second-(\d+)/i.exec(String(req.headers.timeout || ''));
  if (tm) timeoutSec = Math.max(60, Math.min(86400, parseInt(tm[1], 10)));
  var existingSid = String(req.headers.sid || '');
  if (existingSid) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].sid === existingSid) {
        list[i].expiresAt = Date.now() + timeoutSec * 1000;
        res.writeHead(200, { 'SID': existingSid, 'TIMEOUT': 'Second-' + timeoutSec });
        return res.end();
      }
    }
    res.writeHead(412);
    return res.end();
  }
  var cbM = /<(http:\/\/[^>]+)>/i.exec(String(req.headers.callback || ''));
  if (!cbM) { res.writeHead(412); return res.end(); }
  var sub = {
    sid: 'uuid:' + makeUuid(),
    callback: cbM[1],
    seq: 0,
    expiresAt: Date.now() + timeoutSec * 1000
  };
  if (list.length >= 16) list.shift();
  list.push(sub);
  res.writeHead(200, { 'SID': sub.sid, 'TIMEOUT': 'Second-' + timeoutSec });
  res.end();
  // Send initial event state right after subscription confirmation.
  setTimeout(function () {
    if (svc === 'AVTransport') sendGenaNotify(sub, avtLastChangeXml());
    else if (svc === 'ConnectionManager') sendGenaNotify(sub, cmEventXml());
    else if (svc === 'RenderingControl') {
      getVolumeFn(function (vol, muted) { sendGenaNotify(sub, rcsLastChangeXml(vol, muted)); });
    }
  }, 50);
}

// ------------------------------------------------------------------ TV App

function ensureApp(cb) {
  if (appInstalled || !tvAppFn) return cb(true);
  tvAppFn('install', function (r) {
    appInstalled = !!(r && r.ok);
    cb(appInstalled);
  });
}

function launchPlayer() {
  if (!lunaFn) return;
  var doLaunch = function () {
    ensureApp(function () {
      lunaFn('com.webos.applicationManager/launch', { id: APP_ID }, function () {});
    });
  };
  if (isStandbyFn()) {
    logFn('TV in standby, waking for playback');
    wakeFn(function () { setTimeout(doLaunch, WAKE_DELAY_MS); });
  } else {
    doLaunch();
  }
}

// ------------------------------------------------------------------ SOAP Actions

function sendSoap(res, serviceType, action, bodyXml) {
  var xml = '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    '<s:Body><u:' + action + 'Response xmlns:u="' + serviceType + '">' +
    (bodyXml || '') +
    '</u:' + action + 'Response></s:Body></s:Envelope>';
  var buf = util.toBuffer(xml);
  res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"', 'Content-Length': buf.length });
  res.end(buf);
}

function sendSoapFault(res, code, desc) {
  var xml = '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    '<s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring>' +
    '<detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>' + code + '</errorCode><errorDescription>' + escXml(desc) + '</errorDescription></UPnPError></detail>' +
    '</s:Fault></s:Body></s:Envelope>';
  var buf = util.toBuffer(xml);
  res.writeHead(500, { 'Content-Type': 'text/xml; charset="utf-8"', 'Content-Length': buf.length });
  res.end(buf);
}

function handleAvtAction(action, body, res) {
  if (action === 'SetAVTransportURI') {
    var uri = tagText(body, 'CurrentURI');
    var meta = tagText(body, 'CurrentURIMetaData');
    var info = parseDidl(meta, uri);
    playback.uri = uri;
    playback.metaXml = meta;
    playback.title = info.title;
    playback.artist = info.artist;
    playback.album = info.album;
    playback.artUrl = info.artUrl;
    playback.codec = info.codec;
    playback.duration = info.duration;
    playback.position = 0;
    playback.seekTo = null;
    playback.nextUri = '';
    playback.nextMetaXml = '';
    playback.nextInfo = null;
    playback.seq++;
    playback.cmdSeq++;
    playback.updatedAt = Date.now();
    if (uri && playback.state === 'STOPPED') playback.state = 'TRANSITIONING';
    notifyService('AVTransport');
    return sendSoap(res, AVT_TYPE, action, '');
  }
  if (action === 'SetNextAVTransportURI') {
    var nuri = tagText(body, 'NextURI');
    var nmeta = tagText(body, 'NextURIMetaData');
    playback.nextUri = nuri;
    playback.nextMetaXml = nmeta;
    playback.nextInfo = nuri ? parseDidl(nmeta, nuri) : null;
    return sendSoap(res, AVT_TYPE, action, '');
  }
  if (action === 'Play') {
    if (!playback.uri) return sendSoapFault(res, 701, 'Transition not available');
    playback.state = 'PLAYING';
    playback.cmdSeq++;
    playback.updatedAt = Date.now();
    launchPlayer();
    notifyService('AVTransport');
    return sendSoap(res, AVT_TYPE, action, '');
  }
  if (action === 'Pause') {
    if (playback.state === 'PLAYING') {
      playback.state = 'PAUSED_PLAYBACK';
      playback.cmdSeq++;
      playback.updatedAt = Date.now();
      notifyService('AVTransport');
    }
    return sendSoap(res, AVT_TYPE, action, '');
  }
  if (action === 'Stop') {
    playback.state = 'STOPPED';
    playback.position = 0;
    playback.seekTo = null;
    playback.cmdSeq++;
    playback.updatedAt = Date.now();
    notifyService('AVTransport');
    return sendSoap(res, AVT_TYPE, action, '');
  }
  if (action === 'Seek') {
    var target = tagText(body, 'Target');
    var secs = parseHms(target);
    playback.position = secs;
    playback.seekTo = secs;
    playback.seekSeq++;
    playback.cmdSeq++;
    playback.updatedAt = Date.now();
    return sendSoap(res, AVT_TYPE, action, '');
  }
  if (action === 'GetTransportInfo') {
    return sendSoap(res, AVT_TYPE, action,
      '<CurrentTransportState>' + escXml(playback.state) + '</CurrentTransportState>' +
      '<CurrentTransportStatus>OK</CurrentTransportStatus>' +
      '<CurrentSpeed>1</CurrentSpeed>');
  }
  if (action === 'GetPositionInfo') {
    var posStr = formatHms(playback.position);
    var durStr = formatHms(playback.duration);
    return sendSoap(res, AVT_TYPE, action,
      '<Track>' + (playback.uri ? '1' : '0') + '</Track>' +
      '<TrackDuration>' + durStr + '</TrackDuration>' +
      '<TrackMetaData>' + escXml(playback.metaXml) + '</TrackMetaData>' +
      '<TrackURI>' + escXml(playback.uri) + '</TrackURI>' +
      '<RelTime>' + posStr + '</RelTime>' +
      '<AbsTime>' + posStr + '</AbsTime>' +
      '<RelCount>2147483647</RelCount>' +
      '<AbsCount>2147483647</AbsCount>');
  }
  if (action === 'GetMediaInfo') {
    var mdur = formatHms(playback.duration);
    return sendSoap(res, AVT_TYPE, action,
      '<NrTracks>' + (playback.uri ? '1' : '0') + '</NrTracks>' +
      '<MediaDuration>' + mdur + '</MediaDuration>' +
      '<CurrentURI>' + escXml(playback.uri) + '</CurrentURI>' +
      '<CurrentURIMetaData>' + escXml(playback.metaXml) + '</CurrentURIMetaData>' +
      '<NextURI>' + escXml(playback.nextUri) + '</NextURI>' +
      '<NextURIMetaData>' + escXml(playback.nextMetaXml) + '</NextURIMetaData>' +
      '<PlayMedium>NETWORK</PlayMedium>' +
      '<RecordMedium>NOT_IMPLEMENTED</RecordMedium>' +
      '<WriteStatus>NOT_IMPLEMENTED</WriteStatus>');
  }
  if (action === 'GetDeviceCapabilities') {
    return sendSoap(res, AVT_TYPE, action,
      '<PlayMedia>NETWORK</PlayMedia><RecMedia>NOT_IMPLEMENTED</RecMedia><RecQualityModes>NOT_IMPLEMENTED</RecQualityModes>');
  }
  if (action === 'GetTransportSettings') {
    return sendSoap(res, AVT_TYPE, action, '<PlayMode>NORMAL</PlayMode><RecQualityMode>NOT_IMPLEMENTED</RecQualityMode>');
  }
  if (action === 'GetCurrentTransportActions') {
    return sendSoap(res, AVT_TYPE, action, '<Actions>Play,Pause,Stop,Seek</Actions>');
  }
  return sendSoapFault(res, 401, 'Invalid Action');
}

function handleRcsAction(action, body, res) {
  if (action === 'GetVolume') {
    return getVolumeFn(function (vol) {
      sendSoap(res, RCS_TYPE, action, '<CurrentVolume>' + Math.max(0, Math.min(100, Math.round(vol))) + '</CurrentVolume>');
    });
  }
  if (action === 'SetVolume') {
    var desired = parseInt(tagText(body, 'DesiredVolume'), 10);
    if (isNaN(desired)) return sendSoapFault(res, 402, 'Invalid Args');
    desired = Math.max(0, Math.min(100, desired));
    return setVolumeFn(desired, function () {
      notifyService('RenderingControl');
      sendSoap(res, RCS_TYPE, action, '');
    });
  }
  if (action === 'GetMute') {
    return getVolumeFn(function (_vol, muted) {
      sendSoap(res, RCS_TYPE, action, '<CurrentMute>' + (muted ? '1' : '0') + '</CurrentMute>');
    });
  }
  if (action === 'SetMute') {
    var dm = tagText(body, 'DesiredMute');
    var wantMute = dm === '1' || dm.toLowerCase() === 'true';
    return setMuteFn(wantMute, function () {
      notifyService('RenderingControl');
      sendSoap(res, RCS_TYPE, action, '');
    });
  }
  return sendSoapFault(res, 401, 'Invalid Action');
}

function handleCmAction(action, _body, res) {
  if (action === 'GetProtocolInfo') {
    return sendSoap(res, CM_TYPE, action, '<Source></Source><Sink>' + escXml(PROTOCOL_SINKS) + '</Sink>');
  }
  if (action === 'GetCurrentConnectionIDs') {
    return sendSoap(res, CM_TYPE, action, '<ConnectionIDs>0</ConnectionIDs>');
  }
  if (action === 'GetCurrentConnectionInfo') {
    return sendSoap(res, CM_TYPE, action,
      '<RcsID>0</RcsID><AVTransportID>0</AVTransportID><ProtocolInfo></ProtocolInfo>' +
      '<PeerConnectionManager></PeerConnectionManager><PeerConnectionID>-1</PeerConnectionID>' +
      '<Direction>Input</Direction><Status>OK</Status>');
  }
  return sendSoapFault(res, 401, 'Invalid Action');
}

function handleControl(svc, req, res) {
  var chunks = [];
  var total = 0;
  var tooBig = false;
  req.on('data', function (c) {
    total += c.length;
    if (total > MAX_SOAP_BODY) { tooBig = true; return; }
    chunks.push(c);
  });
  req.on('end', function () {
    if (tooBig) return sendSoapFault(res, 501, 'Request too large');
    var body = Buffer.concat(chunks).toString('utf8');
    var soapAction = String(req.headers.soapaction || '').replace(/^"|"$/g, '');
    var hash = soapAction.indexOf('#');
    var action = hash !== -1 ? soapAction.slice(hash + 1) : '';
    if (!action) {
      var m = /<[a-zA-Z0-9_-]+:Body[^>]*>\s*<(?:[a-zA-Z0-9_-]+:)?([A-Za-z0-9_]+)/i.exec(body);
      if (m) action = m[1];
    }
    if (svc === 'AVTransport') return handleAvtAction(action, body, res);
    if (svc === 'RenderingControl') return handleRcsAction(action, body, res);
    if (svc === 'ConnectionManager') return handleCmAction(action, body, res);
    return sendSoapFault(res, 401, 'Invalid Service');
  });
}

// ------------------------------------------------------------------ Public HTTP Router

function handleHttp(pathname, req, res) {
  if (!cfg.enabled) { res.writeHead(404); res.end(); return true; }
  var remote = (req.socket && req.socket.remoteAddress) || '';
  if (remote && !isLocalIp(remote)) { res.writeHead(403); res.end(); return true; }

  if (pathname === '/dlna/description.xml') {
    if (remote && !seenControllers[remote]) {
      seenControllers[remote] = true;
      logFn('description.xml requested by ' + remote);
    }
    var buf = util.toBuffer(descriptionXml());
    res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"', 'Content-Length': buf.length });
    res.end(buf);
    return true;
  }
  if (pathname === '/dlna/scpd/AVTransport.xml' || pathname === '/dlna/scpd/RenderingControl.xml' || pathname === '/dlna/scpd/ConnectionManager.xml') {
    var scpd = pathname.indexOf('AVTransport') !== -1 ? SCPD_AVT : (pathname.indexOf('RenderingControl') !== -1 ? SCPD_RCS : SCPD_CM);
    var sbuf = util.toBuffer(scpd);
    res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"', 'Content-Length': sbuf.length });
    res.end(sbuf);
    return true;
  }
  if (pathname.indexOf('/dlna/control/') === 0) {
    handleControl(pathname.slice('/dlna/control/'.length), req, res);
    return true;
  }
  if (pathname.indexOf('/dlna/event/') === 0) {
    handleEvent(pathname.slice('/dlna/event/'.length), req, res);
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ TV Player & Dashboard APIs

function playerState() {
  return {
    enabled: !!cfg.enabled,
    name: friendlyName(),
    seq: playback.seq,
    cmdSeq: playback.cmdSeq,
    state: playback.state,
    uri: playback.uri,
    title: playback.title,
    artist: playback.artist,
    album: playback.album,
    hasArt: !!playback.artUrl,
    codec: playback.codec,
    duration: playback.duration,
    position: playback.position,
    seekTo: playback.seekTo,
    seekSeq: playback.seekSeq
  };
}

function report(body) {
  if (!body || typeof body !== 'object') return playerState();
  var prevState = playback.state;
  if (typeof body.position === 'number' && isFinite(body.position) && body.position >= 0) {
    playback.position = Math.floor(body.position);
  }
  if (typeof body.duration === 'number' && isFinite(body.duration) && body.duration > 0) {
    playback.duration = Math.floor(body.duration);
  }
  if (body.clearSeek && body.seekSeq === playback.seekSeq) {
    playback.seekTo = null;
  }
  if (body.ended) {
    if (playback.nextUri) {
      var ni = playback.nextInfo || parseDidl(playback.nextMetaXml, playback.nextUri);
      playback.uri = playback.nextUri;
      playback.metaXml = playback.nextMetaXml;
      playback.title = ni.title;
      playback.artist = ni.artist;
      playback.album = ni.album;
      playback.artUrl = ni.artUrl;
      playback.codec = ni.codec;
      playback.duration = ni.duration;
      playback.position = 0;
      playback.seekTo = null;
      playback.nextUri = '';
      playback.nextMetaXml = '';
      playback.nextInfo = null;
      playback.state = 'PLAYING';
      playback.seq++;
      playback.cmdSeq++;
      playback.updatedAt = Date.now();
      notifyService('AVTransport');
      return playerState();
    }
    playback.state = 'STOPPED';
    playback.position = 0;
    playback.updatedAt = Date.now();
    notifyService('AVTransport');
    return playerState();
  }
  var st = String(body.state || '');
  if (st === 'PLAYING' || st === 'PAUSED_PLAYBACK' || st === 'STOPPED' || st === 'TRANSITIONING') {
    playback.state = st;
    if (st === 'STOPPED') { playback.position = 0; playback.seekTo = null; }
  }
  playback.updatedAt = Date.now();
  if (playback.state !== prevState) notifyService('AVTransport');
  return playerState();
}

function proxyArt(_req, res) {
  var art = playback.artUrl;
  if (!art) { res.writeHead(404); return res.end(); }
  var p;
  try { p = url.parse(art); } catch (e) { res.writeHead(404); return res.end(); }
  if (!p || (p.protocol !== 'http:' && p.protocol !== 'https:')) { res.writeHead(404); return res.end(); }
  var mod = p.protocol === 'https:' ? https : http;
  var opts = {
    hostname: p.hostname,
    port: p.port || (p.protocol === 'https:' ? 443 : 80),
    path: p.path || '/',
    method: 'GET',
    headers: { 'User-Agent': 'Glasshouse/1.0' }
  };
  if (p.protocol === 'https:' && LEGACY_TLS) opts.rejectUnauthorized = false;
  var done = false;
  var req = mod.request(opts, function (up) {
    if (up.statusCode !== 200) {
      up.resume();
      if (!done) { done = true; res.writeHead(404); res.end(); }
      return;
    }
    var chunks = [], got = 0;
    up.on('data', function (c) {
      got += c.length;
      if (got > MAX_ART_BYTES) { req.abort(); if (!done) { done = true; res.writeHead(413); res.end(); } return; }
      chunks.push(c);
    });
    up.on('end', function () {
      if (done) return;
      done = true;
      var buf = Buffer.concat(chunks);
      res.writeHead(200, {
        'Content-Type': String(up.headers['content-type'] || 'image/jpeg'),
        'Content-Length': buf.length,
        'Cache-Control': 'private, max-age=60'
      });
      res.end(buf);
    });
  });
  req.setTimeout(ART_TIMEOUT_MS, function () { req.abort(); if (!done) { done = true; res.writeHead(504); res.end(); } });
  req.on('error', function () { if (!done) { done = true; res.writeHead(502); res.end(); } });
  req.end();
}

function status() {
  return {
    enabled: !!cfg.enabled,
    name: friendlyName(),
    customName: cfg.name || '',
    defaultName: getDefaultNameFn(),
    ip: lanIpv4(),
    port: getPortFn(),
    state: playback.state,
    title: playback.title,
    artist: playback.artist,
    album: playback.album,
    codec: playback.codec
  };
}

function configure(body, cb) {
  var nextEnabled = body && typeof body.enabled === 'boolean' ? body.enabled : cfg.enabled;
  var nextName = body && typeof body.name === 'string' ? body.name.trim().slice(0, 60) : cfg.name;
  var changed = nextEnabled !== cfg.enabled || nextName !== cfg.name;
  cfg.enabled = nextEnabled;
  cfg.name = nextName;
  if (cfg.enabled && !cfg.uuid) cfg.uuid = makeUuid();
  if (saveConfigFn) saveConfigFn({ enabled: cfg.enabled, name: cfg.name, uuid: cfg.uuid });

  if (!cfg.enabled) {
    stopSsdp();
    playback.state = 'STOPPED';
    playback.uri = '';
    playback.title = '';
    playback.artist = '';
    playback.album = '';
    playback.artUrl = '';
    playback.cmdSeq++;
    if (cb) cb(status());
    return;
  }

  startSsdp();
  if (changed && ssdpSocket) sendNotify('ssdp:alive');
  ensureApp(function () {
    if (cb) cb(status());
  });
}

function notifyVolumeChanged() {
  if (cfg.enabled) notifyService('RenderingControl');
}

function init(opts) {
  opts = opts || {};
  if (opts.socket) socketFn = opts.socket;
  if (opts.luna) lunaFn = opts.luna;
  if (opts.tvApp) tvAppFn = opts.tvApp;
  if (opts.saveConfig) saveConfigFn = opts.saveConfig;
  if (opts.getPort) getPortFn = opts.getPort;
  if (opts.getDefaultName) getDefaultNameFn = opts.getDefaultName;
  if (opts.getVolume) getVolumeFn = opts.getVolume;
  if (opts.setVolume) setVolumeFn = opts.setVolume;
  if (opts.setMute) setMuteFn = opts.setMute;
  if (opts.isStandby) isStandbyFn = opts.isStandby;
  if (opts.wake) wakeFn = opts.wake;
  if (opts.log) logFn = opts.log;

  var saved = opts.config || {};
  cfg.enabled = !!saved.enabled;
  cfg.name = typeof saved.name === 'string' ? saved.name.trim().slice(0, 60) : '';
  cfg.uuid = typeof saved.uuid === 'string' && saved.uuid ? saved.uuid : '';
  if (cfg.enabled) {
    if (!cfg.uuid) {
      cfg.uuid = makeUuid();
      if (saveConfigFn) saveConfigFn({ enabled: cfg.enabled, name: cfg.name, uuid: cfg.uuid });
    }
    startSsdp();
  }
}

function stop() {
  stopSsdp();
}

module.exports = {
  APP_ID: APP_ID,
  init: init,
  stop: stop,
  configure: configure,
  status: status,
  handleHttp: handleHttp,
  playerState: playerState,
  report: report,
  proxyArt: proxyArt,
  notifyVolumeChanged: notifyVolumeChanged,
  parseDidl: parseDidl,
  formatHms: formatHms,
  parseHms: parseHms,
  descriptionXml: descriptionXml
};
