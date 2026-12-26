// readouts.js runs in the browser, which supports newer syntax than the TV.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
if (Number(process.versions.node.split('.')[0]) >= 16) {
  var context = {
    q: function () { return {}; },
    t: function (key, english) { return english; }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/readouts.js'), 'utf8'), context);
  function series() { return vm.runInContext('overviewSamples', context); }
  var record = context.recordOverview;
  var trend = context.overviewTrend;
  assert.strictEqual(trend('cpu'), '');
  record(0, 25, 50, 80, 0);
  record(2000, 30, 55, 80, null);
  assert.strictEqual(trend('net'), '', 'missing rates are not zero');
  record(4000, 35, 60, 80, 400);
  assert(trend('net').indexOf('L240 3"') < 0, 'a missing rate breaks the line');
  assert(trend('cpu').indexOf('L240 33') >= 0, 'the next processor reading joins the line');
  record(30000, null, 60, 80, 0);
  assert.strictEqual(trend('cpu'), '');
  assert(trend('mem').indexOf('M240 ') >= 0, 'a suspended dashboard starts a new segment');
  record(62000, 0, 0, 0, 0);
  assert.strictEqual(series()[0].time, 2000, 'only the last minute remains');
  assert(!/NaN|Infinity/.test(trend('net')));
  record(1, 10, 10, 10, 10);
  assert.strictEqual(series().length, 1, 'clock going backwards clears the series');
  console.log('test-metrics-overview.js passed');
}
