/*
 * assets/hacamera-live.js - a Home Assistant camera's HLS video, decoded with
 * WebCodecs and drawn on a canvas, for the camera card (assets/hacamera.html)
 *
 * The TV's own <video> puts its picture on the video plane, and webOS then
 * covers everything under the card's overlay window with black for as long
 * as it plays (C3, webOS 11.2): a doorbell over Live TV would hide the TV.
 * A canvas is drawn like the rest of the page, so the card stays a card. The
 * TV's WebCodecs decodes H.264 but not H.265 (C3, Chrome 132), so a camera
 * Home Assistant streams in H.265, or a TV without WebCodecs, keeps the
 * card's stills: decoderConfig() says which.
 *
 * Home Assistant's HLS is fragmented MP4 in parts of about a second
 * (low-latency HLS): the playlist is read again as each part is due, and each
 * new part is fetched, cut into its samples and decoded, starting at a part
 * that begins with a keyframe. Frames are drawn at the pace they were filmed,
 * half a second behind, so a part that comes a little late does not stall.
 *
 * Strict ES5: the TV's own browser runs it. Loaded by the card's page, and by
 * test/test-hacamera-live.js in node for the parsing.
 */
/** @param {any} root */
(function (root) {
  'use strict';

  var START_DELAY_MS = 500;
  var RELOAD_MS = 300;
  var MAX_FAILS = 4;
  // Frames older than this behind the clock put it forward to them, after a
  // part that was late or a resync.
  var BEHIND_MS = 1500;
  /*
   * A TV that cannot decode the stream as fast as it is filmed gives up on
   * the video and leaves the stills: more than this many chunks waiting in
   * the decoder (about 2 s at 30 frames a second), or the clock put forward
   * this many times. Software decoding of 1080p H.264 took about 1.2 cores
   * of a C3; a slower TV may not keep up.
   */
  var MAX_QUEUE = 60;
  var MAX_LATE = 4;
  // A late part this long after the last one counts as the first again.
  var LATE_WINDOW_MS = 30000;

  function type4(bytes, at) {
    return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  }
  function u32(bytes, at) {
    return ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
  }
  function u16(bytes, at) { return (bytes[at] << 8) + bytes[at + 1]; }
  function s32(bytes, at) { var v = u32(bytes, at); return v > 0x7fffffff ? v - 0x100000000 : v; }
  function u64(bytes, at) { return u32(bytes, at) * 0x100000000 + u32(bytes, at + 4); }
  function hex2(n) { return (n < 16 ? '0' : '') + n.toString(16); }

  // The boxes in bytes[start, end): [{ type, at (the box), start (its payload), end }].
  function boxes(bytes, start, end) {
    var out = [], at = start;
    while (at + 8 <= end) {
      var size = u32(bytes, at), type = type4(bytes, at + 4), head = 8;
      if (size === 1) { size = u64(bytes, at + 8); head = 16; } else if (size === 0) size = end - at;
      if (size < head || at + size > end) break;
      out.push({ type: type, at: at, start: at + head, end: at + size });
      at += size;
    }
    return out;
  }
  function child(bytes, box, type) {
    var list = boxes(bytes, box.start, box.end);
    for (var i = 0; i < list.length; i++) if (list[i].type === type) return list[i];
    return null;
  }
  function path(bytes, box, types) {
    for (var i = 0; box && i < types.length; i++) box = child(bytes, box, types[i]);
    return box;
  }

  /*
   * The video track of an init segment (init.mp4): { trackId, timescale,
   * entry ('avc1', 'hvc1'...), codec (where it can be told from the config),
   * description (the avcC or hvcC payload WebCodecs wants), lengthSize,
   * width, height }, or null.
   */
  function readInit(bytes) {
    var top = { start: 0, end: bytes.length };
    var moov = child(bytes, top, 'moov');
    if (!moov) return null;
    var traks = boxes(bytes, moov.start, moov.end);
    for (var i = 0; i < traks.length; i++) {
      if (traks[i].type !== 'trak') continue;
      var trak = traks[i];
      var hdlr = path(bytes, trak, ['mdia', 'hdlr']);
      if (!hdlr || type4(bytes, hdlr.start + 8) !== 'vide') continue;
      var tkhd = child(bytes, trak, 'tkhd'), mdhd = path(bytes, trak, ['mdia', 'mdhd']);
      var stsd = path(bytes, trak, ['mdia', 'minf', 'stbl', 'stsd']);
      if (!tkhd || !mdhd || !stsd) return null;
      var entries = boxes(bytes, stsd.start + 8, stsd.end);
      if (!entries.length) return null;
      var entry = entries[0];
      // A visual sample entry's fixed fields take 78 bytes before its boxes.
      var configs = boxes(bytes, entry.start + 78, entry.end), config = null;
      for (var j = 0; j < configs.length; j++) if (configs[j].type === 'avcC' || configs[j].type === 'hvcC') config = configs[j];
      if (!config) return null;
      var description = bytes.subarray ? bytes.subarray(config.start, config.end) : bytes.slice(config.start, config.end);
      var avc = config.type === 'avcC';
      return {
        trackId: u32(bytes, tkhd.start + (bytes[tkhd.start] === 1 ? 20 : 12)),
        timescale: u32(bytes, mdhd.start + (bytes[mdhd.start] === 1 ? 20 : 12)),
        entry: entry.type,
        codec: avc ? entry.type + '.' + hex2(description[1]) + hex2(description[2]) + hex2(description[3]) : '',
        description: description,
        lengthSize: avc ? (description[4] & 3) + 1 : (description[21] & 3) + 1,
        avc: avc,
        width: u16(bytes, entry.start + 24),
        height: u16(bytes, entry.start + 26)
      };
    }
    return null;
  }

  // Whether a sample, its NAL units length-prefixed, holds a keyframe.
  function isKey(data, init) {
    var at = 0;
    while (at + init.lengthSize < data.length) {
      var len = 0;
      for (var i = 0; i < init.lengthSize; i++) len = len * 256 + data[at + i];
      var head = data[at + init.lengthSize];
      if (init.avc && (head & 0x1f) === 5) return true;
      if (!init.avc) { var t = (head >> 1) & 0x3f; if (t >= 16 && t <= 21) return true; }
      at += init.lengthSize + len;
    }
    return false;
  }

  /*
   * The video samples of a media fragment (a part or a segment: moof and
   * mdat pairs), as { key, timestamp, duration } in microseconds and data,
   * for init's track.
   */
  function readFragment(bytes, init) {
    var out = [], top = boxes(bytes, 0, bytes.length);
    for (var b = 0; b < top.length; b++) {
      if (top[b].type !== 'moof') continue;
      var moof = top[b], trafs = boxes(bytes, moof.start, moof.end);
      for (var t = 0; t < trafs.length; t++) {
        if (trafs[t].type !== 'traf') continue;
        var traf = trafs[t], tfhd = child(bytes, traf, 'tfhd');
        if (!tfhd || u32(bytes, tfhd.start + 4) !== init.trackId) continue;
        var hf = u32(bytes, tfhd.start) & 0xffffff, p = tfhd.start + 8;
        var base = moof.at, defDuration = 0, defSize = 0;
        if (hf & 0x1) { base = u64(bytes, p); p += 8; }
        if (hf & 0x2) p += 4;
        if (hf & 0x8) { defDuration = u32(bytes, p); p += 4; }
        if (hf & 0x10) { defSize = u32(bytes, p); p += 4; }
        var tfdt = child(bytes, traf, 'tfdt'), dts = 0;
        if (tfdt) dts = bytes[tfdt.start] === 1 ? u64(bytes, tfdt.start + 4) : u32(bytes, tfdt.start + 4);
        var runs = boxes(bytes, traf.start, traf.end);
        for (var r = 0; r < runs.length; r++) {
          if (runs[r].type !== 'trun') continue;
          var trun = runs[r], version = bytes[trun.start], rf = u32(bytes, trun.start) & 0xffffff;
          var count = u32(bytes, trun.start + 4), q = trun.start + 8, offset = base;
          if (rf & 0x1) { offset = base + s32(bytes, q); q += 4; } else {
            var mdat = null;
            for (var m = b + 1; m < top.length && !mdat; m++) if (top[m].type === 'mdat') mdat = top[m];
            if (!mdat) continue;
            offset = mdat.start;
          }
          if (rf & 0x4) q += 4;
          for (var s = 0; s < count; s++) {
            var duration = defDuration, size = defSize, cto = 0;
            if (rf & 0x100) { duration = u32(bytes, q); q += 4; }
            if (rf & 0x200) { size = u32(bytes, q); q += 4; }
            if (rf & 0x400) q += 4;
            if (rf & 0x800) { cto = version === 1 ? s32(bytes, q) : u32(bytes, q); q += 4; }
            if (offset + size > bytes.length) return out;
            var data = bytes.subarray ? bytes.subarray(offset, offset + size) : bytes.slice(offset, offset + size);
            out.push({
              key: isKey(data, init),
              timestamp: Math.round((dts + cto) * 1e6 / init.timescale),
              duration: Math.round(duration * 1e6 / init.timescale),
              data: data
            });
            offset += size;
            dts += duration;
          }
        }
      }
    }
    return out;
  }

  // A master playlist's first variant: { uri, codecs }.
  function readMaster(text) {
    var lines = String(text || '').split(/\r?\n/), codecs = '';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf('#EXT-X-STREAM-INF') === 0) {
        var m = /CODECS="([^"]*)"/.exec(line);
        codecs = m ? m[1] : '';
      } else if (line && line.charAt(0) !== '#') {
        return { uri: line, codecs: codecs };
      }
    }
    return null;
  }

  /*
   * A media playlist as the fragments to fetch, in order: Home Assistant's
   * parts (segment/<msn>.<part>.m4s) where it lists them, its whole segments
   * (segment/<msn>.m4s) before that. { msn, part (-1 for a whole segment),
   * uri, independent (begins with a keyframe) }.
   */
  function readPlaylist(text) {
    var lines = String(text || '').split(/\r?\n/), out = [], parted = {};
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim(), m;
      if (line.indexOf('#EXT-X-PART:') === 0) {
        var uri = (/URI="([^"]+)"/.exec(line) || [])[1] || '';
        m = /segment\/(\d+)\.(\d+)\.m4s$/.exec(uri);
        if (!m) continue;
        parted[m[1]] = true;
        out.push({ msn: +m[1], part: +m[2], uri: uri.replace(/^\.\//, ''), independent: /INDEPENDENT=YES/.test(line) });
      } else if (line && line.charAt(0) !== '#') {
        m = /segment\/(\d+)\.m4s$/.exec(line);
        if (m && !parted[m[1]]) out.push({ msn: +m[1], part: -1, uri: line.replace(/^\.\//, ''), independent: true });
      }
    }
    return out;
  }

  // The fragment after `last` in a playlist, or null; a whole segment only
  // for a segment not already begun.
  function nextFragment(list, last) {
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (!last) return f;
      if (f.part === -1 ? f.msn > last.msn : (f.msn > last.msn || (f.msn === last.msn && f.part > last.part))) return f;
    }
    return null;
  }

  // Where to start: the newest fragment that begins with a keyframe.
  function startFragment(list) {
    for (var i = list.length - 1; i >= 0; i--) if (list[i].independent) return list[i];
    return null;
  }

  /*
   * The decoder settings to use, or null where the TV cannot decode the codec
   * this way: cb(config). Software decoding where the TV has it: the C3's
   * hardware decoder decodes the stream, but the frames it hands back, NV12
   * by their own account, hold their picture at other places than the plane
   * layout they report (a raw copy shows the top of the picture at the end
   * of the luma plane and its bottom at the start), so drawImage and copyTo
   * both make green and magenta streaks of them. Annex B input in place of
   * avcC changes nothing. The TV's software H.264 decoder gives frames as
   * they should be.
   */
  function decoderConfig(codec, description, cb) {
    var VD = root.VideoDecoder;
    if (typeof VD !== 'function' || !codec) return cb(null);
    function ask(config, then) {
      try {
        VD.isConfigSupported(config).then(function (r) { then(!!(r && r.supported)); }, function () { then(false); });
      } catch (e) { then(false); }
    }
    var base = { codec: codec, description: description, optimizeForLatency: true };
    var soft = { codec: codec, description: description, optimizeForLatency: true, hardwareAcceleration: 'prefer-software' };
    ask(soft, function (ok) {
      if (ok) return cb(soft);
      ask(base, function (ok2) { cb(ok2 ? base : null); });
    });
  }

  function get(url, binary, cb) {
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    // Home Assistant holds the first playlist until the stream's first segment exists.
    x.timeout = 20000;
    if (binary) x.responseType = 'arraybuffer';
    x.onload = function () {
      if (x.status !== 200) return cb(null);
      cb(binary ? new Uint8Array(x.response) : x.responseText);
    };
    x.onerror = x.ontimeout = function () { cb(null); };
    x.send();
    return x;
  }

  /*
   * Draws decoded frames on the canvas with WebGL. drawImage of a frame from
   * the TV's hardware decoder reads its planes with the wrong layout (green
   * and magenta streaks on a C3), so a YUV frame is copied out plane by plane
   * at the layout asked for, as the multiview app does, and turned into
   * colour on the GPU. Any other format goes up as it is. draw(frame, cb)
   * closes the frame and calls cb(ok) once it is on screen.
   */
  var VERTEX = 'attribute vec2 p;varying vec2 t;void main(){t=vec2((p.x+1.0)*0.5,(1.0-p.y)*0.5);gl_Position=vec4(p,0.0,1.0);}';
  var FRAGMENT = 'precision mediump float;varying vec2 t;uniform sampler2D ty;uniform sampler2D tu;uniform sampler2D tv;' +
    'uniform int mode;uniform vec2 range;uniform vec4 k;' +
    'void main(){if(mode==0){gl_FragColor=texture2D(ty,t);return;}' +
    'float y=(texture2D(ty,t).r-range.y)*range.x;float u;float v;' +
    'if(mode==1){u=texture2D(tu,t).r-0.5;v=texture2D(tv,t).r-0.5;}else{vec4 c=texture2D(tu,t);u=c.r-0.5;v=c.a-0.5;}' +
    'gl_FragColor=vec4(y+k.x*v,y-k.y*u-k.z*v,y+k.w*u,1.0);}';

  // The YUV to RGB terms for a frame's colour space: BT.709 unless it says otherwise.
  function colourTerms(frame) {
    var cs = frame.colorSpace || {}, red = 0.2126, blue = 0.0722;
    if (cs.matrix === 'smpte170m' || cs.matrix === 'bt470bg') { red = 0.299; blue = 0.114; }
    var green = 1 - red - blue, chroma = cs.fullRange ? 1 : 255 / 224;
    return {
      range: [cs.fullRange ? 1 : 255 / 219, cs.fullRange ? 0 : 16 / 255],
      k: [2 * (1 - red) * chroma, 2 * blue * (1 - blue) * chroma / green, 2 * red * (1 - red) * chroma / green, 2 * (1 - blue) * chroma]
    };
  }

  function glRenderer(canvas) {
    var gl = null;
    try { gl = canvas.getContext('webgl', { alpha: false, antialias: false }) || canvas.getContext('experimental-webgl'); } catch (e) {}
    if (!gl) return null;
    function shader(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    }
    var vs = shader(gl.VERTEX_SHADER, VERTEX), fs = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return null;
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    var quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var at = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    var textures = [], names = ['ty', 'tu', 'tv'];
    for (var i = 0; i < 3; i++) {
      var tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(prog, names[i]), i);
      textures.push(tex);
    }
    var where = { mode: gl.getUniformLocation(prog, 'mode'), range: gl.getUniformLocation(prog, 'range'), k: gl.getUniformLocation(prog, 'k') };
    var buffer = null;
    function plane(i, format, w, h, data) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, textures[i]);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, format, gl.UNSIGNED_BYTE, data);
    }
    function present(mode, terms) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1i(where.mode, mode);
      if (terms) { gl.uniform2fv(where.range, terms.range); gl.uniform4fv(where.k, terms.k); }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    return function draw(frame, cb) {
      var format = frame.format, w = frame.visibleRect ? frame.visibleRect.width : frame.codedWidth;
      var h = frame.visibleRect ? frame.visibleRect.height : frame.codedHeight;
      var cw = Math.ceil(w / 2), ch = Math.ceil(h / 2), luma = w * h;
      var nv12 = format === 'NV12', i420 = format === 'I420' || format === 'I420A';
      if (!nv12 && !i420) {
        try {
          plane(0, gl.RGBA, 0, 0, null);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
          present(0, null);
        } catch (e) { frame.close(); return cb(false); }
        frame.close();
        return cb(true);
      }
      var size = luma + 2 * cw * ch;
      if (!buffer || buffer.length !== size) buffer = new Uint8Array(size);
      var layout = nv12 ? [{ offset: 0, stride: w }, { offset: luma, stride: cw * 2 }]
        : [{ offset: 0, stride: w }, { offset: luma, stride: cw }, { offset: luma + cw * ch, stride: cw }];
      var terms = colourTerms(frame);
      frame.copyTo(buffer, { layout: layout }).then(function () {
        frame.close();
        plane(0, gl.LUMINANCE, w, h, buffer.subarray(0, luma));
        if (nv12) plane(1, gl.LUMINANCE_ALPHA, cw, ch, buffer.subarray(luma, luma + 2 * cw * ch));
        else {
          plane(1, gl.LUMINANCE, cw, ch, buffer.subarray(luma, luma + cw * ch));
          plane(2, gl.LUMINANCE, cw, ch, buffer.subarray(luma + cw * ch, size));
        }
        present(nv12 ? 2 : 1, terms);
        cb(true);
      }, function () { frame.close(); cb(false); });
    };
  }

  // Without WebGL: drawImage, right on a browser that lays the frame out as it should.
  function canvasRenderer(canvas) {
    var ctx = canvas.getContext('2d');
    return function draw(frame, cb) {
      try { ctx.drawImage(frame, 0, 0, canvas.width, canvas.height); } catch (e) { frame.close(); return cb(false); }
      frame.close();
      cb(true);
    };
  }

  /*
   * opts: canvas, base (the stream's folder, ending in /), onSize(width,
   * height) with the picture's shape, onFirstFrame() once a frame is drawn,
   * onFail() once it cannot go on. stop() ends it.
   */
  function Player(opts) {
    this.opts = opts;
    this.running = true;
    this.xhr = null;
    this.frames = [];
    this.clock = null;
    this.drawn = false;
    this.fails = 0;
    this.last = null;
    this.needKey = true;
    this.decoder = null;
    this.timer = null;
    this.raf = null;
    this.playlist = '';
    /** @type {any} */
    this.init = null;
    this.draw = null;
    this.drawing = false;
    this.late = 0;
    this.lateAt = 0;
    this.begin();
  }

  Player.prototype.fail = function () {
    if (!this.running) return;
    this.stop();
    if (this.opts.onFail) this.opts.onFail();
  };

  Player.prototype.fetch = function (file, binary, cb) {
    var self = this;
    self.xhr = get(self.opts.base + file, binary, function (r) {
      self.xhr = null;
      if (self.running) cb(r);
    });
  };

  Player.prototype.begin = function () {
    var self = this;
    self.fetch('master_playlist.m3u8', false, function (text) {
      var variant = readMaster(text);
      if (!variant) return self.fail();
      self.playlist = variant.uri.replace(/^\.\//, '');
      self.fetch('init.mp4', true, function (bytes) {
        var init = bytes && readInit(bytes);
        if (!init) return self.fail();
        var codec = init.codec || variant.codecs.split(',')[0];
        decoderConfig(codec, init.description, function (config) {
          if (!self.running) return;
          if (!config) return self.fail();
          self.init = init;
          if (self.opts.onSize) self.opts.onSize(init.width, init.height);
          // After onSize: a WebGL canvas takes its size when the context is made.
          self.draw = glRenderer(self.opts.canvas) || canvasRenderer(self.opts.canvas);
          try {
            self.decoder = new root.VideoDecoder({
              output: function (frame) {
                self.frames.push(frame);
              },
              error: function () { self.fail(); }
            });
            self.decoder.configure(config);
          } catch (e) { return self.fail(); }
          self.loop();
          self.tick();
        });
      });
    });
  };

  // Reads the playlist and fetches what is new in it, again and again.
  Player.prototype.loop = function () {
    var self = this;
    if (!self.running) return;
    self.fetch(self.playlist, false, function (text) {
      var list = readPlaylist(text);
      if (!list.length) return self.retry();
      var next = self.last ? nextFragment(list, self.last) : startFragment(list);
      // Fallen behind what the playlist still lists: from its newest keyframe.
      if (self.last && !next && list[0].msn > self.last.msn + 1) {
        next = startFragment(list);
        self.needKey = true;
      }
      if (!next) { self.timer = setTimeout(function () { self.loop(); }, RELOAD_MS); return; }
      self.fetch(next.uri, true, function (bytes) {
        if (!bytes) return self.retry();
        self.fails = 0;
        self.last = next;
        self.decode(readFragment(bytes, self.init));
        self.loop();
      });
    });
  };

  Player.prototype.retry = function () {
    var self = this;
    if (++self.fails >= MAX_FAILS) return self.fail();
    self.timer = setTimeout(function () { self.loop(); }, RELOAD_MS * 3);
  };

  Player.prototype.decode = function (samples) {
    if (this.decoder.decodeQueueSize > MAX_QUEUE) return this.fail();
    for (var i = 0; i < samples.length; i++) {
      var s = samples[i];
      if (this.needKey && !s.key) continue;
      this.needKey = false;
      try {
        this.decoder.decode(new root.EncodedVideoChunk({
          type: s.key ? 'key' : 'delta', timestamp: s.timestamp, duration: s.duration, data: s.data
        }));
      } catch (e) { return this.fail(); }
    }
  };

  // Draws the newest frame due, at the pace the camera filmed them.
  Player.prototype.tick = function () {
    var self = this;
    if (!self.running) return;
    var now = Date.now(), show = null;
    if (self.frames.length) {
      var first = self.frames[0];
      if (!self.clock || (first.timestamp - self.clock.ts) / 1000 < now - self.clock.wall - BEHIND_MS) {
        if (self.clock) {
          if (now - self.lateAt > LATE_WINDOW_MS) self.late = 0;
          self.lateAt = now;
          if (++self.late >= MAX_LATE) return self.fail();
        }
        self.clock = { wall: now + START_DELAY_MS, ts: first.timestamp };
      }
      var due = self.clock.ts + (now - self.clock.wall) * 1000;
      while (self.frames.length && self.frames[0].timestamp <= due) {
        if (show) show.close();
        show = self.frames.shift();
      }
    }
    // One frame on its way to the screen at a time; one due meanwhile waits for the next tick.
    if (show && self.drawing) { self.frames.unshift(show); show = null; }
    if (show) {
      self.drawing = true;
      self.draw(show, function (ok) {
        self.drawing = false;
        if (!self.running) return;
        if (!ok) return self.fail();
        if (!self.drawn) {
          self.drawn = true;
          if (self.opts.onFirstFrame) self.opts.onFirstFrame();
        }
      });
    }
    self.raf = root.requestAnimationFrame(function () { self.tick(); });
  };

  Player.prototype.stop = function () {
    this.running = false;
    clearTimeout(this.timer);
    if (this.raf && root.cancelAnimationFrame) root.cancelAnimationFrame(this.raf);
    if (this.xhr) { try { this.xhr.abort(); } catch (e) {} }
    while (this.frames.length) { try { this.frames.shift().close(); } catch (e) {} }
    if (this.decoder) { try { this.decoder.close(); } catch (e) {} }
    this.decoder = null;
  };

  var api = {
    available: function () { return typeof root.VideoDecoder === 'function' && typeof root.EncodedVideoChunk === 'function'; },
    Player: Player,
    // Draws a VideoFrame on canvas: draw(frame, cb(ok)), closing the frame.
    renderer: function (canvas) { return glRenderer(canvas) || canvasRenderer(canvas); },
    // The VideoDecoder settings for a codec, software first: cb(config or null).
    decoderConfig: decoderConfig,
    readInit: readInit,
    readFragment: readFragment,
    readMaster: readMaster,
    readPlaylist: readPlaylist,
    nextFragment: nextFragment,
    startFragment: startFragment
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CameraLive = api;
})(/** @type {any} */ (typeof window !== 'undefined' ? window : this));
