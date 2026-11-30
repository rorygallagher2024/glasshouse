/*
 * lib/iptv-record-worker.js - records an Internet TV programme to a USB stick
 *
 * A child of the server (lib/iptv-recordings). curl or wget writes the
 * provider's MPEG-TS stream straight into the file: the bytes pass through
 * neither this process nor the server. A dropped download is asked for
 * again and goes on in the same file, until the programme's end. A file
 * that reaches partBytes is closed and the next part begun, as FAT32 holds
 * no file over 4 GB.
 *
 * stdin: one JSON line { url, ua, client, file, until, maxBytes, partBytes };
 *   it exits when stdin closes, as when the server dies or stops it.
 * stdout, a JSON line each: { child }, { s: [bytes, parts] } every 5 s,
 *   { done: 'end'|'full'|'failed'|'no-client', bytes, parts, code? }.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var spawn = require('child_process').spawn;

var STATUS_MS = 5000;
// A dropped download is asked for again, waiting a little longer each time;
// the count starts over once one has written something.
var RETRY_MS = [1000, 2000, 4000, 8000, 15000];
var RETRIES = 8;

var job = null;
var proc = null;
var part = 1;
var doneBytes = 0;      // parts already closed
var tries = 0;
var ended = false;
var statusTimer = null, untilTimer = null, retryTimer = null;

function say(o) { try { process.stdout.write(JSON.stringify(o) + '\n'); } catch (e) {} }

function partFile(n) { return n === 1 ? job.file : job.file.replace(/\.ts$/, '.part' + n + '.ts'); }

function sizeOf(f) { try { return fs.statSync(f).size; } catch (e) { return 0; } }

function total() { return doneBytes + sizeOf(partFile(part)); }

function killProc() {
  var p = proc;
  proc = null;
  if (p) try { p.kill('SIGKILL'); } catch (e) {}
}

function quit(why, code) {
  if (ended) return;
  ended = true;
  clearInterval(statusTimer);
  clearTimeout(untilTimer);
  clearTimeout(retryTimer);
  killProc();
  var o = { done: why, bytes: total(), parts: sizeOf(partFile(part)) || part === 1 ? part : part - 1 };
  if (code !== undefined) o.code = code;
  say(o);
  // The line out before the exit.
  setTimeout(function () { process.exit(why === 'end' || why === 'full' ? 0 : 1); }, 50);
}

function run() {
  if (ended) return;
  if (Date.now() >= job.until) return quit('end');
  var bin = job.client, wget = /wget$/.test(bin), fd;
  try { fd = fs.openSync(partFile(part), 'a'); } catch (e) { return quit('failed', 'open'); }
  var args = wget
    ? ['-q', '-T', '20', '-U', job.ua, '-O', '-', '--', job.url]
    : ['-sS', '-f', '-L', '--max-redirs', '5', '--proto', '=http,https', '--proto-redir', '=http,https',
       '--connect-timeout', '10', '--speed-limit', '1', '--speed-time', '20', '-A', job.ua, '--', job.url];
  var child, before = sizeOf(partFile(part));
  try { child = spawn(bin, args, { stdio: ['ignore', fd, 'ignore'] }); } catch (e) {
    try { fs.closeSync(fd); } catch (e2) {}
    return quit('no-client');
  }
  // The child has its own copy.
  try { fs.closeSync(fd); } catch (e3) {}
  proc = child;
  say({ child: child.pid });
  child.on('error', function () {});
  child.on('close', function (code, signal) {
    if (ended || proc !== child) return;
    proc = null;
    // Into the server's log: why a download ended, by its exit code or signal alone.
    try { process.stderr.write('download ended (' + (signal || code) + ') after ' + Math.round((sizeOf(partFile(part)) - before) / 1048576) + ' MB, try ' + (tries + 1) + '\n'); } catch (e) {}
    if (sizeOf(partFile(part)) > before) tries = 0;
    if (++tries > RETRIES) return quit('failed', code === null ? 'signal' : code);
    retryTimer = setTimeout(run, RETRY_MS[Math.min(tries - 1, RETRY_MS.length - 1)]);
  });
}

function status() {
  if (ended) return;
  var here = sizeOf(partFile(part));
  if (doneBytes + here >= job.maxBytes) return quit('full');
  if (here >= job.partBytes) {
    // The next part: a moment of the programme goes with the change.
    killProc();
    doneBytes += here;
    part++;
    clearTimeout(retryTimer);
    run();
  }
  say({ s: [doneBytes + sizeOf(partFile(part)), part] });
}

var input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (d) {
  if (job) return;
  input += d;
  var nl = input.indexOf('\n');
  if (nl === -1) return;
  try { job = JSON.parse(input.slice(0, nl)); } catch (e) { process.exit(2); }
  if (!job || typeof job.url !== 'string' || typeof job.file !== 'string' || !/\.ts$/.test(job.file) || !(job.until > 0)) process.exit(2);
  job.maxBytes = job.maxBytes > 0 ? job.maxBytes : Infinity;
  job.partBytes = job.partBytes > 0 ? job.partBytes : 3500 * 1024 * 1024;
  untilTimer = setTimeout(function () { quit('end'); }, Math.max(0, job.until - Date.now()));
  statusTimer = setInterval(status, job.statusMs || STATUS_MS);
  run();
});
process.stdin.on('end', function () { quit('stopped'); });
process.stdin.on('error', function () { quit('stopped'); });
