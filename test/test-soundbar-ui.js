var assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
if (Number(process.versions.node.split('.')[0]) < 16) {
  console.log('test-soundbar-ui.js: browser renderer skipped on legacy Node');
  process.exit(0);
}

var elements = {};
function element(id) {
  if (!elements[id]) elements[id] = {
    classList: { toggle: function () {} }, matches: function () { return false; },
    setAttribute: function (name, value) { this[name] = value; },
    nextElementSibling: {}
  };
  return elements[id];
}
element('soundbar-i_vol').type = 'range';
var context = { q: element, t: function (key, fallback, args) { return args ? fallback.replace('{value}', args.value) : fallback; },
  document: { addEventListener: function () {}, getElementById: element }, window: { addEventListener: function () {} } };
vm.createContext(context);
var visibility, poll;
context.document.addEventListener = function (event, fn) { if (event === 'visibilitychange') visibility = fn; };
element('audio-bar-host').value = '';
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/soundsystem.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/soundbar.js'), 'utf8'), context);
// The same controls stay mounted throughout the test.
vm.runInContext('soundbarRows = () => {}; soundbarOnline = true; soundbarWritable = true;', context);
context.soundbarRender();
assert.strictEqual(element('audio-bar-name').textContent, 'LG');
context.soundbarReceiveDevice({ name: 'Living room', model: 'DS90TR', rows: [] });
vm.runInContext("soundbarMessage = 'Offline';", context);
context.soundbarRender();
assert.strictEqual(element('audio-bar-name').textContent, 'Living room · DS90TR');
assert.strictEqual(element('audio-bar-status').textContent, 'Offline');
vm.runInContext("soundbarMessage = '';", context);
function speaker(volume, mute, input) {
  context.soundbarReceiveDevice({ rows: [
    { key: 'i_curr_func', value: input, options: [1, 20] }, { key: 'i_vol', value: volume, min: 0, max: 100, step: 1 },
    { key: 'b_mute', value: mute }, { key: 'b_night_time', value: true }
  ] });
  context.soundbarRender();
}
function television(volume, mute, control, output) {
  context.soundbarTVPlayback({ volume: volume, muted: mute, volume_control: control, audio_output: output,
    sound: { output_raw: 'external_arc' } });
}
function readings(volume, mute, tv) {
  var note = element('soundbar-tv-volume');
  assert.strictEqual(note.hidden, tv === undefined);
  assert.strictEqual(note.textContent, tv === undefined ? '' : 'TV-reported volume: ' + tv);
  assert.strictEqual(element('soundbar-i_vol').value, String(volume));
  assert.strictEqual(element('soundbar-i_vol').nextElementSibling.textContent, String(volume));
  assert.strictEqual(element('soundbar-b_mute')['aria-pressed'], String(mute));
  assert.strictEqual(element('soundbar-b_night_time')['aria-pressed'], 'true');
}
speaker(10, false, 20);
television(14, true, 'level', 'HDMI ARC');
speaker(10, false, 20);
readings(10, false, 14); // A stale Wi-Fi snapshot after a TV remote press.
speaker(12, false, 20);
television(14, true, 'level', 'HDMI ARC');
readings(12, false, 14); // A ThinQ volume change while the TV repeats an old value.
television(0, false, 'level', 'HDMI ARC');
readings(12, false, 0);
television(12, false, 'level', 'HDMI ARC');
readings(12, false);
television(null, true, 'steps', 'HDMI ARC');
readings(12, false);
television(120, false, 'level', 'HDMI ARC');
readings(12, false);
television(6, true, 'level', 'TV Speaker');
readings(12, false); // The live route takes precedence over the cached sound setting.
television(6, true, 'level', 'HDMI ARC');
speaker(9, false, 1);
television(20, true, 'level', 'HDMI ARC');
readings(9, false); // The selected bar is playing Bluetooth.
assert.strictEqual(context.soundbarChoice('i_curr_eq', 5), 'User');
assert.strictEqual(context.soundbarChoice('i_curr_eq', 12), 'Adaptive Sound Control');
assert.strictEqual(context.soundbarChoice('i_curr_eq', 13), 'Movie');
assert.strictEqual(context.soundbarChoice('i_curr_func', 2), 'Portable');
assert.strictEqual(context.soundbarChoice('i_curr_func', 21), 'LG WOWCAST');

