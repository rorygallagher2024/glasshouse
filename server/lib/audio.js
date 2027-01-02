/* Audio declarations, the active return channel, and a pinned DTS helper.
 * Strict ES5 for the TV's Node 0.10/0.12 runtime. */
var fs = require('fs');
var os = require('os');
var crypto = require('crypto');
var child = require('child_process');
var children = require('./children');
var util = require('./util');
var names = require('./names');
var msg = require('./say').msg;
var luna = null;
var cached = null;
var clearCache = function () {};
var receiverMap = null;
var scheduleMatCheck = setTimeout;
var changing = false;
var decoderCache = null;
var decoderAt = 0;
var decoderWaiters = null;
var BASE = '/var/lib/lg-dts-core/';
var PROFILE = {
  model: 'OLED77G5RLA', firmware: '33.30.80', kernel: '5.4.268-329.ptl4tv.5', input: 3,
  revision: 'ac5f3e3e1d7f034ad1f35c43ae7c722aeae798ae',
  // Runtime files from the upstream prebuilt package at the pinned revision.
  files: {
    'control.sh': '93b42fc41c5b61fa5d469d4e5a3fa9f2a6deace538efa212b0f6b4341f9306da',
    'watch.sh': '8c202469c97e796a561b18e2c03f7ac0eb06f050f5fb31515317b01f4aa7d931',
    'run-on-tv.sh': '88c6dd4592ed2850ee85df06c15c322e94b45a81221883815c465cad050a3889',
    'lg-dts-core.service': '81924d46322692d0701e443bd8588cf4f9f527ce622149d12784f7ae00efbfcd',
    '90-lg-dts-core': '9482be2b885dc7e9b73791808666afc2904be056498992bc7ae8920e5f1a2497',
    'config-override.py': '05c7d9d4817bb02449b093d8be51eb7218d4577447ae2375b2ed14b0409c06c5',
    'dts_gate.ko': '8db00c1ae49a03cb13985b30d8c35c3a72385ead3dbd5871005229a2e4093246',
    'dts_core_route.ko': '0042c2bd84d7705518d71c80c04acfc7b8dc8c1399be44d00a91eaa15c10d5ac',
    'hd/dts_gate.ko': '8db00c1ae49a03cb13985b30d8c35c3a72385ead3dbd5871005229a2e4093246',
    'hd/dts_core_route.ko': 'e91155f03c47f70f9868ace1a8bf61d07288da83a50de837c5dbab90372aaba0',
    'hd/run-on-tv.sh': '8b51aa182f1330e4b74d5d3c9e6fa145f335860d2416ad351f5bdc5fe10717aa'
  }
};
var NATIVE_BASE = '/var/lib/lg-dts-native/';
var NATIVE_PROFILE = {
  "model": "OLED83G54LW.BEKYLJP",
  "firmware": "33.31.68",
  "kernel": "5.4.268-329.ptl4tv.5",
  "files": {
    "control.py": "826c719788508f48abd23411eacf8b44e204c225fcbe8bc2a4d9b10667739324",
    "gst/libgstghdts.so": "7ffd580966f77188a94229fac2b9b028c2848f39f4ac050546e637e91ece5bf0",
    "gh_dts_native-apply0.ko": "3fe32e07c7cc84be2121c5118f4d36912e6057a03546d153a1031e59afd78427",
    "gh_dts_native-apply1.ko": "dac431f8da07666e8ece36528d7b222ba89b34d877e88661265cb68584713fe5"
  }
};
var FORMATS = [
  { id: 'pcm', label: 'PCM', sad: 1, aliases: ['PCM', 'LPCM'] },
  { id: 'ac3', label: 'Dolby Digital', sad: 2, aliases: ['AC3'] },
  { id: 'eac3', label: 'Dolby Digital Plus', sad: 10, aliases: ['EAC3'] },
  { id: 'mat', label: 'Dolby TrueHD / MAT', sad: 12, aliases: ['TRUEHD', 'MLP'] },
  { id: 'dts', label: 'DTS', sad: 7, aliases: ['DTS'] },
  { id: 'dtshd', label: 'DTS-HD', sad: 11, aliases: ['DTSH'] },
  { id: 'dtsx', label: 'DTS:X', sad: null, aliases: ['DTSX'] }
];

function sectionValues(text) {
  /** @type {Object.<string, any>} */
  var out = { '': {} };
  var section = '';
  String(text || '').split(/\r?\n/).forEach(function (line) {
    var heading = /^\[([^\]]+)\]$/.exec(line.trim());
    if (heading) { section = heading[1]; out[section] = {}; return; }
    var pair = /^([^=]+)=(.*)$/.exec(line);
    if (pair) out[section][pair[1].trim()] = pair[2].trim();
  });
  return out;
}

function colonValues(text) {
  /** @type {Object.<string, string>} */
  var out = {};
  String(text || '').split(/\r?\n/).forEach(function (line) {
    var pair = /^([^:]+):\s*(.+)$/.exec(line);
    if (pair) out[pair[1].trim()] = pair[2].trim();
  });
  return out;
}

function amstDecoderCodec(d) {
  if (!d || d.bStarted !== 'ON') return null;
  var raw = String(d.codec || '').replace(/^(?:LX_)?AUD_CODEC_/i, '');
  if (!raw || /^(UNKNOWN|NONE)$/i.test(raw)) return null;
  return raw;
}

function amstSections(text) {
  /** @type {Object.<string, Object.<string, string>>} */
  var sections = { '': {} };
  var section = '';
  String(text || '').split(/\r?\n/).forEach(function (line) {
    var trimmed = line.trim();
    if (!trimmed) return;
    var pair = /^([^:]+):\s*(.+)$/.exec(trimmed);
    if (pair) { sections[section][pair[1].trim()] = pair[2].trim(); return; }
    if (!/:/.test(trimmed)) { section = trimmed; if (!sections[section]) sections[section] = {}; }
  });
  return sections;
}

// Native PCM can arrive without a count. Only the app converter input
// describes the source here. Its output may be an internal working format.
function appPcmInput() {
  var text = util.readTrimmed('/proc/aaudio/dsp2/dot_registry');
  if (!text) return null;
  var blocks = /subgraph\s+cluster_pcmcvt_\w+\s*\{([\s\S]*?)\n\s*\}/g;
  var found = null;
  var m;
  while ((m = blocks.exec(text)) !== null) {
    var port = /_in0\s+\[label="in0([^"]*)"/.exec(m[1]);
    if (!port || !/from-appsrc=\(int\)1\b/.test(port[1]) || !/\bpassed:[1-9]\d*/.test(port[1])) continue;
    if (found || /(?:es=\(bool\)true|codec=\(str\)\w)/.test(port[1])) return null;
    var channels = /\s+channels=\(int\)(\d+)/.exec(port[1]);
    var rate = /\s+rate=\(int\)(\d+)/.exec(port[1]);
    if (!channels || !validChannels(channels[1]) || !rate || !normaliseRate(rate[1])) return null;
    found = { channels: validChannels(channels[1]), sampleRate: normaliseRate(rate[1]) };
  }
  return found;
}

function readAdecs() {
  return [0, 1].map(function (n) { return sectionValues(util.readTrimmed('/proc/lgtv-driver/audio/adec.p' + n))['']; });
}

function hdmiDecoding(adecs) {
  return adecs.some(function (a) { return a.Start === '1' && /^HDMI(?:_PORT)?\d/.test(a.Connect || ''); });
}

/*
 * An app can send TrueHD as MAT while audiod still names what the app declared
 * when it opened the pipeline: eac3 or pcm (Plyn on a G3, webOS 11.2). The
 * compressed stream's entry to the renderer has the format really sent. The
 * bypass and gain blocks after it outlive the app, so they are not read. Its
 * channels and rate are the carrier's, and its atmos flag is only the app's word.
 * Not read while HDMI plays: it takes about 23 ms on a C2.
 *
 * Reading it holds up the sound: read every two seconds while an app played
 * DD+ over eARC, each read made a frame late, and once 200 ms had built up the
 * TV dropped sound to catch up (a G6, webOS 11.2, #2891). So it is read once
 * for a stream, and the answer kept until audiod names another or none. A
 * stream that has only just started may have passed nothing yet, so it is read
 * again then, a few times at most.
 */
var MAT_READS = 3;
var matStream = { key: '', reads: 0, known: false, mat: false };

function appSendsMat(reply) {
  var list = reply && reply.returnValue !== false && reply.audioSignalExist !== false && reply.audioInputProperty;
  var declared = Array.isArray(list) && list.length === 1 && list[0] ? String(list[0].codec).trim().toLowerCase() : '';
  if ((declared !== 'eac3' && declared !== 'pcm') || hdmiDecoding(readAdecs())) {
    matStream.key = '';
    return false;
  }
  var key = [declared, list[0].channels, list[0].samplingRate, list[0].immersive].join(' ');
  if (matStream.key !== key) matStream = { key: key, reads: 0, known: false, mat: false };
  if (!matStream.known && matStream.reads < MAT_READS) {
    matStream.reads++;
    var sent = appRendererFormat();
    if (sent) {
      matStream.known = true;
      matStream.mat = sent === 'mat';
    }
  }
  return matStream.mat;
}

