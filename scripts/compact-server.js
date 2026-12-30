// Build time only. V8 on the TV keeps the loaded module source in memory.
// Leave names and expressions intact, and escape non-ASCII so the source
// can use V8's one-byte string representation.
'use strict';

const fs = require('fs');
const path = require('path');
const terser = require('terser');

const TERSER_OPTS = {
  ecma: 5,
  compress: false,
  mangle: false,
  format: { ascii_only: true, comments: 'some', keep_numbers: true, keep_quoted_props: true }
};
const VERSION_RE = /^var TVWEB_VERSION = '([^']+)';/m;

function englishHash(s) {
  let h = 0x811c9dc5;
  const buf = Buffer.from(s, 'utf16le');
  for (let i = 0; i < buf.length; i += 2) {
    h ^= buf[i] | (buf[i + 1] << 8);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function defaultMapsDir() {
  return path.join(__dirname, '../dist/server-maps');
}

function assertStaged(target, liveDir, label) {
  if (!target || fs.realpathSync(target) === fs.realpathSync(liveDir)) {
    throw new Error('Expected a staged ' + label + ' directory');
  }
}

async function compactLib(libDir, opts) {
  assertStaged(libDir, path.join(__dirname, '../server/lib'), 'server/lib');
  if (path.basename(libDir) !== 'lib') {
    throw new Error('Expected a staged server/lib directory');
  }
  // Keep maps on the build machine for looking up TV stack traces.
  const maps = (opts && opts.mapsDir) || defaultMapsDir();
  fs.mkdirSync(maps, { recursive: true });
  for (const name of fs.readdirSync(libDir)) {
    if (!name.endsWith('.js')) continue;
    const file = path.join(libDir, name);
    const result = await terser.minify(
      { [name]: fs.readFileSync(file, 'utf8') },
      Object.assign({}, TERSER_OPTS, {
        sourceMap: { filename: name },
        format: Object.assign({}, TERSER_OPTS.format)
      })
    );
    if (result.map) fs.writeFileSync(path.join(maps, name + '.map'), result.map);
    fs.writeFileSync(file, result.code + '\n');
  }
}

async function compactTvweb(file, opts) {
  const liveTvweb = path.join(__dirname, '../server/tvweb.js');
  if (!file || fs.realpathSync(file) === fs.realpathSync(liveTvweb)) {
    throw new Error('Expected a staged server/tvweb.js file');
  }
  const src = fs.readFileSync(file, 'utf8');
  const m = VERSION_RE.exec(src);
  if (!m) throw new Error('no TVWEB_VERSION in ' + file);
  const verLine = "var TVWEB_VERSION = '" + m[1] + "';";
  // Keep the line's newline in place so original line numbers stay unchanged,
  // and emit verLine via format.preamble so Terser shifts tvweb.js.map to match.
  const replaced = src.replace(VERSION_RE, '');
  const result = await terser.minify(
    { 'tvweb.js': replaced },
    Object.assign({}, TERSER_OPTS, {
      sourceMap: { filename: 'tvweb.js' },
      format: Object.assign({}, TERSER_OPTS.format, { preamble: verLine })
    })
  );
  const out = result.code + '\n';
  if (!VERSION_RE.test(out.slice(0, 256)) || (out.match(/^var TVWEB_VERSION = '[^']+';/gm) || []).length !== 1) {
    throw new Error('failed to preserve unique TVWEB_VERSION in ' + file);
  }
  const maps = (opts && opts.mapsDir) || defaultMapsDir();
  fs.mkdirSync(maps, { recursive: true });
  if (result.map) fs.writeFileSync(path.join(maps, 'tvweb.js.map'), result.map);
  fs.writeFileSync(file, out);
}

function compactI18n(i18nDir) {
  if (!fs.existsSync(i18nDir)) return;
  for (const name of fs.readdirSync(i18nDir)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(i18nDir, name);
    const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
    const out = {};
    for (const key of Object.keys(entries)) {
      const entry = entries[key];
      if (entry && typeof entry === 'object' && typeof entry.from === 'string') {
        const next = {};
        for (const k of Object.keys(entry)) {
          if (k !== 'from') next[k] = entry[k];
        }
        next.h = englishHash(entry.from);
        out[key] = next;
      } else {
        out[key] = entry;
      }
    }
    fs.writeFileSync(file, JSON.stringify(out));
  }
}

async function compactServer(serverDir, opts) {
  assertStaged(serverDir, path.join(__dirname, '../server'), 'server');
  const libDir = path.join(serverDir, 'lib');
  if (fs.existsSync(libDir)) await compactLib(libDir, opts);
  const tvweb = path.join(serverDir, 'tvweb.js');
  if (fs.existsSync(tvweb)) await compactTvweb(tvweb, opts);
  const i18nDir = path.join(serverDir, 'assets', 'i18n');
  if (!(opts && opts.i18n === false) && fs.existsSync(i18nDir)) compactI18n(i18nDir);
}

async function compact(dir, opts) {
  if (!dir) throw new Error('Expected a staged server or server/lib directory');
  if (path.basename(dir) === 'lib' && !fs.existsSync(path.join(dir, 'tvweb.js'))) {
    await compactLib(dir, opts);
  } else {
    await compactServer(dir, opts);
  }
}

module.exports = {
  compactServer: compactServer,
  compactLib: compactLib,
  compactTvweb: compactTvweb,
  compactI18n: compactI18n,
  englishHash: englishHash
};

if (require.main === module) {
  const args = process.argv.slice(2);
  let i18n = true;
  let dir = '';
  for (const arg of args) {
    if (arg === '--no-i18n') i18n = false;
    else if (!dir) dir = arg;
  }
  compact(dir, { i18n: i18n }).catch(function (err) {
    console.error(err);
    process.exitCode = 1;
  });
}
