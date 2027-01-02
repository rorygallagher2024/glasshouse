/* Polling while the dashboard's browser tab is in the background. */
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
if (parseInt(process.versions.node, 10) < 12) process.exit(0);

function source(file) {
  return fs.readFileSync(path.join(__dirname, '../server/assets/ui', file + '.js'), 'utf8');
}
var main = source('main');
var polling = main.slice(main.indexOf('let pollTimer'), main.indexOf('let recSetupItems'));
function noop() {}
['picture', 'audio', 'game'].forEach(function (tab) {
  var listeners = {}, timers = [], reads = [];
  function arm(fn) { timers.push(fn); return fn; }
  function cancel(fn) { timers = timers.filter(function (other) { return fn !== other; }); }
  var context = {
    document: { hidden: false, addEventListener: function (name, fn) { listeners[name] = fn; } },
    activeTab: tab, setInterval: arm, clearInterval: cancel, setTimeout: arm, clearTimeout: cancel,
    tick: noop, cpuPanelOpen: noop, stopCpuPolling: noop, loadGame: noop,
    pollFps: function () { reads.push('game'); },
    loadAudio: function () { reads.push('audio'); context.audioPolling(true); },
    loadPicture: function () { reads.push('picture'); context.picturePolling(true); }
  };
  var name = tab + 'Polling';
  var fn = source(tab).match(new RegExp('function ' + name + '\\(on\\) \\{[^]*?\\n\\}'))[0];
  vm.runInNewContext('var pictureTimer, cardShowing, audioTimer, gameTimer, audioArmTimer, audioArmed;\n' + fn + '\n' + polling, context);
  context.startPolling();
  context[name](true);
  assert.strictEqual(timers.length, 2, tab);
  reads = [];
  context.document.hidden = true;
  listeners.visibilitychange();
  assert.strictEqual(timers.length, 0, tab);
  context[name](true); // A late response tries to rearm its timer.
  assert.strictEqual(timers.length, 0, tab);
  assert.deepEqual(reads, []);
  context.document.hidden = false;
  listeners.visibilitychange();
  assert.deepEqual(reads, [tab]);
  assert.strictEqual(timers.length, 2, tab);
});