// What an app's compressed stream enters the renderer as: 'mat', 'other', or
// '' where none has passed anything.
function appRendererFormat() {
  var text = util.readTrimmed('/proc/aaudio/dsp2/dot_registry');
  if (!text) return '';
  var ports = /\bgluepr_\w+_out0\s+\[label="out0([^"]*)"/g;
  var found = '';
  var m;
  while ((m = ports.exec(text)) !== null) {
    if (!/\bes=\(bool\)true/.test(m[1]) || !/from-appsrc=\(int\)1\b/.test(m[1]) || !/\bpassed:[1-9]\d*/.test(m[1])) continue;
    if (!/\bcodec=\(str\)mat\b/.test(m[1])) return 'other';
    found = 'mat';
  }
  return found;
}

function normaliseRate(raw) {
  var rate = Number(raw);
  return rate > 0 ? (rate < 1000 ? rate * 1000 : rate) : 0;
}

function validChannels(raw) {
  var n = parseInt(raw, 10);
  return n >= 1 && n <= 16 ? n : 0;
}

// Realtek on webOS 5 reports a layout (5.1), other HDMI decoders a count (6).
function hdmiSourceChannels(raw) {
  var match = /^(\d+)(?:\.([01]))?$/.exec(String(raw));
  if (!match || !Number(match[1])) return 0;
  return validChannels(Number(match[1]) + Number(match[2] || 0));
}

function wholeMs(raw) {
  var s = String(raw == null ? '' : raw).trim();
  return /^\d+$/.test(s) ? parseInt(s, 10) : 0;
}

// webOS 4 (M16+) lacks getAudioInputProperty and /proc/lgtv-driver/audio,
// exposing the active DSP decoder and renderer state under /proc/lg/amst0 instead.
function amstAudioInput() {
  var sections = amstSections(util.readTrimmed('/proc/lg/amst0/status'));
  var status = sections[''];
  var none = { readable: false, input: null, codecRaw: null, channels: 0, sections: sections, renDelayMs: 0 };
  if (!Object.keys(status).length) return none;
  none.readable = true;
  var main = /^[01]$/.test(status['Main Decoder'] || '') ? Number(status['Main Decoder']) : -1;
  // Reading an inactive decN or renN slot triggers AUDIO_GetDevInfo errors in dmesg on M16P.
  if (main < 0) return none;
  var dec = colonValues(util.readTrimmed('/proc/lg/amst0/dec' + main + '/status'));
  var ren = colonValues(util.readTrimmed('/proc/lg/amst0/ren' + main + '/status'));
  var renDelayMs = ren.bStarted === 'ON' ? wholeMs(ren.delay) : 0;
  var codec = amstDecoderCodec(dec);
  var codecInfo = codec ? names.audioCodec(codec) : null;
  if (codecInfo) {
    var sampleRate = normaliseRate(dec.samplingFreq);
    var input = { codec: codecInfo.display };
    if (sampleRate > 0) input.sampleRate = sampleRate;
    /*
     * For HDMI, channels is the source's count (2 for stereo PCM on HDMI 2).
     * For the TV's own apps (AUD_INPUT_SYSTEM) it is the DSP's working format:
     * 8 channels at 32 bits for a stereo AAC radio stream, on dec1 and ren1
     * alike, so it says nothing about the stream. avgBitRate is not used
     * either: it read a steady 128000 for a stream that a C2 measured at
     * 320 kbps, while the B8's Wi-Fi took in about 450 kbps.
     */
    var fromHdmi = /^AUD_INPUT_HDMI/i.test(dec.input || '');
    return { readable: true, input: input, codecRaw: codec.toLowerCase(),
      channels: fromHdmi ? validChannels(dec.channels) : 0,
      sections: sections, renDelayMs: renDelayMs };
  }
  var renRate = normaliseRate(ren.samplingFreq);
  if (ren.bStarted === 'ON' && ren.bSetMainRen === '1' && renRate > 0 && /^AUD_INPUT_HDMI/i.test(ren.input || '')) {
    return { readable: true, input: { codec: 'PCM', sampleRate: renRate }, codecRaw: 'pcm',
      channels: validChannels(ren.channels), sections: sections, renDelayMs: renDelayMs };
  }
  return none;
}

var lastAaudioBitrate = null;

// Minimum decoded PCM bytes needed from /proc/aaudio/dsp0/dot_registry (~43 ms
// at 8 ch x 32-bit x 48 kHz) before computing an in0/out0 bitrate ratio.
var AAUDIO_MIN_OUT_BYTES = 65536;

// webOS 9+ (O22/C2) exposes the active DSP decoder graph under
// /proc/aaudio/dsp0/dot_registry. LG's getAudioInputProperty returns "(null)"
// for some media pipelines (such as HLS/MSE streams in Glasshouse Home) even
// while the DSP is actively decoding AAC/AC3/etc. The same dec_* cluster also
// exposes per-read compressed (in0) and decoded PCM (out0) byte counts, from
// which the live compressed bitrate follows without a timer.
function aaudioDecoderInput(withBitrate, registry) {
  var text = registry === undefined ? util.readTrimmed('/proc/aaudio/dsp0/dot_registry') : registry;
  if (!text) { if (withBitrate) lastAaudioBitrate = null; return null; }
  var clusterRe = /subgraph\s+cluster_(dec_[a-z0-9_]+)\s*\{([\s\S]*?)\n\s*\}/gi;
  var cm;
  while ((cm = clusterRe.exec(text)) !== null) {
    var body = cm[2];
    var idMatch = /label="([^"]+)"/.exec(body);
    var clusterId = idMatch ? idMatch[1] : cm[1];
    var codecMatch = /\[label="([^"]*codec=\(str\)([A-Za-z0-9_+-]+)[^"]*)"/.exec(body);
    var rawCodec = codecMatch ? codecMatch[2] : '';
    var info = rawCodec ? names.audioCodec(rawCodec) : null;
    if (!info) continue;
    var srcLabel = codecMatch[1];
    // These decoders put the codec on a working or encoded output. Only
    // the input port can supply the source count from their graphs.
    var channelLabel = srcLabel;
    if (/^dec_(ddp|dtsx)_/i.test(cm[1])) {
      var inPort = /_in0\s+\[label="in0([^"]*)"/.exec(body);
      channelLabel = inPort ? inPort[1] : '';
    }
    var chMatch = /(?:^|[\s,]|\\l)channels=\(int\)(\d+)/.exec(channelLabel);
    var rateMatch = /rate=\(int\)(\d+)/.exec(srcLabel);
    var sampleRate = rateMatch ? normaliseRate(rateMatch[1]) : 0;
    var input = { codec: info.display };
    if (sampleRate > 0) input.sampleRate = sampleRate;
    var bitrateKbps = 0;
    /*
     * PCM has no bitrate of its own to estimate: the ratio gives the DSP's
     * 32-bit working format (3.1 Mbps for stereo at 48 kHz on a C2, webOS
     * 9.2.2), the same for silence as for sound, and a computer on HDMI sends
     * PCM even when nothing plays.
     */
    if (withBitrate && info.display === 'PCM') lastAaudioBitrate = null;
    else if (withBitrate) {
      var inMatch = /_in0\s+\[label="in0[\s\S]*?passed:(\d+)/.exec(body);
      var outMatch = /_out0\s+\[label="out0([\s\S]*?)"/.exec(body);
      if (inMatch && outMatch) {
        var inBytes = parseInt(inMatch[1], 10);
        var outLabel = outMatch[1];
        var outPassed = /passed:(\d+)/.exec(outLabel);
        var outCh = /channels=\(int\)(\d+)/.exec(outLabel);
        var outBits = /bits-per-sample=\(int\)(\d+)/.exec(outLabel);
        var outRate = /rate=\(int\)(\d+)/.exec(outLabel);
        var outBytes = outPassed ? parseInt(outPassed[1], 10) : 0;
        var chN = outCh ? parseInt(outCh[1], 10) : 0;
        var bitsN = outBits ? parseInt(outBits[1], 10) : 0;
        var rateN = outRate ? parseInt(outRate[1], 10) : 0;
        if (inBytes > 0 && outBytes >= AAUDIO_MIN_OUT_BYTES && chN > 0 && bitsN > 0 && rateN > 0) {
          var kbps = Math.round((inBytes / outBytes) * chN * bitsN * rateN / 1000);
          if (kbps >= 8 && kbps <= 25000) {
            bitrateKbps = kbps;
            lastAaudioBitrate = { id: clusterId, kbps: kbps };
          }
        } else if (lastAaudioBitrate && lastAaudioBitrate.id === clusterId) {
          // Reading dot_registry resets passed; keep last valid reading for the
          // same decoder instance across back-to-back reads.
          bitrateKbps = lastAaudioBitrate.kbps;
        }
      }
    }
    return {
      input: input,
      codecRaw: rawCodec.toLowerCase(),
      channels: chMatch ? validChannels(chMatch[1]) : 0,
      bitrateKbps: bitrateKbps
    };
  }
  if (withBitrate) lastAaudioBitrate = null;
  var re = /\[label="([^"]*codec=\(str\)([A-Za-z0-9_+-]+)[^"]*)"/g;
  var match;
  while ((match = re.exec(text)) !== null) {
    var label = match[1];
    var fallbackCodec = match[2];
    var fallbackInfo = names.audioCodec(fallbackCodec);
    if (!fallbackInfo) continue;
    var fCh = /channels=\(int\)(\d+)/.exec(label);
    var fRate = /rate=\(int\)(\d+)/.exec(label);
    var fSampleRate = fRate ? normaliseRate(fRate[1]) : 0;
    var fInput = { codec: fallbackInfo.display };
    if (fSampleRate > 0) fInput.sampleRate = fSampleRate;
    return {
      input: fInput,
      codecRaw: fallbackCodec.toLowerCase(),
      channels: fCh ? validChannels(fCh[1]) : 0,
      bitrateKbps: 0
    };
  }
  return null;
}

/*
 * webOS 6 (a C1) has the same decoder graph, but no port names a codec. A
 * decoder that data is passing through still shows that sound is playing.
 * dec_ddp takes both Dolby Digital and Dolby Digital Plus, so it is named only
 * where its output is marked atmos, which Dolby Digital does not carry.
 * dec_opus (YouTube) takes only Opus. The 8 channels on out0 are the decoder's
 * working width, not the source's. A decoder is unloaded when its app is left,
 * so one that is loaded with nothing passing through is an app that is silent.
 *
 * Reading the graph resets passed, so a decoder that has just been read is
 * taken as still playing for a moment.
 */
var UNNAMED_HOLD_MS = 3000;
var lastUnnamed = { id: '', at: 0, found: null };

function unnamedDecoder(text) {
  var clusterRe = /subgraph\s+cluster_(dec_[a-z0-9_]+)\s*\{([\s\S]*?)\n\s*\}/gi;
  var now = Date.now();
  var idle = null;
  var cm;
  while ((cm = clusterRe.exec(text || '')) !== null) {
    var inMatch = /_in0\s+\[label="in0[^"]*?passed:(\d+)/.exec(cm[2]);
    var inBytes = inMatch ? Number(inMatch[1]) : 0;
    if (!inBytes) {
      if (lastUnnamed.id === cm[1] && now >= lastUnnamed.at && now - lastUnnamed.at < UNNAMED_HOLD_MS) idle = lastUnnamed.found;
      else if (!idle) idle = { playing: false, input: null, bitrateKbps: 0 };
      continue;
    }
    var out = /_out0\s+\[label="out0([^"]*)"/.exec(cm[2]);
    var label = out ? out[1] : '';
    var found = { playing: true, input: null, bitrateKbps: 0 };
    var atmos = /^dec_ddp_/i.test(cm[1]) && /\batmos=\(bool\)true/.test(label);
    if (atmos || /^dec_opus_/i.test(cm[1])) {
      var number = function (re) { var m = re.exec(label); return m ? Number(m[1]) : 0; };
      var rate = number(/\brate=\(int\)(\d+)/);
      var outBytes = number(/passed:(\d+)/);
      found.input = { codec: names.audioCodec(atmos ? 'eac3' : 'opus').display };
      if (atmos) found.input.immersive = names.audioImmersive('atmos').display;
      if (rate) found.input.sampleRate = rate;
      if (outBytes >= AAUDIO_MIN_OUT_BYTES) {
        found.bitrateKbps = Math.round(inBytes / outBytes * number(/channels=\(int\)(\d+)/) *
          number(/bits-per-sample=\(int\)(\d+)/) * rate / 1000);
      }
    }
    lastUnnamed = { id: cm[1], at: now, found: found };
    return found;
  }
  return idle;
}

