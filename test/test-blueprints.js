/*
 * test/test-blueprints.js - the Home Assistant blueprints: every input is
 * declared and used, each names its own address, and the dashboard and the docs
 * link each one. Their templates are not run; that takes Home Assistant.
 */
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.join(__dirname, '..');
var dir = 'blueprints/automation/glasshouse/';
var page = fs.readFileSync(path.join(root, 'server/assets/ui.html'), 'utf8');
var docs = fs.readFileSync(path.join(root, 'docs/ha/automations.md'), 'utf8');
var files = fs.readdirSync(path.join(root, dir)).filter(function (f) { return /\.yaml$/.test(f); });
assert.ok(files.length >= 5);

files.forEach(function (f) {
  var text = fs.readFileSync(path.join(root, dir, f), 'utf8');
  var split = text.search(/^mode:/m);
  assert.ok(split > 0, f + ': the form comes before the mode');
  var used = {}, declared = {}, m, re = /!input (\w+)/g;
  while ((m = re.exec(text))) used[m[1]] = true;
  // An input has a selector one step in from its name; a section has inputs instead.
  text.slice(0, split).split('\n').forEach(function (line, i, all) {
    var at = /^( +)(\w+):$/.exec(line);
    if (!at) return;
    for (var n = i + 1; n < all.length; n++) {
      var deeper = /^( *)\S/.exec(all[n]);
      if (!deeper) continue;
      if (deeper[1].length <= at[1].length) break;
      if (deeper[1].length === at[1].length + 2 && /^ +selector:/.test(all[n])) declared[at[2]] = true;
    }
  });
  assert.deepEqual(Object.keys(used).sort(), Object.keys(declared).sort(), f + ': the inputs used are the ones declared');
  assert.ok(text.indexOf('source_url: https://github.com/rorygallagher2024/glasshouse/blob/main/' + dir + f + '\n') > 0, f + ': its own address');
  var link = 'https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=' +
    encodeURIComponent('https://raw.githubusercontent.com/rorygallagher2024/glasshouse/main/' + dir + f);
  assert.ok(page.indexOf('href="' + link + '"') > 0, f + ': on the Home Assistant tab');
  assert.ok(docs.indexOf('(' + link + ')') > 0, f + ': in the docs');
});
// And no link to one that is not there.
var linked = page.match(/blueprints%2Fautomation%2Fglasshouse%2F[\w-]+\.yaml/g);
assert.strictEqual(linked.length, files.length);
console.log('test-blueprints: ok');
