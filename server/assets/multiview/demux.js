/// <reference path="../../multiview-runtime.d.ts" />
(function () {
  'use strict';

  function hex(byte) { return ('0' + byte.toString(16)).slice(-2); }

  function hevcPidInMap(packet, pmtPid) {
    if (((packet[1] & 31) << 8 | packet[2]) !== pmtPid || !(packet[1] & 64) || !(packet[3] & 16)) return null;
    var table = 4;
    if (packet[3] & 32) table += 1 + packet[4];
    table += 1 + packet[table];
    if (table + 12 > packet.length || packet[table] !== 2) return null;
    var end = Math.min(packet.length, table + 3 + ((packet[table + 1] & 15) << 8 | packet[table + 2]) - 4);
    var entry = table + 12 + ((packet[table + 10] & 15) << 8 | packet[table + 11]);
    while (entry + 5 <= end) {
      if (packet[entry] === 0x24) return (packet[entry + 1] & 31) << 8 | packet[entry + 2];
      entry += 5 + ((packet[entry + 3] & 15) << 8 | packet[entry + 4]);
    }
    return null;
  }

  function hevcCodec(bytes, nal) {
    // Read profile_tier_level from the SPS with emulation-prevention bytes removed.
    var profile = [];
    for (var i = nal + 2; i < bytes.length && profile.length < 13; i++) {
      if (bytes[i] === 3 && bytes[i - 1] === 0 && bytes[i - 2] === 0) continue;
      profile.push(bytes[i]);
    }
    if (profile.length < 13) return '';
    var compatible = 0;
    for (var bit = 0; bit < 32; bit++) {
      if (profile[2 + (bit >> 3)] & (128 >> (bit & 7))) compatible |= 1 << bit;
    }
    var constraints = profile.slice(6, 12);
    while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
    var tier = profile[1] & 32 ? 'H' : 'L';
    return ['hev1', ['', 'A', 'B', 'C'][profile[1] >> 6] + (profile[1] & 31),
      (compatible >>> 0).toString(16).toUpperCase(), tier + profile[12]]
      .concat(constraints.map(function (byte) { return hex(byte).toUpperCase(); })).join('.');
  }

  // Keep every reference picture. Only trim when the references already
  // give a regular cadence and there are enough disposable pictures to matter.
  function paceVideo(segment, duration) {
    var frames = segment.video;
    if (!(duration > 0 && frames.length >= duration * 47)) return;
    var kept = frames.filter(function (frame) { return !frame.disposable; });
    var rate = kept.length / duration;
    if (rate < 24 || rate > 34 || kept.length > frames.length * 0.85) return;
    var times = kept.map(function (frame) { return frame.pts; }).sort(function (a, b) { return a - b; });
    var maxGap = 180000 / rate;
    for (var index = 1; index < times.length; index++) {
      if (times[index] - times[index - 1] > maxGap) return;
    }
    segment.skipped = frames.length - kept.length;
    segment.video = kept;
  }

  function demux(data, duration) {
    var packet = new muxjs.mp2t.TransportPacketStream();
    var transport = new muxjs.mp2t.TransportParseStream();
    var elementary = new muxjs.mp2t.ElementaryStream();
    var adts = new muxjs.codecs.Adts();
    /** @type {MultiviewSegment} */
    var out = { audio: [], video: [] };
    var hevcPid = null;
    // mux.js assembles generic video PES packets once it knows their PID.
    packet.on('data', function (bytes) {
      if (((bytes[1] & 31) << 8 | bytes[2]) === transport.pmtPid && bytes[1] & 64) {
        hevcPid = hevcPidInMap(bytes, transport.pmtPid);
      }
      transport.push(bytes);
    });
    packet.on('done', function () { transport.flush(); });
    transport.on('data', function (entry) {
      if (entry.type === 'pmt' && entry.programMapTable && entry.programMapTable.video === null && hevcPid !== null) {
        entry.programMapTable.video = hevcPid;
      }
      elementary.push(entry);
    });
    transport.on('done', function () { elementary.flush(); });
    elementary.pipe(adts);
    adts.on('data', function (sample) { out.audio.push(sample); });
    elementary.on('data', function (sample) {
      if (sample.type !== 'video' || !Number.isFinite(sample.dts)) return;
      var bytes = sample.data;
      var hevc = hevcPid !== null && sample.trackId === hevcPid;
      var key = false;
      var hasSlice = false;
      var disposable = !hevc;
      for (var marker = bytes.indexOf(1, 2); marker >= 0 && marker + 1 < bytes.length;
           marker = bytes.indexOf(1, marker + 1)) {
        if (bytes[marker - 2] !== 0 || bytes[marker - 1] !== 0) continue;
        var header = marker + 1;
        var nal = hevc ? bytes[header] >> 1 & 63 : bytes[header] & 31;
        if (hevc ? nal < 32 : nal >= 1 && nal <= 5) {
          hasSlice = true;
          if (!hevc && (bytes[header] & 96)) disposable = false;
        } else if (nal !== 6 && nal !== 9 && nal !== 12) {
          disposable = false;
        }
        if (hevc ? nal >= 16 && nal <= 23 : nal === 5) key = true;
        if (hevc && nal === 33 && !out.codec) out.codec = hevcCodec(bytes, header);
        if (!hevc && nal === 7 && header + 3 < bytes.length) {
          out.codec = 'avc1.' + hex(bytes[header + 1]) + hex(bytes[header + 2]) + hex(bytes[header + 3]);
        }
      }
      if (hasSlice) out.video.push({ pts: sample.pts, dts: sample.dts, key: key, data: bytes, disposable: disposable && !key });
    });
    packet.push(new Uint8Array(data));
    packet.flush();
    if (out.video.length) out.startDts = out.video[0].dts;
    if (out.codec && out.codec.indexOf('avc1.') === 0) paceVideo(out, duration);
    return out;
  }

  if (typeof importScripts !== 'function') {
    window.multiviewDemux = demux;
    return;
  }

  importScripts('/assets/vendor/mux.min.js?v=6');
  var port = /** @type {MultiviewDemuxWorker} */ (/** @type {unknown} */ (self));
  port.onmessage = function (event) {
    var job = event.data;
    try {
      var samples = demux(job.data, job.duration);
      // Audio frames can share their PES buffer. Transfer each backing store once.
      var buffers = new Set();
      function addBuffer(sample) {
        if (sample.data.buffer instanceof ArrayBuffer) buffers.add(sample.data.buffer);
      }
      samples.audio.forEach(addBuffer);
      samples.video.forEach(addBuffer);
      port.postMessage({ id: job.id, samples: samples }, Array.from(buffers));
    } catch (error) {
      port.postMessage({ id: job.id, error: 'DecoderError: ' + String(error.message || error) });
    }
  };
}());
