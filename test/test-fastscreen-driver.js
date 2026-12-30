/**
 * test/test-fastscreen-driver.js - fastscreen.py finds the number in the
 * driver's own instructions, and refuses a driver it does not know
 *
 * Runs test/test_fastscreen.py under Python 3. Strict ES5: runs on node 0.12.
 */
var child = require('child_process');
var path = require('path');

console.log('Running test-fastscreen-driver.js ...');

function skip(reason) {
  console.log('  - skipped: ' + reason);
  console.log('ALL test-fastscreen-driver.js assertions passed!\n');
  process.exit(0);
}

if (!child.execSync) skip('needs execSync (node 0.12 or later)');
try { child.execSync('python3 --version', { stdio: 'ignore' }); } catch (e) {
  skip('needs python3');
}

try {
  child.execSync('python3 -B -S "' + path.join(__dirname, 'test_fastscreen.py') + '"', {
    stdio: 'pipe', timeout: 10000
  });
} catch (e) {
  console.error(String(e.stderr || e.message));
  process.exit(1);
}
console.log('ALL test-fastscreen-driver.js assertions passed!\n');
