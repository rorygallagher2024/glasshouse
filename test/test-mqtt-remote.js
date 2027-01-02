/**
 * test/test-mqtt-remote.js - remote keys arriving over MQTT are each sent to
 * the TV without scheduling a full telemetry read, which other commands keep
 *
 * Strict ES5: runs on node 0.10.
 */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

console.log('Running test-mqtt-remote.js ...');

var source = fs.readFileSync(path.join(__dirname, '../server/lib/mqtt-bridge.js'), 'utf8');
var start = source.indexOf("  mqttClient.on('message', function(topic, payload, kept)");
var end = source.indexOf('\n  /*\n   * A connection attempt', start);
assert.ok(start > 0 && end > start, 'the MQTT command handler is found in mqtt-bridge.js');

var handler, keys = [], timers = [], uses = 0, lines = [], sent = [], refuse = '', chimes = [], toasts = [];
vm.runInNewContext(source.slice(start, end), {
  mqttClient: { on: function (name, callback) { handler = callback; } },
  mqttTopics: { commands: 'test/command/' },
  piccap: { handleMqttCommand: function () { return false; } },
  huesync: { handleMqttCommand: function () { return false; } },
  console: { log: function (l) { lines.push(l); }, error: function (l) { lines.push(l); } },
  CONFIG: { allowControl: true },
  msg: function (key, text) { return text; },
  chime: { parseNotice: require('../server/lib/chime').parseNotice, play: function (s) { chimes.push(s); } },
  addons: { receive: function (raw, cb) { sent.push(raw); cb({ ok: false, error: 'no' }); } },
  doControl: function (action, value, callback) { if (action === 'toast') toasts.push(value); keys.push(action + ':' + value); callback(refuse ? { ok: false, error: refuse } : { ok: true }); },
  setTimeout: function (fn, delay) { timers.push(delay); },
  publishTelemetry: function () {},
  savedPictures: { all: function () { return [{ id: 'p1', called: 'Day' }, { id: 'p2', called: 'P1' }]; } },
  idlePowerOff: { used: function () { uses++; } }
});

for (var i = 0; i < 20; i++) handler('test/command/rcu', i % 2 ? 'right' : 'left');
assert.strictEqual(keys.length, 20, 'every key is sent');
assert.strictEqual(timers.length, 0, 'no key schedules a telemetry read');
assert.strictEqual(uses, 20, 'each command counts as someone using the TV');
console.log('  ✓ twenty remote keys schedule no telemetry read');

// Who can reach the TV is not for the broker's other clients to change.
keys = []; lines = [];
handler('test/command/setNetworkDebuggerAllowed', 'on');
handler('test/command/setDashboardPort', '9000');
assert.deepEqual(keys, [], 'neither is carried out');
assert.ok(/refused/.test(lines[0]));
lines = [];
handler('test/command/notify/info', 'code 123456');
assert.strictEqual(lines.join().indexOf('123456'), -1, 'the text of a notification is not logged');
// A command the broker kept comes again at every connection.
keys = [];
handler('test/command/reboot', '', true);
handler('test/command/powerOff', '', true);
assert.deepEqual(keys, [], 'a retained restart or switch off does nothing');
handler('test/command/mute', 'ON', true);
handler('test/command/powerOff', '', false);
assert.deepEqual(keys, ['mute:true', 'powerOff:null'], 'others and one sent just now go on as before');
timers = [];
console.log('  ✓ a retained restart or switch off is ignored');
console.log('  ✓ MQTT cannot open the debugger or move the port, and notifications stay out of the log');

keys = [];
handler('test/command/keyboardText', ' two words ');
handler('test/command/keyboardKey', 'enter');
assert.deepEqual(keys, ['keyboardText: two words ', 'keyboardKey:enter'], 'typed text keeps its spaces');
assert.strictEqual(timers.length, 0, 'typing schedules no telemetry read');
console.log('  ✓ typed text keeps its spaces and schedules no telemetry read');

