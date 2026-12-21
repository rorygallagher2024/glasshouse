// Run the reading selection from the saver against the TV fixtures without Qt.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var qml = fs.readFileSync(path.join(__dirname, '../server/assets/screensavers/vitals/main.qml'), 'utf8');
var state = { pages: [], changing: 0 };
vm.runInNewContext(qml.slice(qml.indexOf('function known('), qml.indexOf('function poll(')), state);
function titles() {
  return state.pages.map(function (page) { return page.title; }).join(',');
}
var data = require('./fixtures/stats-c4-webos9.json');
state.collect(data);
assert.strictEqual(titles().split(',').slice(0, 6).join(','), 'OLED panel,Processor,Memory,Network,Picture,Remote battery');
var size = state.pages.length;
assert.ok(size > 6);
for (var i = 0; i < size * 6; i++) {
  state.changing = i % 6;
  var before = titles().split(',');
  state.rotateReading();
  var after = titles();
  assert.strictEqual(after.split(',')[i % 6], before[6]);
  assert.strictEqual(after.split(',').sort().join(','), before.sort().join(','));
  state.collect(data);
  assert.strictEqual(titles(), after);
}
state.collect({});
assert.strictEqual(state.pages.length, 0);
state.collect({ load: 0, volume: 0, remote: { battery: 0 } });
state.rotateReading();
assert.strictEqual(titles(), 'Processor,Remote battery');
assert.strictEqual(state.pages[1].value, '0%');
state.collect(require('./fixtures/stats-b8-webos4.json'));
assert.strictEqual(titles().indexOf('Remote battery'), -1);
assert.ok(titles().indexOf('Sound') !== -1);
console.log('Panel vitals rotates unique readings and adapts to missing sensors.');