/*
 * The audio delay the TV adds to the sound output, where it says so. Only the
 * B8's /proc/lg/amst0 is read: there AV sync bypass took the Headphone Delay
 * from 35 to 0 ms and the main renderer's delay from 10 to 0 ms (TV-RESEARCH.md),
 * so both are the TV's own delay. It is not the whole latency: the picture's
 * processing and a receiver's own delay are not in it. Only the TV speakers
 * and headphones were measured; other outputs report nothing here.
 */
function tvAudioDelay(settings, amst, hasLiveInput) {
  var name = ({ tv_speaker: 'Speaker', headphone: 'Headphone' })[settings && settings.soundOutput];
  if (!name || !amst || !amst.readable) return null;
  // The file lists Speaker, Headphone and Spdif as headings, each with its
  // own Delay line, which AV sync adjustment raises (5 added 100 ms).
  var own = amst.sections[name] && amst.sections[name].Delay;
  if (own === undefined) return null;
  var ms = wholeMs(own) + (hasLiveInput ? amst.renDelayMs : 0);
  return ms > 0 ? ms : null;
}

// The CTA-861 speaker allocations (Audio InfoFrame byte 4) drawn here, as
// the speakers each one uses. CTA's rear pair of a 5.1 is drawn at the sides.
var SPEAKER_ALLOCATIONS = {
  0x00: ['FL', 'FR'],
  0x01: ['FL', 'FR', 'LFE'],
  0x02: ['FL', 'FC', 'FR'],
  0x03: ['FL', 'FC', 'FR', 'LFE'],
  0x08: ['FL', 'FR', 'SL', 'SR'],
  0x09: ['FL', 'FR', 'LFE', 'SL', 'SR'],
  0x0a: ['FL', 'FC', 'FR', 'SL', 'SR'],
  0x0b: ['FL', 'FC', 'FR', 'LFE', 'SL', 'SR'],
  0x10: ['FL', 'FR', 'SL', 'SR', 'RL', 'RR'],
  0x11: ['FL', 'FR', 'LFE', 'SL', 'SR', 'RL', 'RR'],
  0x12: ['FL', 'FC', 'FR', 'SL', 'SR', 'RL', 'RR'],
  0x13: ['FL', 'FC', 'FR', 'LFE', 'SL', 'SR', 'RL', 'RR']
};

