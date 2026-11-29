/// <reference path="../../multiview-runtime.d.ts" />
(function () {
  'use strict';

  var surface = window.createMultiviewSurface(/** @type {HTMLCanvasElement} */ (document.getElementById('screen')));
  var canvas = surface.canvas;
  var controls = document.getElementById('controls');
  var panesElement = document.getElementById('panes');
  var message = document.getElementById('message');
  var session = null;
  var audioContext;
  var analyser;
  var frequencies;
  var focus = 0;
  var audible = 0;
  var animation;
  var lastRun;
  var retryDelays = [400, 1500, 3000, 5000, 8000, 10000];
  var navigationHintMs = 3600;
  var api = {
    secure: window.isSecureContext,
    video: typeof VideoDecoder,
    audio: typeof AudioDecoder,
    engine: navigator.userAgent
  };

  function request(url, binary, signal) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      function abort() { xhr.abort(); }
      function finish(error, value) {
        signal.removeEventListener('abort', abort);
        if (error) reject(new Error(error));
        else resolve(value);
      }
      if (signal.aborted) return finish('stopped');
      xhr.open('GET', url);
      xhr.timeout = 9000;
      if (binary) xhr.responseType = 'arraybuffer';
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300 || xhr.status === 0 && xhr.response) {
          finish(null, { data: xhr.response, url: xhr.responseURL || url });
        } else finish('HTTP ' + xhr.status);
      };
      xhr.onerror = function () { finish('Request failed'); };
      xhr.ontimeout = function () { finish('Request timed out'); };
      xhr.onabort = function () { finish('stopped'); };
      signal.addEventListener('abort', abort);
      xhr.send();
    });
  }

  function playlist(text, base) {
    if (!/^#EXTM3U/m.test(text)) throw new Error('Invalid HLS playlist');
    var out = { segments: [], variants: [], period: 4 };
    var duration;
    var bandwidth;
    text.split(/\r?\n/).forEach(function (line) {
      if (/^#EXT-X-KEY:/.test(line) && !/^#EXT-X-KEY:METHOD=NONE(?:,|$)/.test(line)) {
        throw new Error('Encrypted HLS');
      }
      if (/^#EXT-X-MAP:/.test(line)) throw new Error('fMP4 HLS');
      if (/^#EXT-X-ENDLIST/.test(line)) out.ended = true;
      if (/^#EXT-X-TARGETDURATION:/.test(line)) out.period = +line.split(':')[1] || 4;
      if (/^#EXT-X-STREAM-INF:/.test(line)) {
        var match = /(?:[:,])BANDWIDTH=(\d+)/.exec(line);
        bandwidth = match ? +match[1] : 0;
      }
      if (/^#EXTINF:/.test(line)) duration = parseFloat(line.slice(8));
      if (line && line[0] !== '#') {
        var url = new URL(line.trim(), base).href;
        if (duration > 0) out.segments.push({ duration: duration, url: url });
        if (bandwidth !== undefined) out.variants.push({ bandwidth: bandwidth, url: url });
        duration = bandwidth = undefined;
      }
    });
    return out;
  }

  // A provider can put more than ten seconds of video in one segment.
  // Its packet walk runs away from the thread that schedules all the panes.
  /** @returns {{ parse: function(ArrayBuffer, number): Promise<MultiviewSegment>, stop: function(): void }} */
  function makeSegmentParser() {
    var worker;
    var jobs = new Map();
    var next = 0;
    try { worker = new Worker('demux.js?v=2'); } catch (error) {}
    function stop() {
      if (!worker) return;
      worker.terminate();
      worker = null;
      jobs.forEach(function (job) { job.reject(new Error('DecoderError: segment parser stopped')); });
      jobs.clear();
    }
    if (worker) {
      worker.onmessage = function (event) {
        var reply = event.data;
        var job = jobs.get(reply.id);
        if (!job) return;
        jobs.delete(reply.id);
        if (reply.error) job.reject(new Error(reply.error));
        else job.resolve(reply.samples);
      };
      worker.onerror = function () { stop(); };
    }
    return {
      parse: function (data, duration) {
        if (!worker) return Promise.resolve(window.multiviewDemux(data, duration));
        return new Promise(function (resolve, reject) {
          var id = ++next;
          jobs.set(id, { resolve: resolve, reject: reject });
          try { worker.postMessage({ id: id, data: data, duration: duration }, [data]); }
          catch (error) {
            jobs.delete(id);
            stop();
            reject(error);
          }
        });
      },
      stop: stop
    };
  }

  function setError(pane, error) {
    if (pane.owner.abort.signal.aborted) return;
    pane.error = String(error.message || error).replace(/https?:[^\s]+/g, '[stream]');
    pane.lastError = pane.error;
    pane.errors++;
  }

  function retryDelay(pane, now) {
    if (!pane.retrySince) pane.retrySince = now;
    if (navigator.onLine === false) return 3000;
    var attempt = pane.attempts++;
    if (attempt < retryDelays.length) return retryDelays[attempt];
    return now - pane.retrySince < 180000 ? 10000 : 15000;
  }

  function noteMotion(pane, now) {
    pane.lastMotionAt = now;
    if (!pane.steadyAt) pane.steadyAt = now;
    if (now - pane.steadyAt >= 30000) pane.attempts = pane.retrySince = 0;
  }

  function clearAudio(pane) {
    if (pane.audioDecoder && pane.audioDecoder.state !== 'closed') pane.audioDecoder.close();
    pane.audioDecoder = null;
    pane.audioSources.forEach(function (source) { source.stop(); source.disconnect(); });
    pane.audioSources.clear();
  }

  function audioOutput(pane, audio) {
    try {
      if (pane.owner !== session) return;
      var playAt = pane.owner.audioStart + audio.timestamp / 1000000;
      if (playAt + audio.duration / 1000000 < audioContext.currentTime) {
        pane.lateAudio++;
        return;
      }
      var buffer = audioContext.createBuffer(audio.numberOfChannels, audio.numberOfFrames, audio.sampleRate);
      for (var i = 0; i < audio.numberOfChannels; i++) {
        audio.copyTo(buffer.getChannelData(i), { planeIndex: i, format: 'f32-planar' });
      }
      var source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(pane.gain);
      source.start(playAt);
      pane.audioSources.add(source);
      source.onended = function () {
        pane.audioSources.delete(source);
        source.disconnect();
      };
      pane.decodedAudio++;
    } catch (error) {
      pane.audioError = error.message;
    } finally {
      audio.close();
    }
  }

  function makeAudioDecoder(pane, sample) {
    var description = new Uint8Array([
      sample.audioobjecttype << 3 | sample.samplingfrequencyindex >> 1,
      (sample.samplingfrequencyindex & 1) << 7 | sample.channelcount << 3
    ]);
    pane.audioDecoder = new AudioDecoder({
      output: function (audio) { audioOutput(pane, audio); },
      error: function (error) { pane.audioError = error.message; }
    });
    pane.audioDecoder.configure({
      codec: 'mp4a.40.' + sample.audioobjecttype,
      sampleRate: sample.samplerate,
      numberOfChannels: sample.channelcount,
      description: description
    });
  }

  function makeVideoDecoder(pane, codec) {
    pane.codec = codec;
    var decoder = new VideoDecoder({
      output: function (frame) {
        if (pane.owner !== session || pane.videoDecoder !== decoder) { frame.close(); return; }
        pane.decoded++;
        pane.frames.push(frame);
      },
      error: function (error) {
        if (pane.videoDecoder !== decoder) return;
        if (error.name === 'NotSupportedError' || /unsupported configuration/i.test(error.message)) {
          unavailableSoftware(pane, decoderNotice(codec));
        } else recoverSoftware(pane, error, performance.now());
      }
    });
    pane.videoDecoder = decoder;
    decoder.configure({ codec: codec, hardwareAcceleration: pane.owner.acceleration });
  }

  function retryNative(pane, reason, now) {
    if (pane.owner !== session || pane.nativeRetryAt) return;
    setError(pane, new Error(reason));
    pane.steadyAt = 0;
    pane.nativeRetries++;
    pane.nativeRetryAt = now + retryDelay(pane, now);
  }

  function holdNativePicture(pane) {
    var video = pane.native;
    if (!video.videoWidth || video.readyState < 2) return;
    var hold = pane.hold;
    var scale = Math.min(1, 480 / video.videoWidth);
    hold.width = Math.round(video.videoWidth * scale);
    hold.height = Math.round(video.videoHeight * scale);
    try {
      var paint = hold.getContext('2d');
      paint.drawImage(video, 0, 0, hold.width, hold.height);
      var pixels = paint.getImageData(0, 0, hold.width, hold.height).data;
      for (var offset = 0; offset < pixels.length; offset += 433 * 4) {
        if (pixels[offset] + pixels[offset + 1] + pixels[offset + 2] > 48) {
          hold.hidden = false;
          return;
        }
      }
    } catch (error) {
      // Native video can live on a separate plane or be blocked by CORS.
    }
  }

  function openNative(pane, now) {
    pane.nativeRetryAt = 0;
    pane.nativeMotionAt = now;
    pane.nativeTime = -1;
    var video = pane.native;
    if (video.hasAttribute('src')) {
      holdNativePicture(pane);
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    video.src = pane.manifest;
    video.play().catch(function (error) {
      if (error.name !== 'AbortError') retryNative(pane, t('multiview.nativeFailed', 'The TV player could not start this feed. Retrying…'), performance.now());
    });
  }

  function tickNative(pane, now) {
    if (pane.nativeRetryAt) {
      if (now >= pane.nativeRetryAt) openNative(pane, now);
      return;
    }
    var video = pane.native;
    if (video.readyState >= 2 && !video.paused && Math.abs(video.currentTime - pane.nativeTime) > 0.04) {
      pane.nativeTime = video.currentTime;
      pane.nativeMotionAt = now;
      pane.error = '';
      pane.hold.hidden = true;
      noteMotion(pane, now);
    } else if (now - pane.nativeMotionAt > (pane.nativeTime < 0 ? 16000 : video.readyState < 3 ? 3000 : 8000)) {
      retryNative(pane, t('multiview.reconnecting', 'Picture stopped. Reconnecting…'), now);
    }
  }

  function clearSoftware(pane) {
    if (pane.loading) {
      pane.loading.abort();
      pane.loading = null;
    }
    if (pane.videoDecoder && pane.videoDecoder.state !== 'closed') pane.videoDecoder.close();
    pane.videoDecoder = null;
    pane.acceptedKey = false;
    pane.frames.forEach(function (frame) { frame.close(); });
    pane.frames = [];
    pane.video = [];
    pane.audio = [];
    pane.audioConfig = null;
    clearAudio(pane);
  }

  function decoderNotice(codec) {
    return codec.indexOf('hev1.') === 0 ?
      t('multiview.hevcNeedsPlayer', 'This HEVC feed needs the TV player. Give it this corner in the layout.') :
      t('multiview.formatUnsupported', 'The TV’s browser cannot decode this video format.');
  }

  function unavailableSoftware(pane, message) {
    if (pane.owner !== session) return;
    setError(pane, new Error(message));
    pane.unavailable = true;
    pane.recovering = false;
    clearSoftware(pane);
  }

  function recoverSoftware(pane, error, now) {
    if (pane.owner !== session || pane.recovering || pane.unavailable) return;
    setError(pane, error);
    pane.recovering = true;
    pane.catchUp = !!pane.presented && !pane.local;
    pane.steadyAt = 0;
    pane.retryAt = now + retryDelay(pane, now);
    clearSoftware(pane);
    if (!pane.local) {
      pane.manifest = pane.source;
      pane.list = null;
    }
    pane.endTime = 0;
  }

  async function nextSegment(pane) {
    var owner = pane.owner;
    if (pane.loading || performance.now() < pane.retryAt) return;
    var load = new AbortController();
    var signal = load.signal;
    function abortLoad() { load.abort(); }
    owner.abort.signal.addEventListener('abort', abortLoad);
    pane.loading = load;
    pane.retryAt = 0;
    try {
      if (!pane.list || !pane.list.ended && pane.position >= pane.list.segments.length) {
        var reply = await request(pane.manifest, false, signal);
        if (signal.aborted || owner !== session) return;
        pane.list = playlist(reply.data, reply.url);
        if (pane.list.variants.length) {
          pane.list.variants.sort(function (a, b) { return a.bandwidth - b.bandwidth; });
          pane.manifest = pane.list.variants[0].url;
          pane.list = null;
          return;
        }
        if (!pane.list.segments.length) throw new Error('No HLS segments');
        var segments = pane.list.segments;
        pane.position = pane.list.ended ? 0 : Math.max(0, segments.length - (pane.catchUp ? 1 : 2));
        if (pane.previous) {
          var index = segments.findIndex(function (segment) { return segment.url === pane.previous; });
          if (index !== -1 && (!pane.catchUp || index === segments.length - 1)) pane.position = index + 1;
          if (pane.catchUp && index >= 0) pane.skippedSegments += Math.max(0, pane.position - index - 1);
        }
        if (pane.position >= segments.length) {
          pane.retryAt = performance.now() + 800;
          return;
        }
      }
      if (pane.position >= pane.list.segments.length) pane.position = 0;
      var segment = pane.list.segments[pane.position];
      var bytes = await request(segment.url, true, signal);
      if (signal.aborted || owner !== session) return;
      var extracted = await owner.segmentParser.parse(bytes.data, segment.duration);
      if (signal.aborted || owner !== session) return;
      if (!extracted.video.length) throw new Error('No supported video frames in this stream');
      if (!pane.videoDecoder && extracted.codec) {
        if (pane.codec !== extracted.codec) {
          var config = await VideoDecoder.isConfigSupported({ codec: extracted.codec, hardwareAcceleration: owner.acceleration });
          if (signal.aborted || owner !== session) return;
          if (!config.supported) {
            unavailableSoftware(pane, decoderNotice(extracted.codec));
            return;
          }
        }
        makeVideoDecoder(pane, extracted.codec);
      }
      if (!pane.videoDecoder) throw new Error('No decoder configuration in this stream');
      if (!pane.audioConfig && extracted.audio.length) {
        var firstAudio = extracted.audio[0];
        pane.audioConfig = {
          audioobjecttype: firstAudio.audioobjecttype,
          samplingfrequencyindex: firstAudio.samplingfrequencyindex,
          channelcount: firstAudio.channelcount,
          samplerate: firstAudio.samplerate
        };
      }
      pane.segmentCount++;
      var base = extracted.startDts;
      pane.skippedBeforeDecode = (pane.skippedBeforeDecode || 0) + (extracted.skipped || 0);
      pane.sourceRate = (extracted.video.length + (extracted.skipped || 0)) / segment.duration;
      var startTime = pane.segmentCount === 1 ? pane.endTime : Math.max(pane.endTime, owner.elapsed() + 0.25);
      function timestamp(dts) { return Math.round((startTime + (dts - base) / 90000) * 1000000); }
      extracted.video.forEach(function (sample) {
        pane.video.push({ time: timestamp(sample.dts), stamp: timestamp(sample.pts), data: sample.data, key: sample.key });
      });
      extracted.audio.forEach(function (sample) {
        pane.audio.push({ stamp: timestamp(sample.pts), data: sample.data });
      });
      pane.endTime = startTime + segment.duration;
      pane.position++;
      pane.previous = segment.url;
      if (pane.recovering) {
        pane.lastMotionAt = performance.now();
        pane.reopens++;
      }
      pane.recovering = pane.catchUp = false;
    } catch (error) {
      if (signal.aborted || owner !== session) return;
      var now = performance.now();
      setError(pane, error);
      pane.steadyAt = 0;
      pane.retryAt = now + retryDelay(pane, now);
      if (!pane.local) pane.list = null;
    } finally {
      owner.abort.signal.removeEventListener('abort', abortLoad);
      if (pane.loading === load) pane.loading = null;
    }
  }

  function tickSoftware(pane, now, elapsed, playhead) {
    if (!pane.manifest || pane.unavailable) return;
    var wait = !pane.presented ? 16000 : pane.endTime - elapsed < 0.5 ? 3000 : 8000;
    if (!pane.recovering && now - pane.lastMotionAt > wait) {
      recoverSoftware(pane, new Error(t('multiview.reconnecting', 'Picture stopped. Reconnecting…')), now);
    }
    var period = pane.list ? pane.list.period : 4;
    var ahead = Math.max(2.5, Math.min(9, period * 0.75));
    if (pane.endTime < elapsed + ahead) nextSegment(pane);
    var videoDecoder = pane.videoDecoder;
    if (videoDecoder && videoDecoder.state === 'configured') {
      while (pane.video.length && pane.video[0].time < playhead + 220000 && videoDecoder.decodeQueueSize < 8) {
        var video = pane.video.shift();
        if (!pane.acceptedKey && !video.key) continue;
        videoDecoder.decode(new EncodedVideoChunk({
          type: video.key ? 'key' : 'delta',
          timestamp: video.stamp,
          data: video.data
        }));
        pane.acceptedKey = true;
      }
    }
    while (pane.audio.length && pane.audio[0].stamp < playhead - 15000) pane.audio.shift();
    if (pane.index === audible && !pane.audioDecoder && pane.audioConfig && !pane.audioError) {
      if (typeof AudioDecoder === 'function') makeAudioDecoder(pane, pane.audioConfig);
      else pane.audioError = 'AudioDecoder unavailable';
    }
    var audioDecoder = pane.audioDecoder;
    if (audioDecoder && audioDecoder.state === 'configured') {
      while (pane.audio.length && pane.audio[0].stamp < playhead + 300000 && audioDecoder.decodeQueueSize < 12) {
        var audio = pane.audio.shift();
        audioDecoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: audio.stamp, data: audio.data }));
      }
    }
    var frame = null;
    while (pane.frames.length && pane.frames[0].timestamp <= playhead) {
      if (frame) { frame.close(); pane.dropped++; }
      frame = pane.frames.shift();
    }
    if (frame) {
      if (pane.painting) {
        frame.close();
        pane.dropped++;
      } else {
        pane.painting = true;
        var resolution = frame.displayWidth + '×' + frame.displayHeight;
        Promise.resolve().then(function () { return surface.update(pane.index, frame); })
          .then(function (rendered) {
            if (!rendered || pane.owner !== session) return;
            pane.resolution = resolution;
            pane.presented++;
            noteMotion(pane, performance.now());
            if (!pane.recovering && !pane.loading) pane.error = '';
          }).catch(function (error) {
            recoverSoftware(pane, error, performance.now());
          }).finally(function () {
            pane.painting = false;
            frame.close();
          });
      }
    }
  }

  function tick() {
    var owner = session;
    if (!owner) return;
    var elapsed = owner.elapsed();
    var playhead = elapsed * 1000000;
    var now = performance.now();
    owner.drawTicks++;
    owner.maxTickGap = Math.max(owner.maxTickGap, now - owner.lastTick);
    owner.lastTick = now;
    owner.panes.forEach(function (pane) {
      try {
        if (pane.native) tickNative(pane, now);
        else tickSoftware(pane, now, elapsed, playhead);
      } catch (error) {
        if (pane.native) retryNative(pane, t('multiview.reconnecting', 'Picture stopped. Reconnecting…'), now);
        else recoverSoftware(pane, error, now);
      }
    });
    surface.present();
    if (elapsed - owner.lastNote > 0.6) {
      owner.lastNote = elapsed;
      repaint();
    }
    animation = requestAnimationFrame(tick);
  }

  function repaint() {
    if (!session) return;
    var quiet = performance.now() >= session.showChromeUntil;
    panesElement.classList.toggle('chrome-quiet', quiet);
    session.panes.forEach(function (pane) {
      pane.element.classList.toggle('focus', pane.index === focus);
      pane.sound.hidden = pane.index !== audible;
      var playing = pane.native ? pane.native.videoWidth > 0 : pane.presented > 0;
      pane.note.textContent = paneNotice(pane) || (playing ? '' : t('home.tv.multiview.opening', 'Opening…'));
      pane.note.hidden = !pane.note.textContent;
      // A corner without a picture keeps its name up and its status centred;
      // over a picture, a note about sound fades with the other labels.
      pane.element.classList.toggle('pane-waiting', !!pane.error || !playing);
      pane.element.classList.toggle('pane-dark', !playing);
    });
  }

  // Messages written here are translated where they are set (t()); status()
  // keeps the platform's raw errors for diagnosis and the screen a sentence.
  // Network and decoder messages (Request failed, EncodingError) mean the
  // corner is retrying; HTTP 509 is the provider's connection limit.
  function paneNotice(pane) {
    var error = pane.error;
    if (/^HTTP 509\b/.test(error)) return t('multiview.providerRefused', 'The provider refused another stream. Retrying…');
    if (error && /^(HTTP |Request |[A-Za-z]*Error\b)|\[stream\]/.test(error)) return t('multiview.notAnswering', 'The feed is not answering. Retrying…');
    if (error) return error;
    return pane.audioError ? t('multiview.noSound', 'No sound from this feed.') : '';
  }

  function showChrome() {
    if (session) session.showChromeUntil = performance.now() + navigationHintMs;
  }

  function select(index) {
    if (!session || !session.panes[index]) return;
    var old = session.panes[audible];
    if (old.index !== index && old.audioDecoder) {
      old.gain.gain.value = 0;
      clearAudio(old);
    }
    focus = audible = index;
    showChrome();
    session.panes.forEach(function (pane) {
      if (pane.native) pane.native.muted = pane.index !== audible;
      pane.gain.gain.value = pane.index === audible ? 1 : 0;
    });
    audioContext.resume();
    repaint();
  }

  function peakAudio() {
    if (!analyser) return null;
    analyser.getByteFrequencyData(frequencies);
    var index = 0;
    for (var i = 1; i < frequencies.length; i++) if (frequencies[i] > frequencies[index]) index = i;
    return frequencies[index] > 0 ? Math.round(index * audioContext.sampleRate / analyser.fftSize) : null;
  }

  function status() {
    if (!session) return { api: api, running: false, last: lastRun };
    return {
      api: api,
      running: true,
      acceleration: session.acceleration,
      mode: session.mode,
      elapsed: +session.elapsed().toFixed(1),
      focus: focus,
      audible: audible,
      audioState: audioContext.state,
      peakHz: peakAudio(),
      drawTicks: session.drawTicks,
      maxTickGap: Math.round(session.maxTickGap),
      canvas: canvas.width + '×' + canvas.height,
      renderer: surface.name,
      panes: session.panes.map(function (pane) {
        return {
          name: pane.name, resolution: pane.resolution, codec: pane.codec, segments: pane.segmentCount,
          decoded: pane.decoded, presented: pane.presented, dropped: pane.dropped,
          skippedBeforeDecode: pane.skippedBeforeDecode || 0, sourceRate: pane.sourceRate,
          decodedAudio: pane.decodedAudio, lateAudio: pane.lateAudio,
          error: pane.error, lastError: pane.lastError, errors: pane.errors, audioError: pane.audioError,
          recovering: !!pane.recovering, unavailable: !!pane.unavailable, attempts: pane.attempts,
          skippedSegments: pane.skippedSegments, reopens: pane.reopens,
          decoder: pane.videoDecoder && pane.videoDecoder.state, endTime: pane.endTime,
          native: pane.native && {
            resolution: pane.native.videoWidth + '×' + pane.native.videoHeight,
            time: +pane.native.currentTime.toFixed(2), paused: pane.native.paused, muted: pane.native.muted,
            readyState: pane.native.readyState, retries: pane.nativeRetries
          }
        };
      })
    };
  }

  function stop() {
    if (!session) return;
    lastRun = status();
    var owner = session;
    session = null;
    owner.abort.abort();
    owner.segmentParser.stop();
    cancelAnimationFrame(animation);
    owner.panes.forEach(function (pane) {
      clearSoftware(pane);
      if (pane.native) {
        pane.native.pause();
        pane.native.removeAttribute('src');
        pane.native.load();
      }
      pane.gain.disconnect();
    });
    audioContext.suspend();
    controls.hidden = false;
    panesElement.classList.add('chrome-quiet');
    panesElement.textContent = '';
    surface.reset(canvas.width, canvas.height);
    if (window.multiviewMenu) window.multiviewMenu.show();
  }

  function start(mode, acceleration, count, sources) {
    stop();
    if (typeof VideoDecoder !== 'function') {
      message.textContent = t('multiview.noDecoder', 'This TV’s browser cannot decode video for Multiview.');
      return status();
    }
    if (!audioContext) {
      audioContext = new AudioContext();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;
      frequencies = new Uint8Array(analyser.frequencyBinCount);
      analyser.connect(audioContext.destination);
    }
    audioContext.resume();
    var items = mode === 'live' ? sources || window.multiviewLiveSources :
      [0, 1, 2, 3].map(function (index) {
        return { name: 'Clip ' + (index + 1), url: 'clips' + mode + '/' + index + '.m3u8' };
      });
    if (!items.length) { message.textContent = t('multiview.noChannels', 'Choose a channel for each corner first.'); return status(); }
    var fullSurface = mode === '540' || surface.name === 'WebGL colour planes';
    surface.reset(fullSurface ? 1920 : 1280, fullSurface ? 1080 : 720);
    var owner = {
      mode: mode, acceleration: acceleration || 'no-preference', abort: new AbortController(), segmentParser: makeSegmentParser(),
      audioStart: audioContext.currentTime + 1.5, lastNote: -2,
      drawTicks: 0, maxTickGap: 0, lastTick: performance.now(),
      showChromeUntil: performance.now() + navigationHintMs,
      elapsed: function () { return audioContext.currentTime - owner.audioStart; }
    };
    session = owner;
    focus = audible = 0;
    owner.panes = items.slice(0, count || 4).map(function (item, index) {
      var element = document.createElement('div');
      var caption = document.createElement('p');
      var note = document.createElement('div');
      var sound = document.createElement('span');
      element.className = 'pane';
      caption.className = 'caption';
      note.className = 'note';
      sound.className = 'sound-mark';
      sound.textContent = t('multiview.sound', 'Sound');
      caption.textContent = item.name;
      element.append(caption, sound, note);
      panesElement.appendChild(element);
      element.addEventListener('click', function () { select(index); });
      var gain = audioContext.createGain();
      gain.gain.value = index === 0 ? 1 : 0;
      gain.connect(analyser);
      var source = item.url ? new URL(item.url, location.href).href : '';
      var pane = {
        owner: owner, index: index, name: item.name, source: source, manifest: source,
        local: source.indexOf('file:') === 0,
        element: element, sound: sound, note: note, gain: gain, endTime: 0, retryAt: 0, position: 0,
        video: [], audio: [], frames: [], decoded: 0, presented: 0, dropped: 0, decodedAudio: 0, lateAudio: 0,
        segmentCount: 0, error: item.error || '', lastError: '', errors: 0, audioError: '', audioSources: new Set(),
        attempts: 0, retrySince: 0, reopens: 0, skippedSegments: 0, lastMotionAt: performance.now(), steadyAt: 0
      };
      if (item.native) {
        var video = document.createElement('video');
        video.playsInline = true;
        video.muted = index !== audible;
        video.addEventListener('error', function () {
          retryNative(pane, t('multiview.reconnecting', 'Picture stopped. Reconnecting…'), performance.now());
        });
        pane.native = video;
        pane.hold = document.createElement('canvas');
        pane.hold.hidden = true;
        pane.hold.setAttribute('aria-hidden', 'true');
        pane.nativeRetries = 0;
        element.insertBefore(video, caption);
        element.insertBefore(pane.hold, caption);
        openNative(pane, performance.now());
      }
      return pane;
    });
    controls.hidden = true;
    repaint();
    tick();
    return status();
  }

  window.multiviewProbe = { start: start, stop: stop, select: select, status: status, demux: window.multiviewDemux, playlist: playlist };
  document.addEventListener('keydown', function (event) {
    if (!session) return;
    var key = event.keyCode;
    if (key === 461 || key === 27) stop();
    else if (key === 13) select(focus);
    else if (key === 37) focus -= focus % 2;
    else if (key === 39) focus += 1 - focus % 2;
    else if (key === 38) focus %= 2;
    else if (key === 40 && session.panes.length > 2) focus = 2 + focus % 2;
    else return;
    focus = Math.min(focus, session ? session.panes.length - 1 : 0);
    showChrome();
    repaint();
    event.preventDefault();
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); });
  window.addEventListener('pagehide', stop);
  if (window.PalmSystem && typeof window.PalmSystem.stageReady === 'function') window.PalmSystem.stageReady();
}());
