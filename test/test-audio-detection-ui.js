// Browser rendering keeps CEC detection separate from negotiated transport.
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
if (Number(process.versions.node.split('.')[0]) < 8) {
  console.log('test-audio-detection-ui.js: browser script skipped on legacy node');
} else {
  var elements = {};
  function q(id) { return elements[id] || (elements[id] = { textContent: '', innerHTML: '', insertAdjacentHTML: function (position, content) { this.innerHTML += content; }, setAttribute: function () {} }); }
  var state = {
    identity: { model: 'Synthetic C9', firmware: 'test' },
    tv: { dtsDecoder: true, input: 1, playbackDeclarations: null, formats: [
      { id: 'dts', name: 'DTS', advertised: true, receiver: null }
    ] },
    receiver: { detected: true, name: 'Synthetic <soundbar>', port: 2, link: 'unknown', formatsKnown: false },
    live: { input: null, inputReadable: false, hdmi: { channels: 6, sampleRate: null }, output: null }, outputName: 'HDMI ARC',
    override: { offered: false }
  };
  var copied;
  // The page's document and window, as far as audio.js reaches for them outside a render.
  var context = { q: q, currentState: state,
    document: { addEventListener: function () {}, activeElement: null },
    window: { scrollX: 0, scrollY: 0, scrollTo: function () {} },
    copyToClipboard: function (text) { copied = text; return Promise.resolve(); },
    t: function (key, text, values) { return text.replace(/\{(\w+)\}/g, function (match, key) { return values && values[key] !== undefined ? values[key] : match; }); },
    esc: function (text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/audio.js'), 'utf8'), context);
  function render() { vm.runInContext('audioState = currentState; renderAudio();', context); }
  render();
  assert(q('audio-path').innerHTML.indexOf('HDMI audio device detected') !== -1);
  assert(q('audio-path').innerHTML.indexOf('Synthetic &lt;soundbar&gt; · HDMI 2') !== -1);
  assert(q('audio-path').innerHTML.indexOf('Live audio status unavailable') !== -1, 'a TV that cannot say what comes in says so');
  state.live.inputReadable = true; render();
  assert(q('audio-path').innerHTML.indexOf('No audio') !== -1, 'a TV that can, with nothing playing, reports no audio');
  assert(q('audio-path').innerHTML.indexOf('Live audio status unavailable') === -1);
  state.live.inputActive = true; render();
  assert(q('audio-path').innerHTML.indexOf('Playing (format not reported)') !== -1, 'an active pipeline without a reported codec does not say No audio');
  state.live.inputActive = false;
  state.live.inputReadable = false; render();
  assert(q('audio-link-note').textContent.indexOf('does not report its ARC/eARC link type') !== -1);
  assert(q('audio-formats').innerHTML.indexOf('Unknown') !== -1);
  state.receiver.link = 'inactive'; render();
  assert(q('audio-path').innerHTML.indexOf('No active ARC link') !== -1);
  state.receiver.detected = null; state.receiver.name = null; state.receiver.port = null; state.receiver.link = 'unknown'; render();
  assert(q('audio-path').innerHTML.indexOf('Not reported by this TV') !== -1, 'a link the TV does not report is its limit, not a fault');
  assert(q('audio-path').innerHTML.indexOf('HDMI audio device detected') === -1);
  // Sound going elsewhere: the return channel is not in use, as on a B8 with Headphone / AUX.
  state.settings = { soundOutput: 'headphone' }; state.outputName = 'Headphone / AUX'; render();
  assert(q('audio-path').innerHTML.indexOf('Not in use') !== -1);
  assert(q('audio-path').innerHTML.indexOf('Sound goes to Headphone / AUX') !== -1);
  assert(q('audio-link-note').textContent.indexOf('when the sound goes to one over HDMI ARC') !== -1, 'the note says why no receiver formats show');
  state.receiver.link = 'inactive'; render();
  assert(q('audio-path').innerHTML.indexOf('Not in use') !== -1, 'an inactive link with the sound elsewhere is not in use');
  state.settings = { soundOutput: 'external_arc' }; state.outputName = 'HDMI ARC'; render();
  assert(q('audio-path').innerHTML.indexOf('No active ARC link') !== -1, 'with the sound on ARC, an inactive link says so');

  // A count alone: no layout name and no diagram.
  state.live = { input: { codec: 'PCM', sampleRate: 44100 }, inputReadable: true, signal: { channels: 2, bitrateKbps: 127 }, hdmi: null, output: null, tvDelayMs: 45 };
  state.settings = { soundOutput: 'headphone' }; state.outputName = 'Headphone / AUX';
  render();
  var html = q('audio-path').innerHTML;
  assert(html.indexOf('PCM · 2 channels · 44.1 kHz · ~127 kbps') !== -1, 'incoming audio gives the count, rate, and estimated bitrate');
  state.live.signal.bitrateKbps = 3420; render();
  assert(q('audio-path').innerHTML.indexOf('~3.4 Mbps') !== -1, 'bitrates at or above 1000 kbps format in Mbps');
  state.live.signal.bitrateKbps = 0; render();
  html = q('audio-path').innerHTML;
  assert(html.indexOf('audio-chmap') === -1, 'no diagram without the source naming its speakers');
  assert(html.indexOf('TV audio delay: 45 ms') !== -1);

  // The source's own speakers: drawn, and named from them.
  state.live = { input: { codec: 'Dolby Digital', sampleRate: 48000 }, inputReadable: true,
    signal: { channels: 6, speakers: ['FL', 'FC', 'FR', 'LFE', 'SL', 'SR'] }, hdmi: null, output: null, tvDelayMs: null };
  render();
  html = q('audio-path').innerHTML;
  assert(html.indexOf('Dolby Digital · 6 channels · 48 kHz') !== -1);
  assert(html.indexOf('5.1 Surround') !== -1);
  ['FL', 'FC', 'FR', 'LFE', 'SL', 'SR'].forEach(function (id) {
    assert(html.indexOf('data-spk="' + id + '" class="audio-spk on"') !== -1, id + ' active for 5.1');
  });
  assert(html.indexOf('data-spk="RL" class="audio-spk on"') === -1);
  assert(html.indexOf('TV audio delay') === -1);

  // Left, centre and right is 3.0, not 2.1.
  state.live.signal = { channels: 3, speakers: ['FL', 'FC', 'FR'] };
  render();
  html = q('audio-path').innerHTML;
  assert(html.indexOf('audio-chmap-label">3.0<') !== -1);
  assert(html.indexOf('data-spk="LFE" class="audio-spk on"') === -1);

  state.c9Pcm = { port: 1, state: 'verified', selected: [1], verified: [1] };
  state.sonos = { id: 'private-device-id', host: '192.168.1.45',
    device: { model: 'Sonos Arc', source: 'tv', format: 'Multichannel PCM 5.1' } };
  render();
  assert(q('audio-path').innerHTML.indexOf('PCM 5.1 · 48 kHz') !== -1);
  assert(q('audio-path').innerHTML.indexOf('Multichannel PCM 5.1') !== -1);
  vm.runInContext('copyC9Audio();', context).then(function () {
    assert(copied.indexOf('Multichannel PCM 5.1') !== -1);
    assert(copied.indexOf('HDMI 1') !== -1);
    assert(copied.indexOf('192.168.1.45') === -1);
    assert(copied.indexOf('private-device-id') === -1);
    assert(q('audio-c9-copy-status').textContent === 'Audio diagnostics copied');
    var reads = 0;
    var failRead = 3;
    context.activeTab = 'audio';
    context.document = { hidden: false };
    context.AbortController = function () {
      this.signal = { aborted: false };
      this.abort = function () { this.signal.aborted = true; };
    };
    context.api = function (url) { return url; };
    context.setTimeout = function (fn, delay) {
      if (delay === 1500) return setImmediate(fn);
      assert(delay === 15000 || delay === 8000);
      return null;
    };
    context.clearTimeout = function () {};
    context.fetch = function (url, options) {
      assert.strictEqual(url, '/api/audio?with=reading');
      assert(!options.method && !options.body && !options.signal.aborted);
      ++reads;
      if (reads === failRead) return Promise.reject(new Error('private address 192.168.1.45'));
      var sample = JSON.parse(JSON.stringify(state));
      sample.live.hdmi = { channels: 8, sampleRate: 48000, channelAllocation: 19 };
      if (reads === 2) sample.sonos.device.format = 'Multichannel PCM 7.1';
      if (reads === 4) sample.sonos.device.source = 'other';
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve(sample); } });
    };
    return vm.runInContext('captureC9Audio()', context).then(function () {
      assert.strictEqual(reads, 8);
      var lines = q('audio-c9-capture-results').textContent.split('\n');
      assert.strictEqual(lines.length, 8);
      assert(/Z · HDMI 1 · HDMI: 8 channels · 48 kHz · Allocation 0x13 · Sonos: Multichannel PCM 7.1/.test(lines[1]));
      assert(/Sample unavailable/.test(lines[2]));
      assert(/Sonos: Unknown$/.test(lines[3]));
      assert.strictEqual(q('audio-c9-capture-status').textContent, 'Audio capture finished.');
      return vm.runInContext('copyC9Audio()', context);
    }).then(function () {
      assert(copied.indexOf('Audio capture (UTC)') !== -1);
      assert(copied.indexOf('Multichannel PCM 7.1') !== -1);
      assert(copied.indexOf('192.168.1.45') === -1);
      assert(copied.indexOf('private-device-id') === -1);
      context.fetch = function () {
        return new Promise(function (resolve) {
          context.resolveSample = function () { resolve({ ok: true, json: function () { return Promise.resolve(state); } }); };
        });
      };
      var interrupted = vm.runInContext('captureC9Audio()', context);
      context.activeTab = 'control';
      vm.runInContext('audioPolling(false)', context);
      context.resolveSample();
      return interrupted;
    }).then(function () {
      assert.strictEqual(q('audio-c9-capture-results').hidden, true);
      assert.strictEqual(q('audio-c9-capture-status').textContent, 'No readings captured.');
      console.log('test-audio-detection-ui.js passed');
    });
  }).catch(function (error) { console.error(error); process.exitCode = 1; });
}
