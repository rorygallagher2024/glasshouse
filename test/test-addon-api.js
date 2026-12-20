#!/usr/bin/env node
/*
 * test-addon-api.js - add-on API level 2 (docs/development/addon-api.json)
 * stays served and documented: every route is still answered in routes.js,
 * every control action still handled in controls.js, and both are listed in
 * WRITING-ADDONS.md. A route or action that has to go needs a new level, and
 * add-ons built for the old one a way to say so.
 */
var fs = require('fs');
var path = require('path');
var assert = require('assert');

var root = path.join(__dirname, '..');
var api = JSON.parse(fs.readFileSync(path.join(root, 'docs/development/addon-api.json'), 'utf8'));
var libDir = path.join(root, 'server/lib');
var routes = fs.readdirSync(libDir)
  .filter(function (f) { return f === 'routes.js' || /^routes-.*\.js$/.test(f); })
  .map(function (f) { return fs.readFileSync(path.join(libDir, f), 'utf8'); })
  .join('\n');
var controls = fs.readFileSync(path.join(root, 'server/lib/controls.js'), 'utf8');
var doc = fs.readFileSync(path.join(root, 'docs/development/WRITING-ADDONS.md'), 'utf8');
var addons = require('../server/lib/addons');

assert.strictEqual(api.level, addons.API_LEVEL, 'addon-api.json is for the level lib/addons.js serves');
assert.ok(api.routes.length > 0 && api.controlActions.length > 0);

api.routes.forEach(function (r) {
  assert.ok(routes.indexOf("pathname === '" + r.path + "'") !== -1, r.path + ' is still answered in routes.js');
  assert.ok(doc.indexOf('`' + r.method + ' ' + r.path) !== -1, r.method + ' ' + r.path + ' is listed in WRITING-ADDONS.md');
});
api.controlActions.forEach(function (a) {
  assert.ok(controls.indexOf("case '" + a + "':") !== -1, a + ' is still handled in controls.js');
  assert.ok(doc.indexOf('`' + a + '`') !== -1, a + ' is listed in WRITING-ADDONS.md');
});

console.log('test-addon-api.js: ' + api.routes.length + ' routes and ' + api.controlActions.length + ' actions checked');