// The action stays in the same place, including when a paired soundbar stops answering.
context.soundbarConnectLabel('field', false);
assert.strictEqual(element('field').textContent, 'Connect');
context.soundbarConnectLabel('field', true);
assert.strictEqual(element('field').textContent, 'Reconnect');
context.soundbarFieldError('field', 'Not found');
assert.strictEqual(element('field')['aria-invalid'], 'true');
assert.strictEqual(element('field-error').textContent, 'Not found');
assert.strictEqual(element('field-error').hidden, false);
context.soundbarFieldError('field', '');
assert.strictEqual(element('field')['aria-invalid'], 'false');
assert.strictEqual(element('field-error').hidden, true);
// The timer may have fired while the page was hidden. Returning starts just one poll.
context.setTimeout = function (fn) { assert(!poll); poll = fn; return 1; };
context.clearTimeout = function () { poll = null; };
context.activeTab = 'audio';
element('audio-system').open = true;
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/bose.js'), 'utf8'), context);
var request = context.boseRequest;
assert.strictEqual(context.boseInputLabel('HDMI_ARC'), 'HDMI ARC');
assert.strictEqual(context.boseInputLabel('LINE_IN'), 'Line in');
assert.strictEqual(context.boseInputLabel('optical'), 'Optical');
assert.strictEqual(context.boseInputLabel('Spotify'), 'Spotify');
vm.runInContext("soundSystemData = {make:'bose'}; soundSystemPreview = {make:'bose', updated:Date.now()}; sonosViewChanged = () => {}; boseRequest = () => {}; boseViewChanged()", context);
assert.strictEqual(poll, context.boseReadAgain);
context.document.hidden = true;
visibility();
assert(!poll);
context.document.hidden = false;
visibility();
assert.strictEqual(poll, context.boseReadAgain);
element('audio-system').open = false;
visibility();
assert(!poll);
// Choose one of several speakers before signing in.
context.document.createElement = function (tag) {
  return {tag: tag, children: [], append: function () { this.children.push.apply(this.children, arguments); },
    add: function (option) { this.children.push(option); }, setAttribute: function () {},
    querySelector: function () { return this.children[1].tag === 'span' ? this.children[1].children[0] : this.children[1]; }};
};
var rendered, readings, sent;
element('audio-bose-details').replaceChildren = function () { readings = Array.prototype.slice.call(arguments); };
element('audio-bose-rows').replaceChildren = function () { rendered = Array.prototype.slice.call(arguments); };
var host = element('audio-bose-host');
var picker = element('audio-bose-picker');
picker.options = [{}];
picker.add = function (option) { this.options.push(option); };
context.Option = function (text, value) { this.text = text; this.value = value; };
var speakers = [{name: 'Sala', pname: 'Bose Soundbar 700', host: '192.168.1.77'},
  {name: 'Sala', pname: '', host: '192.168.1.8'}, {host: '192.168.1.9'}];