// A chime with what Home Assistant sends, as its "sound" says.
chimes = []; toasts = [];
handler('test/command/toast', 'Door');
handler('test/command/notify/light', ':washer: Done');
handler('test/command/notify/light', '{"message": ":washer: Done", "sound": false}');
handler('test/command/notify', '{"message": "Door", "sound": true}');
handler('test/command/notify', '{"note": 1}');
assert.strictEqual(JSON.stringify(toasts), JSON.stringify(['Door', { type: 'light', text: ':washer: Done' },
  { type: 'light', text: ':washer: Done' }, { type: 'standard', text: 'Door' }, { type: 'standard', text: '{"note": 1}' }]));
assert.strictEqual(JSON.stringify(chimes), JSON.stringify([undefined, undefined, false, true, undefined]));
refuse = 'no'; chimes = [];
handler('test/command/notify', '{"message": "Door", "sound": true}');
handler('test/command/toast', 'Door');
assert.strictEqual(chimes.length, 0, 'none with one the TV refused');
refuse = ''; timers = [];
console.log('  ✓ a notification chimes as its "sound" says, and not when refused');

handler('test/command/launch', 'example.app');
assert.strictEqual(timers.length, 1, 'other commands keep their telemetry refresh');
console.log('  ✓ another command still schedules one');

lines = [];
handler('test/command/addon', '{"id":"weather","message":"private"}');
assert.deepEqual(sent, ['{"id":"weather","message":"private"}']);
assert.ok(lines.length === 2 && lines.join().indexOf('private') === -1, 'a refusal is logged, the message is not');
assert.strictEqual(timers.length, 1, 'a message schedules no telemetry read');
console.log('  ✓ a message for an add-on is handed on, and kept out of the log');

keys = [];
lines = [];
handler('test/command/picture_profile', 'p1');
handler('test/command/picture_profile', 'day');
handler('test/command/picture_profile', 'Gone');
assert.deepEqual(keys, ['pictureApply:p1', 'pictureApply:p1'], 'by its id, or by its name');
assert.ok(/called Gone/.test(lines[lines.length - 1]));
refuse = 'This profile is for SDR, and HDR is on screen.';
handler('test/command/picture_profile', 'p2');
assert.ok(/P1 not used: This profile is for SDR/.test(lines[lines.length - 1]), 'a refusal is logged');
console.log('  ✓ a picture profile is used by its id or its name, and a refusal is logged');

var events = [];
var eventContext = {
  console: { log: function () {} },
  mqttClient: {
    connected: true,
    publish: function (topic, payload, retain) {
      assert.strictEqual(topic, 'test/events/button');
      assert.strictEqual(retain, false);
      events.push(JSON.parse(payload));
    }
  },
  mqttTopics: { eventsButton: 'test/events/button' }
};
var eventStart = source.indexOf('  onRemoteButton = function (button, code, action) {');
var eventEnd = source.indexOf('  onAskAnswer = function', eventStart);
assert.ok(eventStart > 0 && eventEnd > eventStart);
vm.runInNewContext(source.slice(eventStart, eventEnd), eventContext);
eventContext.onRemoteButton('guide', null, 'press');
eventContext.onRemoteButton('guide', null, 'hold_start');
eventContext.onRemoteButton('guide', null, 'hold_stop');
eventContext.onRemoteButton('red', 398);
assert.deepEqual(events, [
  { event_type: 'guide', button: 'guide', action: 'press' },
  { event_type: 'guide_hold_start', button: 'guide', action: 'hold_start' },
  { event_type: 'guide_hold_stop', button: 'guide', action: 'hold_stop' },
  { event_type: 'red', button: 'red', action: 'press' }
]);
eventContext.mqttClient.connected = false;
eventContext.onRemoteButton('guide', null, 'hold_start');
assert.strictEqual(events.length, 4, 'disconnected events are not retained for replay');
console.log('  ✓ mapped presses retain legacy names and hold start/stop publish distinct names without retain');

console.log('ALL test-mqtt-remote.js assertions passed!\n');
