#!/usr/bin/env node
// The TV app's pause row offers **Off**, **On demand** and **Always**.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var sandbox = { window: {}, t: function (key, text) { return text; } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'server', 'assets', 'dashboard-iptv.js'), 'utf8'), sandbox);

var posted = [];
var tab = sandbox.window.TVWebIptvTab.install({
  finder: { lineup: function () { return null; } },
  head: function (label) { return { label: label, head: true }; },
  postJson: function (url, body) { posted.push([url, body.mode]); }
});

function pauseRow(mode) {
  var rows = tab.rows({ playlists: [{ id: 'a', label: 'A', kind: 'm3u', channels: 1, account: {} }],
    timeshift: { mode: mode, on: mode !== 'off' }, lineup: 0, selected: 0, maxSelected: 1 });
  return rows.filter(function (row) { return row.act === 'iptvPause'; })[0];
}

[['off', 'Off', 'demand'], ['demand', 'On demand', 'always'], ['always', 'Always', 'off']].forEach(function (c) {
  var row = pauseRow(c[0]);
  assert.strictEqual(row.value, c[1]);
  tab.act(row);
  assert.deepEqual(posted.pop(), ['/api/iptv/timeshift', c[2]]);
});
console.log('  \u2713 the pause row shows each mode and steps to the next');