element('audio-bose-link').removeAttribute = function () {};
element('audio-system').open = true;
context.api = function (url) { return url; };
context.fetch = function (url, opts) {
  return {json: function () {
    if (opts.method && !JSON.parse(opts.body).host) {
      return {ok: false, reason: 'several', list: speakers, writable: true, host: ''};
    }
    return {ok: !opts.method, reason: opts.method ? 'noAnswer' : null,
      writable: true, paired: true, host: '192.168.1.6', name: 'Sala', model: 'Bose Soundbar 700',
      current: {state: opts.method ? 'noAnswer' : 'connected'}};
  }};
};
request({action: 'connect', host: ''}).then(function () {
  assert.strictEqual(element('audio-bose-choices').hidden, false);
  assert.strictEqual(host['aria-invalid'], 'false');
  assert.strictEqual(picker.options[1].text, 'Sala — Bose Soundbar 700 (192.168.1.77)');
  assert.strictEqual(picker.options[2].text, 'Sala (192.168.1.8)');
  assert.strictEqual(picker.options[3].text, '192.168.1.9');
  context.soundbarChoose('bose', picker.options[1].value);
  assert.strictEqual(host.value, '192.168.1.77');
  return request({action: 'connect', host: host.value});
}).then(function () {
  // The poll reports the saved soundbar, not the address that just failed.
  assert.strictEqual(host['aria-invalid'], 'true');
  return context.boseReadAgain();
}).then(function () {
  assert.strictEqual(element('audio-bose-answer').textContent, 'Connected');
  assert.strictEqual(element('audio-bose-name').textContent, 'Sala');
  assert.strictEqual(element('audio-bose-model').textContent, 'Bose Soundbar 700');
  assert.strictEqual(picker.options.length, 4, 'polling preserves the choices');
  assert.strictEqual(host.value, '192.168.1.77');
  assert.strictEqual(host['aria-invalid'], 'true');
  assert.strictEqual(element('audio-bose-host-error').textContent, 'Not answering');
  context.boseRequest = function (action) { sent = action; };
  context.rows = [{key: 'format', value: 'LPCM 2.0'}, {key: 'mode', value: 'NORMAL',
    options: ['NORMAL', 'DIALOG'], writable: true}, {key: 'surround', value: 20, min: -100, max: 100, step: 10, writable: true}];
  vm.runInContext('boseData.current.rows = rows; boseSettingsRender()', context);
  assert.strictEqual(rendered.length, 2);
  assert.strictEqual(readings[0].children[1].textContent, 'LPCM 2.0');
  var mode = rendered[0].children[1];
  assert.strictEqual(mode.textContent, 'Off');
  mode.onclick();
  assert.strictEqual(sent.value, 'DIALOG');
  assert.strictEqual(rendered[1].children[1].children[1].textContent, '+20');
  var rear = rendered[1].querySelector();
  assert.strictEqual(rear.step, 10);
  rear.value = '30';
  rear.onchange();
  assert.strictEqual(sent.key, 'surround');
  assert.strictEqual(sent.value, 30);
  assert.strictEqual(sent.host, '192.168.1.6');
  context.fetch = function (url) {
    assert.strictEqual(url, '/api/audio/bose?settings=live');
    return {json: function () {
      return {ok: true, paired: true, writable: true, host: '192.168.1.6', name: 'Sala',
        current: {state: 'connected', rows: [{key: 'format', value: 'LPCM 5.1'}]}};
    }};
  };
  return context.boseReadAgain().then(function () {
    assert.strictEqual(readings[0].children[1].textContent, 'LPCM 5.1');
    assert.strictEqual(rendered[1].querySelector(), rear, 'a status update leaves the slider mounted');
  });
}).then(function () {
  var doc = context.document;
  doc.body = {};
  doc.activeElement = rendered[1].querySelector();
  element('audio-bose-surround').focus = function () { doc.activeElement = this; };
  context.fetch = function () {
    doc.activeElement = doc.body;
    return {json: function () { return {ok: true, writable: true, paired: true,
      host: '192.168.1.6', current: {state: 'connected'}}; }};
  };
  return request(sent).then(function () {
    assert.strictEqual(doc.activeElement, element('audio-bose-surround'));
    doc.activeElement = rendered[1].querySelector();
    var pending = request(sent);
    doc.activeElement = host;
    return pending.then(function () { assert.strictEqual(doc.activeElement, host); });
  });
}).then(function () {
  // Pressed while a change ends: the disabled controls are drawn again. One in use is left until a later poll.
  var panel = element('audio-bose-settings'), drawn = rendered, disabled = true;
  panel.matches = function () { return true; };
  panel.querySelector = function () { return disabled ? {} : null; };
  vm.runInContext('boseData.current.rows = rows; boseSettingsRender()', context);
  assert.notStrictEqual(rendered, drawn);
  disabled = false;
  drawn = rendered;
  context.boseSettingsRender();
  assert.strictEqual(rendered, drawn);
  panel.matches = function () { return false; };
  context.boseSettingsRender(true);
  assert.notStrictEqual(rendered, drawn);
}).then(function () {
  // An incomplete read is repeated, three times at most, and keeps what was read before.
  var urls = [];
  context.partialData = {ok: true, writable: true, paired: true, host: '192.168.1.6', name: 'Sala',
    current: {state: 'connected', partial: true, rows: [context.rows[1]]}};
  vm.runInContext('boseData = partialData; boseSettingRetries = 0', context);
  context.fetch = function (url) {
    urls.push(url.replace(/.*=/, ''));
    var live = /live$/.test(url), current = {state: 'connected', rows: live ? [context.rows[0]] : [context.rows[2]]};
    if (!live) current.partial = true;
    return {json: function () { return {ok: true, writable: true, paired: true, host: '192.168.1.6', name: 'Sala', current: current}; }};
  };
  function times(n) { return n ? context.boseReadAgain().then(function () { return times(n - 1); }) : null; }
  return times(5).then(function () {
    assert.deepEqual(urls, ['1', '1', '1', 'live', 'live']);
    assert.strictEqual(rendered.length, 2, 'the mode from before and the rear level');
    vm.runInContext('boseSettingRetries = 0', context);
    context.fetch = function () {
      return {json: function () { return {ok: true, writable: true, paired: true, host: '192.168.1.6', name: 'Sala',
        current: {state: 'connected', rows: context.rows}}; }};
    };
    return times(1);
  }).then(function () {
    assert.strictEqual(vm.runInContext('boseData.current.partial', context), undefined);
    assert.strictEqual(rendered.length, 2);
  });
}).then(function () {
  vm.runInContext('boseData.writable = false; boseSettingsRender()', context);
  assert.strictEqual(readings[2].children[1].tag, 'b');
  assert(element('audio-bose-settings').hidden);
  vm.runInContext('boseData.current = {}; boseSettingsRender()', context);
  assert(element('audio-bose-settings').hidden);
  // A Sonos: several found, then one that moved while its address is on the page.
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/sonos.js'), 'utf8'), context);
  var list = element('audio-sonos-picker'), field = element('audio-sonos-host'), result;
  list.options = [{}];
  list.add = picker.add;
  field.value = '';
  context.document.activeElement = null;
  context.fetch = function () { return {json: function () { return result; }}; };
  result = {ok: false, reason: 'several', writable: true, host: '', id: '',
    list: [{host: '192.168.1.5', name: 'Den', pname: 'Sonos Beam'}, {host: '192.168.1.7', name: '', pname: 'Sonos Arc'}]};
  var searching = context.sonosRequest({action: 'connect', host: ''});
  assert.strictEqual(element('audio-sonos-status').textContent, 'Searching…');
  return searching.then(function () {
    assert.strictEqual(element('audio-sonos-status').textContent, '');
    assert.strictEqual(element('audio-sonos-choices').hidden, false);
    assert.strictEqual(field['aria-invalid'], 'false');
    assert.strictEqual(list.options[1].text, 'Den — Sonos Beam (192.168.1.5)');
    context.soundbarChoose('sonos', list.options[1].value);
    assert.strictEqual(field.value, '192.168.1.5');
    result = {ok: true, writable: true, host: '192.168.1.5', id: 'one'};
    return context.sonosRequest({action: 'connect', host: field.value});
  }).then(function () {
    assert.strictEqual(element('audio-sonos-choices').hidden, true);
    result = {ok: true, writable: true, host: '192.168.1.9', id: 'one'};
    return context.sonosRequest();
  }).then(function () {
    assert.strictEqual(field.value, '192.168.1.9');
    field.value = '192.168.1.2';
    return context.sonosRequest();
  }).then(function () {
    assert.strictEqual(field.value, '192.168.1.2', 'one being typed stays');
    result = {ok: false, reason: 'notFound', writable: true, host: '', id: ''};
    return context.sonosRequest({action: 'connect', host: ''});
  }).then(function () {
    assert.strictEqual(element('audio-sonos-host-error').hidden, false);
    // With none connected it looks by itself, once, and fills in the only one there is.
    var asked = [], one = {ok: true, writable: true, host: '', id: '', list: [{host: '192.168.1.5', name: 'Den', pname: 'Sonos Beam'}]};
    context.fetch = function (url, opts) {
      asked.push(opts.body ? JSON.parse(opts.body).action : 'read');
      return {json: function () { return result; }};
    };
    context.setInterval = function () { return 1; };
    context.clearInterval = function () {};
    field.value = '';
    result = one;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/sonos.js'), 'utf8')
      .split('function sonosViewChanged')[1].replace(/^/, 'sonosViewChanged = function '), context);
    vm.runInContext("soundSystemData = {make: 'sonos'}; soundSystemPreview = {make: 'sonos', updated: Date.now()}; sonosSearched = false; sonosViewChanged()", context);
    return new Promise(function (resolve) { setImmediate(resolve); }).then(function () {
      assert.deepEqual(asked, ['find']);
      assert.strictEqual(field.value, '192.168.1.5');
      assert.strictEqual(element('audio-sonos-choices').hidden, true, 'no list of one');
      assert.strictEqual(element('audio-sonos-status').textContent, 'Den — Sonos Beam (192.168.1.5)');
      context.sonosViewChanged();
      assert.deepEqual(asked, ['find'], 'not again while it is open');
      result = {ok: true, writable: true, host: '192.168.1.5', id: 'one', device: {room: 'Den', model: 'Sonos Beam', modes: {}}};
      ['night', 'speech', 'loudness'].forEach(function (mode) {
        element('audio-sonos-' + mode).parentElement = {};
        element('audio-sonos-' + mode).previousElementSibling = {};
      });
      return context.sonosRequest({action: 'connect', host: field.value});
    }).then(function () {
      assert.strictEqual(element('audio-sonos-model').textContent, 'Den · Sonos Beam');
      assert.deepEqual(asked, ['find', 'connect']);
      result = one;
      return context.sonosRequest({action: 'forget'});
    }).then(function () {
      assert.deepEqual(asked, ['find', 'connect', 'forget', 'find'], 'and again after Remove');
      return new Promise(function (resolve) { setImmediate(resolve); });
    }).then(function () {
      // Connect works during the search, whose answer then changes nothing.
      var answerSearch;
      context.fetch = function (url, opts) {
        if (JSON.parse(opts.body).action === 'connect') return {json: function () { return result; }};
        return new Promise(function (resolve) { answerSearch = resolve; });
      };
      vm.runInContext('sonosSearched = false; sonosViewChanged()', context);
      assert.strictEqual(element('audio-sonos-status').textContent, 'Searching…');
      assert.strictEqual(element('audio-sonos-connect').disabled, false);
      field.value = '192.168.1.7';
      result = {ok: true, writable: true, host: '192.168.1.7', id: 'two', device: {room: 'Den', model: 'Sonos Arc', modes: {}}};
      return context.sonosRequest({action: 'connect', host: field.value}).then(function () {
        answerSearch({json: function () { return {ok: false, reason: 'notFound', writable: true, host: '', id: '', list: []}; }});
        return new Promise(function (resolve) { setImmediate(resolve); });
      }).then(function () {
        assert.strictEqual(element('audio-sonos-model').textContent, 'Den · Sonos Arc');
        assert.strictEqual(element('audio-sonos-status').textContent, '');
        assert.strictEqual(field['aria-invalid'], 'false');
      });
    });
  });
}).then(function () {
  console.log('test-soundbar-ui.js passed');
}).catch(function (err) { console.error(err); process.exitCode = 1; });