// SAD strings can include CTA's audio-block header, or be bare triplets.
function sads(text) {
  if (typeof text !== 'string' || !/^[\da-f\s,:]+$/i.test(text)) return null;
  var hex = text.replace(/[\s,:]/g, '');
  if (!hex.length || hex.length % 2) return null;
  var bytes = [];
  for (var i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  if ((bytes[0] >> 5) === 1 && (bytes[0] & 31) === bytes.length - 1) bytes.shift();
  if (!bytes.length || bytes.length % 3) return null;
  var out = {};
  for (i = 0; i < bytes.length; i += 3) {
    var code = (bytes[i] >> 3) & 15;
    if (!code) return null;
    out[code] = Math.max(out[code] || 0, (bytes[i] & 7) + 1);
    // Reverse engineering, see:
    // https://www.avsforum.com/threads/lg-c9-earc-info-thread.3072900/post-61795538
    if (code === 11 && (bytes[i + 2] & 2)) out.dtsx = 1;
  }
  return out;
}

function currentInputPort(reply) {
  var dimension = reply && reply.returnValue !== false && reply.dimension || {};
  var input = /^hdmi([1-9])$/.exec(String(dimension.audioInput || '')) ||
    /^hdmi([1-9])$/.exec(String(dimension.input || ''));
  return input ? Number(input[1]) : null;
}

function edidSads(bytes) {
  if (!Array.isArray(bytes) || bytes.length < 128 || bytes.length % 128 ||
      bytes.some(function (n) { return typeof n !== 'number' || n !== Math.floor(n) || n < 0 || n > 255; }) ||
      bytes.slice(0, 8).join(',') !== '0,255,255,255,255,255,255,0') return null;
  var count = bytes[126] + 1;
  if (bytes.length < count * 128) return null;
  for (var block = 0; block < count; block++) {
    var sum = 0;
    for (var offset = block * 128; offset < (block + 1) * 128; offset++) sum += bytes[offset];
    if (sum % 256) return null;
  }
  var formats = {}, found = false;
  for (var n = 1; n < count; n++) {
    var at = n * 128;
    if (bytes[at] !== 2) continue;
    var end = bytes[at + 2] || 4;
    if (end < 4 || end > 127) return null;
    found = true;
    if (bytes[at + 3] & 64) formats[1] = 2;
    for (var pos = 4; pos < end;) {
      var head = bytes[at + pos++], len = head & 31;
      if (pos + len > end) return null;
      if (head >> 5 === 1) {
        if (!len || len % 3) return null;
        for (var j = pos; j < pos + len; j += 3) {
          var code = (bytes[at + j] >> 3) & 15;
          if (code) formats[code] = Math.max(formats[code] || 0, (bytes[at + j] & 7) + 1);
          // Reverse engineering, see:
          // https://www.avsforum.com/threads/lg-c9-earc-info-thread.3072900/post-61795538
          if (code === 11 && (bytes[at + j + 2] & 2)) formats.dtsx = 1;
        }
      }
      pos += len;
    }
  }
  return found ? formats : null;
}

function inputSads(port, map) {
  if (!port || !map || typeof map[port] !== 'number') return null;
  var bytes = [];
  var raw = util.readTrimmed('/proc/lg/hdmi20/port' + map[port] + '/edid');
  if (raw) {
    raw.split(/\r?\n/).forEach(function (line) {
      var row = /^\[0x[\da-f]+\]\s*\|((?:\s*\[0x[\da-f]{2}\]){16})\s*$/i.exec(line);
      if (row) (row[1].match(/\[0x[\da-f]{2}\]/ig) || []).forEach(function (value) { bytes.push(parseInt(value.slice(3, -1), 16)); });
    });
  } else {
    var status = util.readTrimmed('/proc/lgtv-driver/hdmi_status/hdmi.p' + map[port]);
    if (status) {
      var inBlock = false;
      status.split(/\r?\n/).forEach(function (line) {
        if (/^\s*edid_data_block\d+\s*:\s*$/.test(line)) { inBlock = true; return; }
        if (!inBlock) return;
        if (!/^\s*0x[\da-f]{2}(?:\s*,\s*0x[\da-f]{2})*\s*,?\s*$/i.test(line)) { inBlock = false; return; }
        (line.match(/0x[\da-f]{2}/ig) || []).forEach(function (value) { bytes.push(parseInt(value, 16)); });
      });
    }
  }
  for (var n = 0; n <= bytes.length - 128; n++) {
    if (bytes.slice(n, n + 8).join(',') === '0,255,255,255,255,255,255,0') return edidSads(bytes.slice(n));
  }
  return null;
}

function nativeInputSads(reply) {
  var data = reply && reply.returnValue === true && reply.edidData;
  return data && data.length === 256 && Array.isArray(data.data) && data.data.length === data.length
    ? edidSads(data.data) : null;
}

function stableHdmiStatus(port, map) {
  if (!port || !map || typeof map[port] !== 'number') return null;
  var raw = util.readTrimmed('/proc/lg/hdmi20/port' + map[port] + '/status');
  if (!raw || !/^connected:\s*on\s*$/m.test(raw) || !/^timing-invalid:\s*no\b/m.test(raw)) return null;
  var stable = /^stable_cnt:\s*(\d+)/m.exec(raw);
  if (!stable || Number(stable[1]) < 1) return null;
  return raw;
}

function hdmiChannelInfo(port, map) {
  var raw = stableHdmiStatus(port, map);
  if (!raw) return null;
  function field(name, max) {
    var match = new RegExp('^' + name + ':\\s*0x([0-9a-f]+)\\s', 'mi').exec(raw);
    var value = match ? parseInt(match[1], 16) : null;
    return value !== null && value <= max ? value : null;
  }
  // Zero means "refer to stream", not stereo or a known sample rate. An
  // InfoFrame can survive a pause, so this is metadata, not playback proof.
  var count = field('AIF-CC2-0', 7);
  if (!count) return null;
  var rate = field('AIF-SF2-0', 7);
  return { channels: count + 1, channelAllocation: field('AIF-CA7-0', 255),
    sampleRate: [null, 32000, 44100, 48000, 88200, 96000, 176400, 192000][rate || 0] };
}

// On the C9 the module list names the decoder but supplies no edges.
// Only consider one HDMI input and one decoder, both running on a stable
// HBR stream. The module suffix changes when the decoder is recreated.
function matSample() {
  var graph = util.readTrimmed('/proc/aaudio/dot_module_connection') || '';
  var inputs = graph.match(/label="HDMI_IN_[^"]+"/g) || [];
  var decoders = graph.match(/label="DEC_[^"]+"/g) || [];
  if (inputs.length !== 1 || decoders.length !== 1 || !/^label="HDMI_IN_0_[\da-f]+"$/i.test(inputs[0])) return null;
  var slot = /^label="DEC_([0-3])_[\da-f]+"$/i.exec(decoders[0]);
  if (!slot) return null;
  function field(text, key) {
    var m = new RegExp('^=\\s*' + key + '\\s*:\\s*(\\d+)\\s*$', 'm').exec(text);
    return m ? Number(m[1]) : null;
  }
  var h = util.readTrimmed('/proc/aaudio/module/HDMI_IN_0/status') || '';
  var rx = field(h, 'Hdmi Port No\\.');
  if (rx === null || rx > 3 || field(h, 'State') !== 2 ||
      field(h, 'Hdmi mode') !== 4 || field(h, 'ES data type') !== 22) return null;
  var d = util.readTrimmed('/proc/aaudio/module/DEC_' + slot[1] + '/status') || '';
  if (!/MATDEC INFO/.test(d) || field(d, 'State') !== 2) return null;
  var truehd = field(d, 'ES Info : DTHD \\([^)]*\\)');
  var atmos = field(d, 'ES Info : ATMOS \\([^)]*\\)');
  var rate = field(d, 'ES Info : Sampling Rate');
  var outputs = field(d, 'ES Info : Output Channel');
  var count = field(d, 'DECInfo : Decoding Count');
  if (truehd === null || truehd > 1 || atmos === null || atmos > 1 || count === null ||
      !(outputs > 0 && outputs <= 8) || !(rate >= 32000 && rate <= 192000)) return null;
  return { id: inputs[0] + decoders[0], rx: rx, truehd: truehd, atmos: atmos,
    rate: rate, outputs: outputs, count: count };
}

// A decoder can retain the last track after playback stops. Only delay a
// snapshot that would otherwise be unknown and has a matching candidate.
function withMatInput(replies, result, cb) {
  var port = currentInputPort(replies.settings);
  var live = result.live;
  if (live.input || !port || !receiverMap || (replies.input && replies.input.audioSignalExist === false)) return cb(result);
  var first = matSample();
  if (!first) return cb(result);
  function check(map) {
    if (!map || map[port] !== first.rx || !stableHdmiStatus(port, map)) return cb(result);
    scheduleMatCheck(function () {
      var last = matSample();
      if (last && last.id === first.id && last.rx === first.rx && last.count > first.count &&
          last.truehd === first.truehd && last.atmos === first.atmos && last.rate === first.rate &&
          last.outputs === first.outputs && stableHdmiStatus(port, map)) {
        live.input = { codec: last.truehd ? 'Dolby TrueHD' : 'Dolby MAT',
          immersive: last.atmos ? 'Dolby Atmos' : null, sampleRate: last.rate };
        live.inputReadable = true;
        live.inputActive = false;
        // Neither the HBR carrier count nor MAT's internal inputs or
        // decoded outputs establish the original track's channel count.
        live.signal = { decoderOutputChannels: last.outputs };
      }
      cb(result);
    }, 200);
  }
  if (replies.receiverMap) check(replies.receiverMap);
  else receiverMap(check);
}

function formatId(raw) {
  var key = String(raw || '').toLowerCase().replace(/[^a-z0-9+]/g, '');
  return ({ pcm: 'pcm', lpcm: 'pcm', ac3: 'ac3', dd: 'ac3', dolbydigital: 'ac3',
    eac3: 'eac3', ddp: 'eac3', 'dd+': 'eac3', dolbydigitalplus: 'eac3',
    mat: 'mat', mat2pcm: 'mat', truehd: 'mat', dolbytruehd: 'mat', mlp: 'mat',
    dts: 'dts', dtsh: 'dtshd', dtshd: 'dtshd', dtshdma: 'dtshd',
    dtsx: 'dtsx', dtsxp1: 'dtsx' })[key] || null;
}

function records(value) {
  return Array.isArray(value) ? value.filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); }) : [];
}

// EIM can identify the CEC audio device even on webOS 4, where the newer
// ARC capability service is absent. Detection does not prove a negotiated link.
function detectedReceiver(reply) {
  if (!reply || reply.returnValue !== true || reply.arcDevice !== true) return null;
  var candidates = [];
  var allDevs = records(reply.devices);
  allDevs.forEach(function (d) {
    var port = Number(d.port);
    if (port < 1 || port > 4 || port !== Math.floor(port) || d.id !== 'HDMI_' + port ||
        d.connected === false || d.hdmiPlugIn === false) return;
    var devices = records(d.subList).filter(function (device) {
      return device.id === 'SIMPLINK' && device.cecpDevType === 5 &&
        (device.portId === undefined || Number(device.portId) === port);
    });
    if (devices.length === 1) candidates.push({ port: port,
      name: typeof devices[0].osdName === 'string' && devices[0].osdName ? devices[0].osdName : null });
  });
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) return null;
  // webOS 4 (e.g. B8) omits connected/hdmiPlugIn and leaves subList empty while
  // still reporting top-level arcDevice: true.
  var hasLinkOrSub = allDevs.some(function (d) {
    return typeof d.connected === 'boolean' || records(d.subList).length > 0;
  });
  return hasLinkOrSub ? null : { port: null, name: null };
}

