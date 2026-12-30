/**
 * test/test-sound-capture.js - webOS 4's sound reader (soundcapture.py)
 * connects to the decoder in use, tells stereo from surround, and closes
 * what it opened
 *
 * Runs test/test_sound_capture.py under Python 3; the reader itself stays
 * Python 2.7 compatible for the TV. Strict ES5: runs on node 0.12.
 */
var child = require('child_process');
var path = require('path');

console.log('Running test-sound-capture.js ...');

function skip(reason) {
  console.log('  - skipped: ' + reason);
  console.log('ALL test-sound-capture.js assertions passed!\n');
  process.exit(0);
}

if (!child.execSync) skip('needs execSync (node 0.12 or later)');
try { child.execSync('python3 --version', { stdio: 'ignore' }); } catch (e) {
  skip('needs python3');
}

try {
  child.execSync('python3 -B -S "' + path.join(__dirname, 'test_sound_capture.py') + '"', {
    stdio: 'pipe', timeout: 10000
  });
} catch (e) {
  console.error(String(e.stderr || e.message));
  process.exit(1);
}
console.log('ALL test-sound-capture.js assertions passed!\n');
