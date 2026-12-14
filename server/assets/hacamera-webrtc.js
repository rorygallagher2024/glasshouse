/*
 * assets/hacamera-webrtc.js - a camera card's video over WebRTC, for a camera
 * Home Assistant plays only that way (a Ring live view, which has no HLS
 * stream). The server relays Home Assistant's signalling under the card's
 * token (/api/hacamera/webrtc-*), so Home Assistant's token stays there; the
 * video comes straight from the camera's side.
 *
 * The video is drawn on a canvas with CameraLive's renderer, not played in a
 * <video>, which in the card's overlay window blacks out everything under it.
 * Where the browser hands over the connection's encoded frames (encoded
 * insertable streams, Chrome 86+), they are decoded with WebCodecs'
 * VideoDecoder as the HLS player decodes, software first: a G5 (webOS 11)
 * decodes the track in hardware into frames that read as all zeros, so a
 * track's frames came out black there. Elsewhere frames are read from the
 * track with MediaStreamTrackProcessor. A TV with neither (before Chrome 94)
 * keeps the stills.
 *
 * Strict ES5 syntax: runs in the TV's browser.
 */
(function (root) {
  'use strict';

  // No frame by then: give up and leave the stills (opts.firstFrameMs where
  // the card has another way to play the camera).
  var FIRST_FRAME_MS = 25000;
  // Encoded frames waiting to decode past this: the decoder is behind, and
  // the frames up to the next key frame are dropped, so the picture stays live.
  var MAX_DECODE_QUEUE = 6;
  // Encoded frames held while the decoder is set up; any past this wait for
  // the next key frame.
  var MAX_HELD = 30;
  // A frame stuck longer than this after one was drawn: the video stopped.
  var STALL_MS = 8000;

  function post(url, body, cb) {
    var x = new XMLHttpRequest();
    x.open('POST', url, true);
    x.timeout = 8000;
    x.setRequestHeader('Content-Type', 'application/json');
    x.onload = function () { var j = null; try { j = JSON.parse(x.responseText); } catch (e) {} if (cb) cb(j); };
    x.onerror = x.ontimeout = function () { if (cb) cb(null); };
    x.send(JSON.stringify(body));
    return x;
  }
  function get(url, timeoutMs, cb) {
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    x.timeout = timeoutMs;
    x.onload = function () { var j = null; try { j = JSON.parse(x.responseText); } catch (e) {} cb(j); };
    x.onerror = x.ontimeout = function () { cb(null); };
    x.send();
    return x;
  }

  // Whether the connection's encoded frames can be had and decoded here.
  function encodedReads() {
    var R = root.RTCRtpReceiver;
    return !!(R && R.prototype && typeof R.prototype.createEncodedStreams === 'function' &&
      root.CameraLive && root.CameraLive.decoderConfig && root.CameraLive.available());
  }

  /*
   * The WebCodecs codec string for a negotiated codec ({ mimeType,
   * sdpFmtpLine }), or '' for one the card does not decode.
   */
  function codecString(codec) {
    var mime = String(codec && codec.mimeType || '').toLowerCase();
    if (mime === 'video/h264') {
      var m = /profile-level-id=([0-9a-f]{6})/i.exec(String(codec.sdpFmtpLine || ''));
      return 'avc1.' + (m ? m[1].toLowerCase() : '42e01f');
    }
    if (mime === 'video/vp8') return 'vp8';
    if (mime === 'video/vp9') return 'vp09.00.10.08';
    if (mime === 'video/av1') return 'av01.0.04M.08';
    return '';
  }

  /*
   * opts: canvas, token (the card's), onSize(width, height), onFirstFrame(),
   * onFail(), firstFrameMs. stop() ends it.
   */
  function Player(opts) {
    this.opts = opts;
    this.running = true;
    this.pc = null;
    this.reader = null;
    this.xhr = null;
    this.draw = null;
    this.drawn = false;
    this.lastFrameAt = 0;
    this.timer = null;
    this.stall = null;
    this.from = 0;
    this.offered = false;
    this.ownCandidates = [];
    // Whether the video is decoded here from the connection's encoded frames.
    this.encoded = false;
    this.decoder = null;
    this.begin();
  }

  Player.prototype.log = function (what) {
    if (root.console) root.console.log('hacamera webrtc: ' + what);
  };

  Player.prototype.fail = function (why) {
    if (!this.running) return;
    this.log('gave up: ' + why);
    this.stop();
    if (this.opts.onFail) this.opts.onFail();
  };

  Player.prototype.begin = function () {
    var self = this, token = encodeURIComponent(self.opts.token);
    var firstMs = self.opts.firstFrameMs || FIRST_FRAME_MS;
    self.timer = setTimeout(function () { if (!self.drawn) self.fail('no frame within ' + firstMs + ' ms'); }, firstMs);
    self.xhr = get('/api/hacamera/webrtc-config?token=' + token + '&t=' + Date.now(), 12000, function (j) {
      if (!self.running) return;
      var config = j && j.ok && j.config || {};
      var rtcConfig = {}, given = config.configuration || {};
      for (var k in given) if (Object.prototype.hasOwnProperty.call(given, k)) rtcConfig[k] = given[k];
      self.encoded = encodedReads();
      if (self.encoded) rtcConfig.encodedInsertableStreams = true;
      var pc;
      try { pc = new root.RTCPeerConnection(rtcConfig); } catch (e) { return self.fail('RTCPeerConnection: ' + e); }
      self.pc = pc;
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.addTransceiver('video', { direction: 'recvonly' });
      if (config.dataChannel) { try { pc.createDataChannel(config.dataChannel); } catch (e) {} }
      pc.onicecandidate = function (e) {
        if (!e.candidate || !self.running) return;
        var cand = { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex };
        if (self.offered) self.sendCandidate(cand); else self.ownCandidates.push(cand);
      };
      pc.onconnectionstatechange = function () {
        self.log('connection ' + pc.connectionState);
        if (pc.connectionState === 'failed') self.fail('connection failed');
      };
      pc.ontrack = function (e) {
        if (!e.track) return;
        if (!self.encoded) {
          if (e.track.kind === 'video') self.read(e.track);
          return;
        }
        if (e.track.kind === 'video') return self.readEncoded(e.receiver);
        // The sound is not played; its frames are passed on untouched.
        try {
          var sound = e.receiver.createEncodedStreams();
          sound.readable.pipeTo(sound.writable).then(null, function () {});
        } catch (err) {}
      };
      pc.createOffer().then(function (offer) {
        return pc.setLocalDescription(offer).then(function () { return offer; });
      }).then(function (offer) {
        if (!self.running) return;
        post('/api/hacamera/webrtc-offer', { token: self.opts.token, offer: offer.sdp }, function (r) {
          if (!self.running) return;
          if (!r || !r.ok) return self.fail('offer refused');
          self.offered = true;
          var early = self.ownCandidates;
          self.ownCandidates = [];
          early.forEach(function (cand) { self.sendCandidate(cand); });
          self.poll();
        });
      }, function (e) { self.fail('offer: ' + e); });
    });
  };

  Player.prototype.sendCandidate = function (cand) {
    post('/api/hacamera/webrtc-candidate', { token: this.opts.token, candidate: cand });
  };

  // Home Assistant's answer and candidates, by long poll.
  Player.prototype.poll = function () {
    var self = this;
    self.xhr = get('/api/hacamera/webrtc-events?token=' + encodeURIComponent(self.opts.token) + '&from=' + self.from + '&t=' + Date.now(), 15000, function (j) {
      if (!self.running) return;
      if (!j || !j.ok) return self.fail('signalling ended');
      self.from = j.next;
      for (var i = 0; i < j.events.length; i++) self.handle(j.events[i]);
      if (j.ended) return self.fail('session ended');
      if (self.running) self.poll();
    });
  };

  Player.prototype.handle = function (ev) {
    var self = this, pc = self.pc;
    if (!pc || !ev) return;
    if (ev.type === 'answer') {
      self.log('answer');
      pc.setRemoteDescription({ type: 'answer', sdp: ev.answer }).then(null, function (e) { self.fail('answer: ' + e); });
    } else if (ev.type === 'candidate' && ev.candidate) {
      var cand = typeof ev.candidate === 'string' ? { candidate: ev.candidate, sdpMLineIndex: 0 } : ev.candidate;
      if (cand.sdpMid == null && cand.sdpMLineIndex == null) cand.sdpMLineIndex = 0;
      pc.addIceCandidate(cand).then(null, function (e) { self.log('candidate refused: ' + e); });
    } else if (ev.type === 'error' || ev.type === 'closed') {
      self.fail('Home Assistant: ' + (ev.message || ev.code || ev.type));
    } else if (ev.type === 'session') {
      self.log('session ' + ev.session_id);
    }
  };

  // Each frame of the track drawn on the canvas; frames that arrive while
  // one is being drawn are dropped, so the picture stays live.
  Player.prototype.read = function (track) {
    var self = this;
    var reader;
    try { reader = new root.MediaStreamTrackProcessor({ track: track }).readable.getReader(); } catch (e) { return self.fail('frames: ' + e); }
    self.reader = reader;
    self.draw = root.CameraLive.renderer(self.opts.canvas);
    var busy = false, sized = false;
    function next() {
      if (!self.running) return;
      reader.read().then(function (r) {
        if (r.done || !self.running) { if (r.value) r.value.close(); if (self.running) self.fail('track ended'); return; }
        var frame = r.value;
        self.lastFrameAt = Date.now();
        if (busy) { frame.close(); return next(); }
        if (!sized) {
          sized = true;
          self.opts.onSize(frame.displayWidth || frame.codedWidth, frame.displayHeight || frame.codedHeight);
        }
        busy = true;
        self.draw(frame, function (ok) {
          busy = false;
          if (!self.running) return;
          if (!ok) return self.fail('draw failed');
          self.drawnFrame();
        });
        next();
      }, function (e) { self.fail('read: ' + e); });
    }
    next();
  };

  // A frame drawn: the first one reported once, and from then on the video
  // watched for stalls.
  Player.prototype.drawnFrame = function () {
    var self = this;
    if (self.drawn) return;
    self.drawn = true;
    clearTimeout(self.timer);
    self.log('first frame ' + self.opts.canvas.width + 'x' + self.opts.canvas.height + (self.encoded ? ', decoded here' : ''));
    self.opts.onFirstFrame();
    self.stall = setInterval(function () {
      if (Date.now() - self.lastFrameAt > STALL_MS) self.fail('video stalled');
    }, 2000);
  };

  /*
   * The connection's encoded video frames, decoded with WebCodecs and drawn
   * on the canvas. Decoding starts at a key frame; decoded frames that come
   * while one is being drawn are dropped, and so are encoded ones while the
   * decoder is behind, up to the next key frame.
   */
  Player.prototype.readEncoded = function (receiver) {
    var self = this;
    var streams;
    try { streams = receiver.createEncodedStreams(); } catch (e) { return self.fail('encoded frames: ' + e); }
    var reader = streams.readable.getReader();
    self.reader = reader;
    self.draw = root.CameraLive.renderer(self.opts.canvas);
    var busy = false, sized = false, waitKey = true, first = null;
    // Frames from the first key frame on, held while the decoder is set up.
    var held = null, overflow = false;
    function output(frame) {
      if (!self.running) return frame.close();
      self.lastFrameAt = Date.now();
      if (busy) return frame.close();
      if (!sized) {
        sized = true;
        self.opts.onSize(frame.displayWidth || frame.codedWidth, frame.displayHeight || frame.codedHeight);
      }
      busy = true;
      self.draw(frame, function (ok) {
        busy = false;
        if (!self.running) return;
        if (!ok) return self.fail('draw failed');
        self.drawnFrame();
      });
    }
    // The negotiated codec of a frame, by its payload type.
    function codecOf(frame) {
      var codecs = [];
      try { codecs = receiver.getParameters().codecs || []; } catch (e) {}
      var pt = null;
      try { pt = frame.getMetadata().payloadType; } catch (e) {}
      for (var i = 0; i < codecs.length; i++) if (codecs[i].payloadType === pt) return codecs[i];
      return null;
    }
    function start(frame) {
      var codec = codecString(codecOf(frame));
      if (!codec) return self.fail('a codec this card does not decode');
      held = [frame];
      root.CameraLive.decoderConfig(codec, undefined, function (config) {
        var frames = held;
        held = null;
        if (!self.running) return;
        if (!config) return self.fail('the TV cannot decode ' + codec);
        try {
          self.decoder = new root.VideoDecoder({ output: output, error: function (e) { self.fail('decoder: ' + e); } });
          self.decoder.configure(config);
        } catch (e) { return self.fail('decoder: ' + e); }
        self.log('decoding ' + codec + (config.hardwareAcceleration ? ' (' + config.hardwareAcceleration + ')' : ''));
        for (var i = 0; i < frames.length; i++) decode(frames[i], true);
        if (overflow) waitKey = true;
      });
    }
    // all: one of the frames held from the first key frame, every one decoded.
    function decode(frame, all) {
      var d = self.decoder;
      if (!d || d.state !== 'configured') return;
      var key = frame.type === 'key';
      if (!key && (waitKey || (!all && d.decodeQueueSize > MAX_DECODE_QUEUE))) {
        waitKey = true;
        // Encoded frames are still arriving while waiting for the next key frame;
        // keep the stall check from ending the video on long key frame gaps.
        if (self.drawn) self.lastFrameAt = Date.now();
        return;
      }
      waitKey = false;
      // RTP's 90 kHz clock, from the first frame, as microseconds.
      if (first === null) first = frame.timestamp;
      var ts = Math.round(((frame.timestamp - first) >>> 0) * 1000 / 90);
      try {
        d.decode(new root.EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: ts, data: frame.data }));
      } catch (e) { self.fail('decode: ' + e); }
    }
    function next() {
      if (!self.running) return;
      reader.read().then(function (r) {
        if (r.done || !self.running) { if (self.running) self.fail('track ended'); return; }
        var frame = r.value;
        if (held) { if (held.length < MAX_HELD) held.push(frame); else overflow = true; }
        else if (self.decoder) decode(frame);
        else if (frame.type === 'key') start(frame);
        next();
      }, function (e) { self.fail('read: ' + e); });
    }
    next();
  };

  Player.prototype.stop = function () {
    this.running = false;
    clearTimeout(this.timer);
    clearInterval(this.stall);
    if (this.xhr) { try { this.xhr.abort(); } catch (e) {} }
    if (this.reader) { try { this.reader.cancel(); } catch (e) {} }
    if (this.pc) { try { this.pc.close(); } catch (e) {} }
    this.pc = null;
    if (this.decoder) { try { this.decoder.close(); } catch (e) {} }
    this.decoder = null;
  };

  var api = {
    available: function () {
      if (typeof root.RTCPeerConnection !== 'function' || !root.CameraLive) return false;
      return encodedReads() || (typeof root.MediaStreamTrackProcessor === 'function' && typeof root.VideoFrame === 'function');
    },
    Player: Player,
    codecString: codecString
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CameraWebRtc = api;
})(/** @type {any} */ (typeof window !== 'undefined' ? window : this));
