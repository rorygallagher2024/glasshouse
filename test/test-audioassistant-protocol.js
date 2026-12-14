'use strict';
// Exercise the actual worker entry point without a microphone or TV commands.
var assert = require('assert');
var path = require('path');
var execFile = require('child_process').execFile;
var worker = path.join(__dirname, '../server/lib/audioassistant.py');
var probe = [
  'import sys, runpy',
  'worker = runpy.run_path(sys.argv[1])',
  'main = worker["main"]',
  'import inspect',
  'assert list(inspect.signature(worker["trial"]).parameters) == ["kind"]',
  'def measure(name):',
  '    if name=="wake": raise ValueError("wake")',
  '    print("OPEN")',
  '    print("CLOSED")',
  '    return {"values":[1,2],"value":15}',
  'assert main("sweep", measure)==0',
  'assert main("wake", measure)==1'
].join('\n');
execFile('python3', ['-c', probe, worker], function (err, stdout) {
  assert.ifError(err);
  var lines = stdout.trim().split(/\r?\n/);
  assert.strictEqual(lines.length, 4);
  assert.strictEqual(lines[0], 'OPEN');
  assert.strictEqual(lines[1], 'CLOSED');
  assert.strictEqual(lines[2].slice(0, 7), 'RESULT ');
  var result = JSON.parse(lines[2].slice(7));
  assert.strictEqual(result.value, 15);
  assert.strictEqual(JSON.stringify(result.values), '[1,2]');
  assert.strictEqual(lines[3], 'wake');
});