function inspectDts(cb) {
  if (decoderAt && Date.now() - decoderAt < 300000) return cb(decoderCache);
  if (decoderWaiters) { decoderWaiters.push(cb); return; }
  if (!util.existsQuiet('/usr/bin/gst-inspect-1.0')) return cb(null);
  decoderWaiters = [cb];
  children.launch(function () {
    child.execFile('/usr/bin/gst-inspect-1.0', ['dts_audiodec'], { timeout: 3000, maxBuffer: 131072 }, function (err, stdout) {
      // A registered DTS-L-only element is not evidence of a DTS-core decoder.
      var sink = /SINK template:[\s\S]*?(?=Element has|SRC template:|Pads:)/.exec(String(stdout || ''));
      decoderCache = err ? null : !!(sink && /audio\/x-dts(?:\s|$)/m.test(sink[0]));
      decoderAt = Date.now();
      var list = decoderWaiters;
      decoderWaiters = null;
      list.forEach(function (next) { next(decoderCache); });
    });
  });
}

function helperFiles() {
  if (!util.existsQuiet(BASE + 'control.sh')) return { installed: false, verified: false };
  try {
    var manifest = util.readJson(BASE + 'manifest.json', {});
    if (manifest.target !== PROFILE.model + ' ' + PROFILE.firmware || manifest.kernel !== PROFILE.kernel ||
        manifest.input !== 'HDMI3' || manifest.output !== 'eARC') return { installed: true, verified: false };
    for (var file in PROFILE.files) {
      var hash = crypto.createHash('sha256').update(fs.readFileSync(BASE + file)).digest('hex');
      if (hash !== PROFILE.files[file]) return { installed: true, verified: false };
    }
    // enable invokes the installed boot hook, not the copy inside the payload.
    var boot = crypto.createHash('sha256').update(fs.readFileSync('/var/lib/webosbrew/init.d/90-lg-dts-core')).digest('hex');
    return { installed: true, verified: boot === PROFILE.files['90-lg-dts-core'] };
  } catch (e) { return { installed: true, verified: false }; }
}

function nativeStreamStatus() {
  var stream = util.readJson(NATIVE_BASE + 'last-stream.json', null);
  if (!stream || stream.active !== true || stream.carrierWordRate !== 768000 ||
      stream.sampleRate !== 192000 || stream.channels !== 8) return null;
  var counts = ['hdFrames', 'coreOnlyFrames', 'silentFrames', 'droppedPartialFrames'];
  for (var index = 0; index < counts.length; index++) {
    var value = stream[counts[index]];
    if (typeof value !== 'number' || !isFinite(value) || value < 0 || Math.floor(value) !== value) return null;
  }
  return { hdFrames: stream.hdFrames, coreOnlyFrames: stream.coreOnlyFrames,
    silentFrames: stream.silentFrames, droppedPartialFrames: stream.droppedPartialFrames,
    lastPayload: /^(dtshd|core|silence)$/.test(stream.lastPayload) ? stream.lastPayload : null,
    reason: typeof stream.reason === 'string' ? stream.reason : null };
}

function nativeHelperStatus(identity, cb) {
  var installed = util.existsQuiet(NATIVE_BASE + 'manifest.json');
  var verified = installed;
  var matched = identity.model === NATIVE_PROFILE.model && identity.firmware === NATIVE_PROFILE.firmware && identity.kernel === NATIVE_PROFILE.kernel;
  Object.keys(NATIVE_PROFILE.files).forEach(function (name) {
    try {
      if (crypto.createHash('sha256').update(fs.readFileSync(NATIVE_BASE + name)).digest('hex') !== NATIVE_PROFILE.files[name]) verified = false;
    } catch (e) { verified = false; }
  });
  var enabled = util.existsQuiet(NATIVE_BASE + 'enabled');
  var hdSelected = util.readTrimmed(NATIVE_BASE + 'hd-rate') === '768000';
  var rankReady = false;
  try {
    var stagedRank = fs.statSync(NATIVE_BASE + 'gstcool-native.conf');
    var liveRank = fs.statSync('/etc/gst/gstcool.conf');
    rankReady = stagedRank.dev === liveRank.dev && stagedRank.ino === liveRank.ino;
  } catch (e) {}
  var residue = rankReady || util.existsQuiet('/sys/module/gh_dts_native') ||
    util.existsQuiet('/run/systemd/system/umediaserver.service.d/90-glasshouse-dts.conf') ||
    util.existsQuiet(NATIVE_BASE + 'config-original.json');
  var result = { available: matched && verified, installed: installed, verified: verified,
    enabled: enabled, running: false, active: false, busy: changing, canDisable: verified && (enabled || residue),
    needsRestore: !enabled && residue,
    // Shown only on the qualified TV, or where the package has been installed
    // or left something to undo; every other TV has no forwarding section.
    offered: matched || installed || enabled || residue,
    backend: 'native-apps', input: null, transport: 'eARC', mode: hdSelected ? 'hd' : 'core',
    format: hdSelected ? 'DTS-HD HBR 192 kHz' : 'DTS core 48 kHz',
    hdCarrierActive: false, hdReady: false, hdPayloadActive: false, stream: null, lastError: null,
    profile: NATIVE_PROFILE.model + ' / ' + NATIVE_PROFILE.firmware,
    reason: !matched ? msg('srv.audio.override.incompatible', 'No DTS forwarding profile has been validated for this TV and firmware.')
      : !installed ? msg('srv.audio.override.nativeMissing', 'Install the matching native DTS forwarding package before enabling it.')
        : !verified ? msg('srv.audio.override.unverified', 'The installed DTS helper does not match the pinned, checked package.') : null };
  if (!verified || !enabled) return cb(result);
  // control.py (start) and the forwarder (acquire, lease) record why a stream's
  // route was refused or lost; the next successful start deletes the record. A
  // refused stream fails in the app, because the forwarder outranks LG's
  // decoder while forwarding is enabled.
  var lastError = util.readJson(NATIVE_BASE + 'last-error.json', null);
  if (lastError && /^(start|acquire|lease)$/.test(lastError.action) && typeof lastError.error === 'string') result.lastError = lastError.error.slice(0, 200);
  children.launch(function () {
    child.execFile('/bin/systemctl', ['is-active', 'umediaserver.service'], { timeout: 3000, maxBuffer: 4096 }, function (err, stdout) {
      var dropin = util.readTrimmed('/run/systemd/system/umediaserver.service.d/90-glasshouse-dts.conf') || '';
      result.running = rankReady && !err && String(stdout || '').trim() === 'active' && dropin.indexOf('Environment=GST_PLUGIN_PATH=' + NATIVE_BASE + 'gst') !== -1;
      var graph = util.readTrimmed('/proc/aaudio/dot_block_connection') || '';
      result.active = result.running && util.readTrimmed('/sys/module/gh_dts_native/parameters/active') === '1' &&
        /renderer_[01]_out100\s*->\s*output_3_in0/.test(graph);
      if (result.active) {
        var activeHd = util.readTrimmed('/sys/module/gh_dts_native/parameters/carrier_rate') === '192000';
        result.hdCarrierActive = activeHd;
        result.format = activeHd ? 'DTS-HD HBR 192 kHz' : 'DTS core 48 kHz';
        result.hdReady = activeHd && util.readTrimmed('/sys/module/gh_dts_native/parameters/hd_ready') === '1';
        result.stream = activeHd ? nativeStreamStatus() : null;
        result.hdPayloadActive = !!(result.hdReady && result.stream && result.stream.hdFrames > 0 &&
          result.stream.coreOnlyFrames === 0 && !result.stream.reason);
      }
      cb(result);
    });
  });
}

function helperStatus(identity, cb) {
  if (identity.model === NATIVE_PROFILE.model || util.existsQuiet(NATIVE_BASE + 'enabled') ||
      util.existsQuiet(NATIVE_BASE + 'config-original.json') || util.existsQuiet('/sys/module/gh_dts_native')) return nativeHelperStatus(identity, cb);
  var files = helperFiles();
  var matched = identity.model === PROFILE.model && identity.firmware === PROFILE.firmware && identity.kernel === PROFILE.kernel;
  var enabled = util.existsQuiet(BASE + 'enabled');
  var reason = !matched ? msg('srv.audio.override.incompatible', 'No DTS forwarding profile has been validated for this TV and firmware.')
    : !files.installed ? msg('srv.audio.override.missing', 'Install the matching lg-g5-dts helper before enabling the experimental override.')
    : !files.verified ? msg('srv.audio.override.unverified', 'The installed DTS helper does not match the pinned, checked package.') : null;
  var result = { available: matched && files.verified, installed: files.installed, verified: files.verified,
    enabled: enabled, running: null, active: null, busy: changing, reason: reason,
    // Not tried through Glasshouse: shown only where it has been installed.
    offered: files.installed || enabled,
    canDisable: enabled && files.verified, profile: PROFILE.model + ' / ' + PROFILE.firmware,
    input: PROFILE.input, transport: 'eARC', revision: PROFILE.revision };
  if (!files.verified) return cb(result);
  children.launch(function () {
    child.execFile('/bin/systemctl', ['is-active', 'lg-dts-core.service'], { timeout: 3000, maxBuffer: 4096 }, function (err, stdout) {
      result.running = String(stdout || '').trim() === 'active';
      var hdmi = sectionValues(util.readTrimmed('/proc/lgtv-driver/audio/hdmi'))[''];
      var adec = sectionValues(util.readTrimmed('/proc/lgtv-driver/audio/adec.p1'))[''];
      var sound = sectionValues(util.readTrimmed('/proc/lgtv-driver/audio/sndout'));
      var graph = util.readTrimmed('/proc/aaudio/dot_block_connection') || '';
      result.active = result.running && /^(Y|1)$/i.test(util.readTrimmed('/sys/module/dts_core_route/parameters/enable') || '') &&
        hdmi.AudioData === '1' && /^(DTS|DTS_HD)$/.test(hdmi.Codec || '') &&
        adec.Start === '1' && adec.Connect === 'HDMI_PORT2' && sound.EARC && sound.EARC.EArcOnOff === 'On' &&
        /renderer_1_out100\s*->\s*mixer_0_in100/.test(graph) && /mixer_0_out100\s*->\s*output_3_in0/.test(graph);
      result.active = !!result.active;
      result.canDisable = files.verified && (enabled || result.running);
      cb(result);
    });
  });
}

