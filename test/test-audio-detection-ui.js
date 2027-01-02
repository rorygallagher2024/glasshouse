// Browser rendering keeps CEC detection separate from negotiated transport.
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
if (Number(process.versions.node.split('.')[0]) < 8) {
  console.log('test-audio-detection-ui.js: browser script skipped on legacy node');
} else {
  var elements = {};
  function q(id) { return elements[id] || (elements[id] = { textContent: '', innerHTML: '', setAttribute: function () {} }); }
  var state = {
    identity: { model: 'Synthetic C9', firmware: 'test' },
    tv: { dtsDecoder: true, input: 1, playbackDeclarations: null, formats: [
      { id: 'dts', name: 'DTS', advertised: true, receiver: null }
    ] },
    receiver: { detected: true, name: 'Synthetic <soundbar>', port: 2, link: 'unknown', formatsKnown: false },
    live: { input: null, inputReadable: false, hdmi: { channels: 6, sampleRate: null }, output: null }, outputName: 'HDMI ARC',
    override: { offered: false }
  };
  // The page's document and window, as far as audio.js reaches for them outside a render.
  var context = { q: q, currentState: state,
    document: { addEventListener: function () {}, activeElement: null },
    window: { scrollX: 0, scrollY: 0, scrollTo: function () {} },
    t: function (key, text, values) { return text.replace(/\{(\w+)\}/g, function (match, key) { return values && values[key] !== undefined ? values[key] : match; }); },
    esc: function (text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  };
  vm.createContext(context);
  var format = fs.readFileSync(path.join(__dirname, '../server/assets/ui/format.js'), 'utf8');
  vm.runInContext(/function soundOutputLabel[\s\S]*?\n}/.exec(format)[0], context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/audio.js'), 'utf8'), context);
  function render() { vm.runInContext('audioState = currentState; renderAudio();', context); }
  render();
  assert(q('audio-path').innerHTML.indexOf('HDMI audio device detected') !== -1);
  assert(q('audio-path').innerHTML.indexOf('Synthetic &lt;soundbar&gt; · HDMI 2') !== -1);
  assert(q('audio-path').innerHTML.indexOf('Live audio status unavailable') !== -1, 'a TV that cannot say what comes in says so');
  assert.strictEqual(q('audio-more').hidden, false);
  assert(q('audio-path').innerHTML.indexOf('audio-flow') === -1, 'HDMI metadata alone does not animate');
  // webOS 2 reports none of it: the section and its two lines go, and any one reading keeps them.
  var full = JSON.stringify(state);
  state.tv = { dtsDecoder: null, input: null, playbackDeclarations: null, formats: [{ id: 'dts', name: 'DTS', advertised: null, receiver: null }] };
  state.receiver = { detected: null, connected: null, name: null, port: null, link: 'unknown', formatsKnown: false };
  state.live = { input: null, inputReadable: false, hdmi: null, output: null }; state.outputName = 'TV Speaker'; render();
  assert(q('audio-path').innerHTML.indexOf('audio-compact') !== -1, 'only the output is illustrated');
  assert.strictEqual(q('audio-more').hidden, true, 'nothing to show');
  assert(q('audio-path').innerHTML.indexOf('TV speakers') !== -1, 'where the sound goes stays, named as on the Control tab');
  assert(q('audio-path').innerHTML.indexOf('Incoming audio') === -1);
  assert(q('audio-path').innerHTML.indexOf('Return channel') === -1);
  [function () { state.live.inputReadable = true; }, function () { state.receiver.link = 'inactive'; }, function () { state.receiver.detected = true; },
    function () { state.tv.formats[0].advertised = false; }, function () { state.tv.dtsDecoder = false; }, function () { state.tv.playbackDeclarations = []; }
  ].forEach(function (know) {
    var before = JSON.stringify(state);
    know(); render();
    assert.strictEqual(q('audio-more').hidden, false, 'one reading is enough: ' + know);
    assert(q('audio-path').innerHTML.indexOf('Incoming audio') !== -1);
    Object.assign(state, JSON.parse(before));
  });
  Object.assign(state, JSON.parse(full));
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
  assert(html.indexOf('>PCM<') !== -1 && html.indexOf('2 channels · 44.1 kHz · ~127 kbps') !== -1, 'incoming audio gives the count, rate, and estimated bitrate');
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
  assert(html.indexOf('>Dolby Digital<') !== -1 && html.indexOf('6 channels · 48 kHz') !== -1);
  assert(html.indexOf('5.1 Surround') !== -1);
  ['FL', 'FC', 'FR', 'LFE', 'SL', 'SR'].forEach(function (id) {
    assert(html.indexOf('data-spk="' + id + '" class="audio-spk on"') !== -1, id + ' active for 5.1');
  });
  assert(html.indexOf('data-spk="RL" class="audio-spk on"') === -1);
  assert(html.indexOf('TV audio delay') === -1);

  state.settings.soundOutput = 'external_arc';
  state.receiver.link = 'eARC';
  render();
  assert.strictEqual(q('audio-path').innerHTML.split('audio-flow').length - 1, 1, 'link alone does not confirm output');
  state.live.output = 'Dolby Digital'; render();
  assert.strictEqual(q('audio-path').innerHTML.split('audio-flow').length - 1, 2, 'incoming and outgoing signals');
  state.receiver.link = 'unknown'; render();
  assert.strictEqual(q('audio-path').innerHTML.split('audio-flow').length - 1, 1, 'detection is not a link');

  // Left, centre and right is 3.0, not 2.1.
  state.live.signal = { channels: 3, speakers: ['FL', 'FC', 'FR'] };
  render();
  html = q('audio-path').innerHTML;
  assert(html.indexOf('audio-chmap-label">3.0<') !== -1);
  assert(html.indexOf('data-spk="LFE" class="audio-spk on"') === -1);

  // DTS Enabler is named separately while keeping HDMI advertisement unchanged.
  Object.assign(state, JSON.parse(full));
  state.tv.formats = [{ id: 'dts', name: 'DTS', advertised: false, receiver: null }];
  state.tv.dtsEnabler = true;
  render();
  assert.strictEqual(q('audio-summary').textContent, 'This TV does not advertise DTS');
  assert(q('audio-identity').textContent.indexOf('DTS Enabler installed') !== -1);
  assert(q('audio-formats').innerHTML.indexOf('Not advertised') !== -1);

  console.log('test-audio-detection-ui.js passed');
}
