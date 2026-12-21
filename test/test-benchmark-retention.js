// The benchmark runs on the computer and only needs Python's standard library.
var child = require('child_process');
var path = require('path');
if (!child.execSync) {
  console.log('Retention benchmark tests need Node 0.12 or later.');
} else {
  try {
    child.execSync('python3 --version', { stdio: 'ignore' });
  } catch (e) {
    console.log('Retention benchmark tests need Python 3.');
    process.exit(0);
  }
  child.execFileSync('python3', ['-B', path.join(__dirname, 'test_benchmark_retention.py')]);
}