function soundTestAvailable() {
  return util.existsQuiet('/usr/palm/applications/com.webos.app.customersupport');
}

/*
 * Whether DTS Enabler (dts_restore_plus) is installed and has run since the TV
 * started (#3082). Its files say that and no more: not that DTS plays, so the
 * dashboard says installed, and what HDMI advertises is left as the TV gives it.
 */
function dtsEnablerInstalled() {
  var dir = '/var/lib/webosbrew/dts_restore';
  var stub = '/var/lib/webosbrew/init.d/restore_dts';
  var disabled = util.existsQuiet(dir + '/disabled');
  var runtimeActive = util.existsQuiet('/run/dts25/home') ||
    util.existsQuiet('/run/dts25/registry.bin') ||
    util.existsQuiet('/sys/module/earc_route');
  var logActive = !disabled && (util.existsQuiet(dir) || util.existsQuiet(stub)) &&
    util.existsQuiet('/tmp/dts_restore.log');
  return !disabled && (runtimeActive || logActive);
}

/** @returns {Object.<string, any>} */
function build(replies, decoder) {
  var cfg = replies.config && replies.config.returnValue !== false && replies.config.configs || {};
  var info = replies.identity && replies.identity.returnValue !== false && replies.identity || {};
  var arc = replies.arc && replies.arc.returnValue !== false ? replies.arc : null;
  var edid = replies.edid && replies.edid.returnValue !== false ? replies.edid : null;
  var port = currentInputPort(replies.settings);
  var hawk2 = cfg['tv.model.hdmiSwitchType'] === 'HAWK2';
  var edids = records(edid && edid.edidInfo);
  var chosen = edids.filter(function (x) { return x.inputType === 'hdmi' && x.port === port; })[0];
  // HAWK2's source-facing EDID belongs to the switch, not the lower HDMI20
  // buffer. Its family name also omits DTS even when its native EDID has it.
  var advertised = hawk2 ? nativeInputSads(replies.nativeEdid) :
    inputSads(port, replies.receiverMap) || (chosen ? sads(chosen.SADs) : null);
  // When no HDMI input is active (for example an internal app), report what
  // every HDMI port's EDID agrees on and leave differing formats unknown.
  var hdmiSads = !port && !hawk2 ? edids.filter(function (x) { return x.inputType === 'hdmi'; })
    .map(function (x) { return sads(x.SADs); }).filter(Boolean) : [];
  function consensusAdvertised(f) {
    if (!hdmiSads.length) return null;
    if (f.id === 'dtsx') {
      return hdmiSads.every(function (p) { return !!p.dtsx; }) ? true : null;
    }
    if (f.sad === null) return null;
    var first = !!hdmiSads[0][f.sad];
    return hdmiSads.every(function (p) { return !!p[f.sad] === first; }) ? first : null;
  }
  var edidType = typeof cfg['tv.model.edidType'] === 'string' ? cfg['tv.model.edidType'] : null;
  var knownType = /^(TrueHD|ac3)(\+dts)?$/.test(edidType || '');
  var receiverFormats = null;
  var receiverComplete = true;
  var details = records(arc && arc.advancedEarcCapability);
  if (arc && Array.isArray(arc.advancedEarcCapability) && details.length !== arc.advancedEarcCapability.length) receiverComplete = false;
  var hdmiMeta = hawk2 ? hdmiChannelInfo(port, replies.receiverMap) : null;
  var active = liveAudio(replies, hdmiMeta, true);
  var arcActive = active.receiver.connected;
  if (arcActive && details.length) {
    receiverFormats = {};
    details.forEach(function (x) {
      var id = formatId(x.audioCodingType);
      if (id) receiverFormats[id] = x.maxChannelNumber || true;
      else receiverComplete = false;
    });
  } else if (arcActive && arc && Array.isArray(arc.earcCapability) && arc.earcCapability.length) {
    receiverFormats = {};
    arc.earcCapability.forEach(function (x) {
      var id = formatId(x);
      if (id) receiverFormats[id] = true;
      else receiverComplete = false;
    });
  }
  if (receiverFormats && !Object.keys(receiverFormats).length) receiverFormats = null;
  var file = util.readJson('/etc/umediaserver/device_codec_capability_config.json', null);
  var declarations = file && Array.isArray(file.audioCodecs) ? records(file.audioCodecs).filter(function (x) { return typeof x.name === 'string' && x.name.length > 0; }) : null;
  var rows = FORMATS.map(function (f) {
    var tv = advertised && f.sad !== null ? !!advertised[f.sad] : null;
    if (f.id === 'dtsx' && advertised && advertised.dtsx) tv = true;
    if (!advertised && hdmiSads.length) tv = consensusAdvertised(f);
    if (tv === null && !hawk2 && !hdmiSads.length && knownType && f.id === 'dts') tv = /\+dts$/.test(edidType);
    if (tv === null && !hawk2 && !hdmiSads.length && knownType && f.id === 'mat') tv = /^TrueHD/.test(edidType);
    var declared = declarations ? declarations.filter(function (x) { return f.aliases.indexOf(String(x.name).toUpperCase()) !== -1; }) : [];
    return { id: f.id, name: f.label, advertised: tv,
      receiver: receiverFormats && receiverFormats[f.id] ? true : receiverFormats && receiverComplete ? false : null,
      playback: declarations ? declared.length > 0 : null,
      playbackChannels: declared.length ? declared[0].channels || null : null };
  });
  var detected = detectedReceiver(replies.devices);
  var arcPort = edid && Number(edid.arcHDMIPort) || (detected ? detected.port : null);
  var devices = records(replies.devices && replies.devices.devices);
  var detectedMatches = !!(detected && (detected.port === null || detected.port === arcPort));
  var receiverName = detectedMatches ? detected.name : null;
  devices.forEach(function (d) {
    if (Number(d.port) !== arcPort) return;
    records(d.subList).forEach(function (s) {
      if (s.id === 'SIMPLINK' && s.cecpDevType === 5 && s.osdName) receiverName = s.osdName;
    });
  });
  return {
    ok: true, capturedAt: Date.now(),
    identity: { model: info.modelName || cfg['tv.model.modelname'] || null,
      firmware: info.firmwareVersion || null, webos: info.sdkVersion || null, kernel: os.release() },
    tv: { edidType: edidType, input: port, dtsDecoder: decoder, dtsEnabler: dtsEnablerInstalled(), formats: rows,
      playbackDeclarations: declarations ? declarations.map(function (x) { return { name: String(x.name), channels: x.channels || null }; }) : null },
    receiver: { name: receiverName, detected: detectedMatches ? true : null,
      connected: arcActive, link: active.receiver.link, port: arcPort,
      formatsKnown: receiverFormats !== null },
    settings: active.settings, outputName: active.outputName, live: active.live,
    soundTestAvailable: soundTestAvailable()
  };
}

