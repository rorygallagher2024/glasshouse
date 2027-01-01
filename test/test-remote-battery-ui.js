var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

// readouts.js runs in a modern browser, not the TV's legacy Node runtime.
if (Number(process.versions.node.split('.')[0]) < 16) {
  console.log('test-remote-battery-ui.js: browser renderer skipped on legacy Node');
  process.exit(0);
}

var html = fs.readFileSync(path.join(__dirname, '../server/assets/ui.html'), 'utf8');
var elements = {};
html.replace(/\bid="([^"]+)"/g, function (_, id) {
  elements[id] = { hidden: false, textContent: '', style: {}, setAttribute: function (name, value) { this[name] = value; } };
});
var context = {
  q: function (id) { assert.ok(elements[id], 'markup contains ' + id); return elements[id]; },
  t: function (key, english, values) {
    return english.replace(/\{(\w+)\}/g, function (_, name) { return values[name]; });
  }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/readouts.js'), 'utf8'), context);

context.renderRemoteBattery({ model: 'LGE MR25GA', battery: 46, batteryUpdatedAt: 1793718000000, connected: false });
assert.strictEqual(elements['remote-pct'].textContent, 46);
assert.strictEqual(elements['remote-name'].textContent, 'Magic Remote MR25GA', 'the model, on hovering over the drawing');
assert.strictEqual(elements['remote-pill'].textContent, 'Standby');
assert.strictEqual(elements.remoteblock.hidden, false);

context.renderRemoteBattery({ model: 'LGE MR24', battery: null, batteryStatus: 'waiting', connected: false });
assert.strictEqual(elements.remoteblock.hidden, true, 'hidden when no battery reading is available');

context.renderRemoteBattery({ model: 'Other remote', battery: null, batteryStatus: 'unsupported' });
assert.strictEqual(elements.remoteblock.hidden, true, 'hidden on unsupported TVs and remotes');

context.renderRemoteBattery({ model: 'LGE MR24', battery: 0, connected: true });
assert.strictEqual(elements['remote-pct'].textContent, 0);
assert.strictEqual(elements['remote-gauge-fill'].style.width, '0%');
assert.strictEqual(elements.remoteblock.hidden, false);
assert.strictEqual(elements['remote-pill'].textContent, 'Connected');

// Each remote in the catalogue has the body the Remote tab draws it with.
var css = fs.readFileSync(path.join(__dirname, '../server/assets/ui/ui.css'), 'utf8');
var bodies = /const family = model && \(\{([\s\S]*?)\}\)/.exec(fs.readFileSync(path.join(__dirname, '../server/assets/ui/apps.js'), 'utf8'))[1];
function bodyOf(model) {
  context.renderRemoteBattery({ model: model, battery: 50 });
  var body = elements['remote-art']['class'].replace('meter-device ', '');
  assert.ok(html.indexOf('<g class="art-' + body + '">') !== -1 && css.indexOf('#remote-art:not(.' + body + ') .art-' + body) !== -1, 'a drawing for ' + body);
  return body;
}
require('../server/lib/remotes.json').remotes.forEach(function (remote) {
  assert.strictEqual(bodyOf('LGE ' + remote.id), new RegExp('\\b' + remote.id + ": '(\\w+)'").exec(bodies)[1], remote.id);
});
['Other remote', undefined, 'MR15', 'LGE MR27GA'].forEach(function (model) { assert.strictEqual(bodyOf(model), 'generic', String(model)); });

// System info has the rest, and leaves out what the TV does not give.
context.document = { addEventListener: function () {} };
context.esc = String;
vm.runInContext(fs.readFileSync(path.join(__dirname, '../server/assets/ui/sysinfo.js'), 'utf8'), context);
var info = context.sysinfoHtml({ remote: { model: 'LGE MR22N', firmware: '21.50', signal: 'weak', battery: 0, batteryUpdatedAt: 1793718000000 } }, {});
['Magic Remote', '>MR22N<', '>21.50<', 'Signal strength', '>Weak<', '>0%<', 'Last read: '].forEach(function (text) {
  assert.ok(info.indexOf(text) !== -1, 'System info has ' + text);
});
info = context.sysinfoHtml({ remote: { model: 'LGE MR18', battery: null } }, {});
assert.ok(info.indexOf('>MR18<') !== -1 && !/Signal strength|Battery|Firmware/.test(info), 'only what is known');
assert.strictEqual(context.sysinfoHtml({ remote: null }, {}), '', 'nothing without a remote');

context.renderRemoteBattery(null);
assert.strictEqual(elements.remoteblock.hidden, true);
assert.strictEqual(elements['control-remote'], undefined, 'not duplicated on Control tab');
console.log('test-remote-battery-ui.js passed');
