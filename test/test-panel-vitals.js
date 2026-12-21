// Run the reading selection from the saver against the TV fixtures without Qt.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var qml = fs.readFileSync(path.join(__dirname, '../server/assets/screensavers/vitals/main.qml'), 'utf8');
// Node 0.10 copies vm globals. Keep the functions and the list they replace
// in one closure so the assertions see each refresh.
var readings = qml.slice(qml.indexOf('function known('), qml.indexOf('function poll('));
var state = new Function(
  'var pages = [], changing = 0, modelName, runtime;\n' + readings +
  '\nreturn { collect: collect, get pages() { return pages; },' +
  ' rotate: function (slot) { changing = slot; rotateReading(); } };'
)();
function titles() {
  return state.pages.map(function (page) { return page.title; }).join(',');
}
var data = require('./fixtures/stats-c4-webos9.json');
state.collect(data);
assert.strictEqual(titles().split(',').slice(0, 6).join(','), 'OLED panel,Processor,Memory,Network,Picture,Remote battery');
var size = state.pages.length;
assert.ok(size > 6);
for (var i = 0; i < size * 6; i++) {
  var before = titles().split(',');
  state.rotate(i % 6);
  var after = titles();
  assert.strictEqual(after.split(',')[i % 6], before[6]);
  assert.strictEqual(after.split(',').sort().join(','), before.sort().join(','));
  state.collect(data);
  assert.strictEqual(titles(), after);
}
state.collect({});
assert.strictEqual(state.pages.length, 0);
state.collect({ load: 0, volume: 0, remote: { battery: 0 } });
state.rotate(0);
assert.strictEqual(titles(), 'Processor,Remote battery');
assert.strictEqual(state.pages[1].value, '0%');
state.collect(require('./fixtures/stats-b8-webos4.json'));
assert.strictEqual(titles().indexOf('Remote battery'), -1);
assert.ok(titles().indexOf('Sound') !== -1);
console.log('Panel vitals rotates unique readings and adapts to missing sensors.');