// The add-on and the full Audio tab use the same decoder and link evidence.
// Only the dashboard needs the speakers, delay and bitrate history.
function liveAudio(replies, hdmiMeta, full) {
  var sr = replies.settings && replies.settings.returnValue !== false && replies.settings || {};
  var settings = {};
  var categorySettings = sr.settings && typeof sr.settings === 'object' ? sr.settings : {};
  Object.keys(categorySettings).forEach(function (key) { settings[key] = categorySettings[key]; });
  var current = replies.outputSettings && replies.outputSettings.returnValue === true && replies.outputSettings.settings;
  ['soundOutput', 'soundOutputDigital'].forEach(function (key) {
    if (current && typeof current[key] === 'string') settings[key] = current[key];
  });
  var arc = replies.arc && replies.arc.returnValue !== false ? replies.arc : null;
  var arcActive = arc ? /^(e?arc)$/i.test(String(arc.arcActivation || '')) : false;
  var sound = sectionValues(util.readTrimmed('/proc/lgtv-driver/audio/sndout'));
  var hdmi = sectionValues(util.readTrimmed('/proc/lgtv-driver/audio/hdmi'))[''];
  var adecs = readAdecs();
  var audio = replies.input && replies.input.returnValue !== false && replies.input.audioInputProperty;
  var activeRaw = Array.isArray(audio) && audio[0] ? audio[0] : null;
  var activeCodec = activeRaw ? names.audioCodec(activeRaw.codec) : null;
  var activeInput = activeCodec ? activeRaw : null;
  var started = hdmiDecoding(adecs);
  var amst = amstAudioInput();
  // Whether the TV can say what audio comes in at all: newer TVs report
  // getAudioInputProperty, and webOS 4 (B8) exposes DSP decoder state under
  // /proc/lg/amst0. webOS 6 has neither, only /proc/lgtv-driver/audio, whose
  // HDMI file says nothing of an app's sound: silence there is known only
  // while an HDMI input is selected.
  var inputReadable = Array.isArray(audio) || amst.readable ||
    (Object.keys(hdmi).length > 0 && (started || !!currentInputPort(replies.settings)));
  // LG's driver writes SamplingRate in Hz (48000), while Realtek writes kHz (48).
  var rawRate = Number(hdmi.SamplingRate);
  var sampleRate = rawRate > 0 ? (rawRate < 1000 ? rawRate * 1000 : rawRate) : 0;
  var hdmiCodec = !activeInput && started && hdmi.AudioData === '1' && sampleRate > 0 ? names.audioCodec(hdmi.Codec) : null;
  var fromHdmiDriver = !!hdmiCodec;
  var nativePcm = !started && activeCodec &&
    (activeCodec.display === 'RAW' || activeCodec.display === 'PRIVATE-TS-LPCM');
  var pcm = nativePcm && audio.length === 1 && replies.input.audioSignalExist !== false
    ? appPcmInput() : null;
  var appMat = appSendsMat(replies.input);
  var aaudio = null;
  var unnamed = null;
  if (!nativePcm && !hdmiCodec && !appMat) {
    // Read once, as reading the graph resets its byte counts.
    var registry = util.readTrimmed('/proc/aaudio/dsp0/dot_registry');
    aaudio = aaudioDecoderInput(full, registry);
    if (!aaudio && !Array.isArray(audio) && !amst.readable) unnamed = unnamedDecoder(registry);
    if (unnamed && unnamed.input) aaudio = { input: unnamed.input, channels: 0, bitrateKbps: full ? unnamed.bitrateKbps : 0 };
    if (unnamed) inputReadable = true;
  }
  // A stopped HDMI PCM decoder can remain visible after switching to an app or live TV.
  if (aaudio && activeCodec && aaudio.input.codec === 'PCM' && activeCodec.display !== 'PCM') aaudio = null;
  var activeImmersive = activeInput && activeInput.immersive ? names.audioImmersive(activeInput.immersive) : null;
  var liveInput = appMat ? { codec: names.audioCodec('mat').display, immersive: null } :
    pcm ? { codec: 'PCM', immersive: null } : activeInput && activeCodec ? { codec: activeCodec.display,
    immersive: activeImmersive ? activeImmersive.display : null } :
    hdmiCodec ?
      { codec: hdmiCodec.display, sampleRate: sampleRate } :
      aaudio ? aaudio.input : amst.input;
  // An active audio pipeline whose codec audiod reported as "(null)"/"unknown"
  // rather than "none", and no driver/DSP fallback resolved it.
  var rawCodecLower = activeRaw && typeof activeRaw.codec === 'string' ? activeRaw.codec.trim().toLowerCase() : '';
  var inputActive = !liveInput && ((!!unnamed && unnamed.playing) || (!!activeRaw && !!rawCodecLower && rawCodecLower !== 'none'));
  // getARCEDIDInfo.eARC describes EDID policy, not the negotiated link. The
  // G3 returned true there while getARCState and its driver reported ARC.
  var earc = sound.EARC && sound.EARC.EArcOnOff === 'On';
  var link = earc ? 'eARC' : arcActive ? 'ARC' : arc ? 'inactive' : 'unknown';
  // The decoder slot that reported the HDMI audio above, read only when the
  // reading came from it: which port it names is not used, as LG counts
  // HDMI_PORT from 0 and Realtek's HDMI0 was not matched to a port.
  var hdmiAdec = fromHdmiDriver
    ? adecs.filter(function (a) { return a.Start === '1' && /^HDMI(?:_PORT)?\d/.test(a.Connect || ''); })[0] || null : null;
  var signal = null;
  if (liveInput) {
    var sig = {};
    var sigCh = (activeInput && !appMat && validChannels(activeInput.channels)) || (pcm && pcm.channels) ||
      (hdmiAdec && hdmiSourceChannels(hdmiAdec.SrcChannel)) ||
      (aaudio ? aaudio.channels : 0) ||
      (liveInput === amst.input ? amst.channels : 0);
    var sigRate = liveInput.sampleRate || (activeInput && !appMat && normaliseRate(activeInput.samplingRate)) ||
      (pcm && pcm.sampleRate) ||
      (aaudio && aaudio.input.sampleRate) || 0;
    if (sigRate && !liveInput.sampleRate) sig.sampleRate = sigRate;
    if (sigCh) sig.channels = sigCh;
    if (aaudio && aaudio.bitrateKbps > 0) sig.bitrateKbps = aaudio.bitrateKbps;
    // Speakers are drawn only where the source's InfoFrame names them and
    // agrees with the live channel count; a count alone does not say which.
    var speakers = !pcm && hdmiMeta && sigCh === hdmiMeta.channels ? SPEAKER_ALLOCATIONS[hdmiMeta.channelAllocation] : null;
    if (speakers && speakers.length === sigCh) sig.speakers = speakers.slice();
    if (Object.keys(sig).length) signal = sig;
  }
  var tvDelayMs = full ? tvAudioDelay(settings, amst, !!liveInput) : null;
  return {
    ok: true,
    receiver: { connected: arc ? arcActive : null, link: link },
    settings: settings,
    outputName: settings.soundOutput ? names.soundOutput(settings.soundOutput).display : null,
    live: { input: liveInput, inputActive: inputActive, inputReadable: inputReadable, signal: signal, hdmi: hdmiMeta,
      output: liveInput && settings.soundOutput === 'external_arc' && link !== 'inactive' && link !== 'unknown' && sound.ARC && Number(sound.ARC.OutputChannel) > 0 ? sound.ARC.OutputCodec : null,
      tvDelayMs: tvDelayMs }
  };
}

function askLive(ask) {
  // Unsubscribed, a CX (webOS 5.6.2) answers luna-send nothing.
  ask('arc', 'com.webos.service.arccontroller/getARCState', { subscribe: true }, 3000);
  // The whole category, as lgsettings asks: webOS 4.4 answers nothing when a
  // named key it lacks, such as eArcSupport, is in the list.
  ask('settings', 'com.webos.service.settings/getSystemSettings', { category: 'sound' }, 3000);
  // G5 33.31.68 returned auto for the whole category while a named query
  // returned the actual Pass Through setting. A failed named query keeps the
  // category values and dimension metadata used by older TVs.
  ask('outputSettings', 'com.webos.service.settings/getSystemSettings',
    { category: 'sound', keys: ['soundOutput', 'soundOutputDigital'] }, 3000);
  ask('input', 'com.webos.service.audio/tv/getAudioInputProperty', {}, 3000);
}

// A visible add-on can refresh every few seconds. Leave EDID, device
// inventory, decoder discovery and helper verification to the Audio tab.
function now(cb) {
  /** @type {Object.<string, any>} */
  var replies = {};
  var left = 4;
  askLive(function (key, uri, params, ttl) {
    cached(uri, params, ttl, function (r) {
      replies[key] = r;
      if (!--left) withMatInput(replies, liveAudio(replies, null, false), function (r) { cb(summary(r)); });
    });
  });
}

function status(cb, force) {
  /** @type {Object.<string, any>} */
  var replies = {};
  var left = 10;
  var decoder = null;
  function done() {
    if (--left) return;
    var cfg = replies.config && replies.config.returnValue !== false && replies.config.configs || {};
    var port = currentInputPort(replies.settings);
    if (cfg['tv.model.hdmiSwitchType'] === 'HAWK2' && port >= 1 && port <= 4) {
      var params = { inputType: 0, portNumber: port };
      var next = function (reply) { replies.nativeEdid = reply; finish(); };
      if (force) luna('com.webos.service.tv.systemproperty/getEdidData', params, next);
      else cached('com.webos.service.tv.systemproperty/getEdidData', params, 3000, next);
    } else finish();
    function finish() {
      var result = build(replies, decoder);
      helperStatus(result.identity, function (helper) { result.override = helper; withMatInput(replies, result, cb); });
    }
  }
  function ask(key, uri, params, ttl) {
    var next = function (r) { replies[key] = r; done(); };
    if (force) luna(uri, params, next);
    else cached(uri, params, ttl, next);
  }
  ask('config', 'com.webos.service.config/getConfigs', { configNames: ['tv.model.edidType', 'tv.model.modelname', 'tv.model.hdmiSwitchType'] }, 300000);
  ask('identity', 'com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName', 'firmwareVersion', 'sdkVersion'] }, 300000);
  ask('edid', 'com.webos.service.arccontroller/getARCEDIDInfo', {}, 3000);
  ask('devices', 'com.webos.service.eim/getAllInputStatus', {}, 10000);
  askLive(ask);
  inspectDts(function (value) { decoder = value; done(); });
  if (receiverMap) receiverMap(function (map) { replies.receiverMap = map; done(); });
  else done();
}

