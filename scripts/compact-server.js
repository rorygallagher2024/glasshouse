// Build time only. V8 on the TV keeps the loaded module source in memory.
// Leave names and expressions intact, and escape non-ASCII so the source
// can use V8's one-byte string representation.
'use strict';

const fs = require('fs');
const path = require('path');
const terser = require('terser');

async function compact(dir) {
  if (!dir || path.basename(dir) !== 'lib' ||
      fs.realpathSync(dir) === fs.realpathSync(path.join(__dirname, '../server/lib'))) {
    throw new Error('Expected a staged server/lib directory');
  }
  // Keep maps on the build machine for looking up TV stack traces.
  const maps = path.join(__dirname, '../dist/server-maps');
  fs.mkdirSync(maps, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.js')) continue;
    const file = path.join(dir, name);
    const result = await terser.minify({ [name]: fs.readFileSync(file, 'utf8') }, {
      sourceMap: { filename: name },
      ecma: 5,
      compress: false,
      mangle: false,
      format: { ascii_only: true, comments: 'some', keep_numbers: true, keep_quoted_props: true }
    });
    fs.writeFileSync(path.join(maps, name + '.map'), result.map);
    fs.writeFileSync(file, result.code + '\n');
  }
}

compact(process.argv[2]).catch(function (err) {
  console.error(err);
  process.exitCode = 1;
});
