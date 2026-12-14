'use strict';
// Exercise the actual worker entry point without a microphone or TV commands.
var assert = require('assert');
var path = require('path');
var spawnSync = require('child_process').spawnSync;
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
var result = spawnSync('python3', ['-c', probe, worker], { encoding:'utf8' });
assert.strictEqual(result.status, 0, result.stderr);
var lines = result.stdout.trim().split(/\r?\n/);
assert.strictEqual(lines.length, 4);
assert.deepStrictEqual(lines.slice(0, 2), ['OPEN', 'CLOSED']);
assert.strictEqual(lines[2].slice(0, 7), 'RESULT ');
assert.deepStrictEqual(JSON.parse(lines[2].slice(7)), {values:[1,2],value:15});
assert.strictEqual(lines[3], 'wake');