function setOverride(on, cb) {
  if (typeof on !== 'boolean') return cb({ ok: false, error: msg('srv.audio.override.boolean', 'Enabled must be true or false.') });
  if (changing) return cb({ ok: false, error: msg('srv.audio.override.busy', 'An audio change is still in progress.') });
  changing = true;
  status(function (st) {
    var helper = st.override;
    var error = null;
    if (on && !helper.available) error = helper.reason;
    else if (!on && !helper.canDisable) error = msg('srv.audio.override.notEnabled', 'No verified DTS override is enabled.');
    else if (on && (st.receiver.link !== 'eARC' || st.settings.soundOutput !== 'external_arc' || st.settings.soundOutputDigital !== 'passThrough'))
      error = msg('srv.audio.override.setup', 'Choose HDMI ARC output, enable eARC and select Pass Through before enabling the override.');
    else if (on && helper.backend === 'native-apps' && !st.tv.formats.some(function (f) { return f.id === 'dts' && f.receiver === true; }))
      error = msg('srv.audio.override.nativeReceiver', 'Native DTS forwarding requires a receiver that advertises DTS.');
    else if (on && helper.backend === 'native-apps' && helper.mode === 'hd' &&
      !st.tv.formats.some(function (f) { return f.id === 'dtshd' && f.receiver === true; }))
      error = msg('srv.audio.override.nativeHdReceiver', 'DTS-HD forwarding requires a receiver that advertises DTS-HD.');
    // This pinned watcher can start core and HD sessions. A core-only sink
    // needs a separately qualified core-only helper, not this combined one.
    else if (on && helper.backend !== 'native-apps' && st.tv.formats.filter(function (f) { return (f.id === 'dts' || f.id === 'dtshd') && f.receiver === true; }).length !== 2)
      error = msg('srv.audio.override.receiver', 'The installed helper handles DTS and DTS-HD. The receiver must advertise both formats.');
    if (error) { changing = false; return cb({ ok: false, error: error }); }
    children.launch(function () {
      var executable = helper.backend === 'native-apps' ? '/usr/bin/python3' : '/bin/sh';
      var controller = helper.backend === 'native-apps' ? NATIVE_BASE + 'control.py' : BASE + 'control.sh';
      child.execFile(executable, [controller, on ? 'enable' : 'disable'], { timeout: 180000, maxBuffer: 32768 }, function (err, stdout, stderr) {
        changing = false;
        clearCache();
        // control.py exits with "Native DTS: <reason>" on stderr.
        var refused = /Native DTS: ([^\n]+)\s*$/.exec(String(stderr || ''));
        status(function (after) {
          var confirmed = !err && after.override.enabled === on && after.override.running === on && !after.override.needsRestore;
          cb({ ok: confirmed, status: after, error: confirmed ? null : msg('srv.audio.override.failed', 'The DTS helper did not confirm the change. Check its status before retrying.') +
            (refused ? ' ' + refused[1].slice(0, 200) : '') });
        }, true);
      });
    });
  }, true);
}

// Refresh the preferred output only after a real change has had time to settle.
var OUTPUT_SETTLE_MS = 2000;
// Two failed or bouncing attempts within this window pause retries for a minute
// so an unplugged or powered-off soundbar cannot cause an endless ARC loop.
var OUTPUT_FLAP_MS = 15000;
var OUTPUT_COOLDOWN_MS = 60000;
var outputPreference = null;
var outputTimer = null;
var outputApplying = false;
var outputRetries = 0;
var outputLastAttempt = 0;
var outputCooldownUntil = 0;
// The output a remote key chose (lib/soundkey.js), left alone until the TV leaves it or goes off.
var outputChosen = '';

function resetOutputBackoff() {
  outputRetries = 0;
  outputLastAttempt = 0;
  outputCooldownUntil = 0;
}

function preferredMismatch() {
  var o = outputPreference;
  var target = o && o.config.audioOutputPreference;
  if (!target || !o.config.allowControl) return null;
  var snap = o.state.state.snapshot();
  var current = snap.audio && snap.audio.output;
  if (!snap.power || snap.power.systemOn !== true || !current || /^(unknown|unavailable|null|undefined)$/i.test(current)) return null;
  if (outputChosen && current === outputChosen) return null;
  if (o.config.audioPauseHeadphones === true && names.headphoneOutput(current)) return null;
  return current === target || current === names.soundOutput(target).display ? null : { from: current, target: target };
}

function schedulePreferredOutput() {
  clearTimeout(outputTimer);
  outputTimer = null;
  if (outputApplying || !preferredMismatch()) return;
  var now = Date.now();
  var delay = outputCooldownUntil > now ? Math.max(OUTPUT_SETTLE_MS, outputCooldownUntil - now) : OUTPUT_SETTLE_MS;
  outputTimer = setTimeout(function () {
    outputTimer = null;
    var mismatch = preferredMismatch();
    if (!mismatch) return;
    var target = mismatch.target;
    outputApplying = true;
    outputChosen = '';
    outputPreference.control('soundOutput', target, function (result) {
      outputApplying = false;
      var doneAt = Date.now();
      var failed = !result || !result.ok;
      var rapid = outputLastAttempt > 0 && doneAt - outputLastAttempt < OUTPUT_FLAP_MS;
      outputLastAttempt = doneAt;
      if (failed || rapid) {
        outputRetries++;
        if (outputRetries >= 2) outputCooldownUntil = doneAt + OUTPUT_COOLDOWN_MS;
      } else {
        outputRetries = 1;
        outputCooldownUntil = 0;
      }
      if (result && result.restored) {
        console.log('audio: restored preferred output ' + target);
        if (outputPreference.onRestored) outputPreference.onRestored({
          event_type: 'restored',
          from_output: result.fromOutput || mismatch.from,
          to_output: names.soundOutput(target).display
        });
      } else if (failed) {
        console.warn('audio: could not confirm preferred output ' + target);
      }
      // A new selection made during the command can still take effect.
      if (outputPreference.config.audioOutputPreference !== target) schedulePreferredOutput();
    }, true);
  }, delay);
  if (outputTimer.unref) outputTimer.unref();
}

function chooseOutput(id) { outputChosen = names.soundOutput(id).display; }

function refreshOutputPreference() {
  resetOutputBackoff();
  if (outputPreference.config.audioOutputPreference) outputPreference.state.startGroup('audio');
  schedulePreferredOutput();
}

function initOutputPreference(opts) {
  outputPreference = opts;
  resetOutputBackoff();
  opts.state.state.onChange(function (ev) {
    if (ev.group === 'power' && ev.key === 'systemOn') {
      outputChosen = '';
      resetOutputBackoff();
      schedulePreferredOutput();
    } else if (ev.group === 'audio' && ev.key === 'output') {
      schedulePreferredOutput();
    }
  });
  refreshOutputPreference();
}

function init(opts) {
  luna = opts.luna;
  cached = opts.lunaCached;
  clearCache = opts.clearLunaCache || function () {};
  receiverMap = opts.hdmiReceiverMap || null;
  scheduleMatCheck = opts.setTimeout || setTimeout;
  lastAaudioBitrate = null;
}

/*
 * What add-ons are given of status(): the sound output, the link to an ARC or
 * eARC receiver and the format sent over it, and the format coming in. No
 * names, ports, addresses, model or firmware. Add-on API level 1
 * (GET /api/audio/now), so its fields stay as they are.
 */
function summary(r) {
  if (!r || !r.ok) return { ok: false, output: null, receiver: null, source: null };
  var settings = r.settings || {}, live = r.live || {}, receiver = r.receiver || {};
  var input = live.input || null, signal = live.signal || {};
  function count(n) { return typeof n === 'number' && isFinite(n) && n > 0 ? n : null; }
  function text(v) { return typeof v === 'string' && v ? v : null; }
  return {
    ok: true,
    output: settings.soundOutput ? { id: String(settings.soundOutput), name: text(r.outputName) } : null,
    receiver: { link: text(receiver.link) || 'unknown', format: text(live.output) },
    source: input && input.codec ? {
      codec: text(input.codec), immersive: text(input.immersive),
      sampleRate: count(input.sampleRate) || count(signal.sampleRate), channels: count(signal.channels)
    } : null
  };
}

module.exports = { now: now, summary: summary, init: init, initOutputPreference: initOutputPreference, refreshOutputPreference: refreshOutputPreference, chooseOutput: chooseOutput, soundTestAvailable: soundTestAvailable, status: status, setOverride: setOverride, amstAudioInput: amstAudioInput, aaudioDecoderInput: aaudioDecoderInput, appSendsMat: appSendsMat };
