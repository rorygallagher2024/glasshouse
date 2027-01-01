var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

// The dashboard's scripts run in a modern browser, not the TV's legacy Node runtime.
if (Number(process.versions.node.split('.')[0]) < 16) {
  console.log('test-sysinfo-ui.js: browser renderer skipped on legacy Node');
  process.exit(0);
}

var context = {
  document: { addEventListener: function () {}, querySelectorAll: function () { return []; } },
  q: function () { return { addEventListener: function () {} }; },
  esc: function (s) { return String(s); },
  remoteModel: function () { return ''; },
  t: function (key, english, values) {
    return english.replace(/\{(\w+)\}/g, function (_, name) { return values[name]; });
  }
};
vm.createContext(context);
var ui = path.join(__dirname, '../server/assets/ui');
var storage = fs.readFileSync(path.join(ui, 'storage.js'), 'utf8');
// Only the size: the rest of storage.js wants the page.
vm.runInContext(/function storSize\(kb\) \{[\s\S]*?\n\}/.exec(storage)[0], context);
vm.runInContext(fs.readFileSync(path.join(ui, 'sysinfo.js'), 'utf8'), context);

function rows(flashWritten) {
  var out = {};
  context.sysinfoHtml({}, { storage: '8 GB', flashWritten: flashWritten })
    .replace(/prot-title">([^<]*)<\/div>(?:<div class="prot-desc">([^<]*)<\/div>)?<\/div><div class="[^"]*">(?:<span[^>]*>)?([^<]*)/g,
      function (_, title, desc, value) { out[title] = [value, desc]; });
  return out;
}

var c2 = rows({ kb: 479351806, since: '2022-01', days: 1825 });
assert.strictEqual(c2['Written to flash'][0], '457.1 GB');
assert.strictEqual(c2['Written a day, on average'][0], '257 MB');
assert.ok(/2022$/.test(c2['Written a day, on average'][1]) && /January|1/.test(c2['Written a day, on average'][1]));
assert.deepEqual(Object.keys(c2).slice(0, 3), ['Storage', 'Written to flash', 'Written a day, on average'], 'beside Storage');

var undated = rows({ kb: 479351806, since: null, days: null });
assert.ok(undated['Written to flash'] && !undated['Written a day, on average'], 'no date, no average');
assert.deepEqual(Object.keys(rows(null)), ['Storage'], 'a TV with no count shows neither');
assert.deepEqual(Object.keys(rows(undefined)), ['Storage']);
console.log('test-sysinfo-ui.js passed');
