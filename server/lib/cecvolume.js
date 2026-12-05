/*
 * lib/cecvolume.js - an external speaker's volume, read from the TV's own log of
 * HDMI-CEC messages
 *
 * Over ARC, LG's volume bar shows only the level the receiver or soundbar first
 * reported, though the speaker reports each change: a <Report Audio Status>
 * (opcode 0x7A) to the TV, which LG's CEC service writes to its message log as
 *
 *   [CECMSG] TM403901 RX507A1B
 *
 * (received, from 5, the audio system, to 0, the TV; the operand's low 7 bits
 * the level, 0x1B = 27, its top bit mute). This module follows that log and
 * hands each level on, for the remote key filter's bar to draw. Seen on a C4
 * (webOS 10.3.1) with a JBL MA710.
 *
 * The log is followed by fs.watch, so a level arrives as it is written, with a
 * poll every POLL_MS as the backstop where a watch is missing or has stopped.
 * LG rotates the log: a new file (another inode) or one shorter than what has
 * been read is read again from its start, and the old one is let go. At the
 * start only what is written from then on is read.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var util = require('./util');

var LOG_PATHS = ['/tmp/var/log/cecmessages', '/var/log/cecmessages'];
var POLL_MS = 1000;
var MAX_READ = 65536;
// A received <Report Audio Status> to the TV (0) or to all (F): RX, from, to, 7A, the status byte.
var REPORT_RE = /\[CECMSG\] TM\d+ RX[0-9A-F]([0F])7A([0-9A-F]{2})/i;

var path = null;
var onLevel = null;
var ino = -1;
var pos = 0;
var partial = '';
var watcher = null;
var pollTimer = null;
var reading = false;
var again = false;
// Bumped by each start and stop: a read still running from before is dropped when it answers.
var gen = 0;

// A log line's level, { level, muted }, or null where the line is not a
// <Report Audio Status> to the TV, or its level is not one: 0x7F is "unknown",
// which some receivers send while starting, and 101 to 126 are reserved.
function parseLine(line) {
  var m = REPORT_RE.exec(line);
  if (!m) return null;
  var b = parseInt(m[2], 16);
  if ((b & 0x7F) > 100) return null;
  return { level: b & 0x7F, muted: (b & 0x80) !== 0 };
}

function findLog() {
  for (var i = 0; i < LOG_PATHS.length; i++) {
    try { if (fs.statSync(LOG_PATHS[i]).isFile()) return LOG_PATHS[i]; } catch (e) { /* not here */ }
  }
  return null;
}

function unwatch() {
  if (watcher) { try { watcher.close(); } catch (e) {} watcher = null; }
}

function watch() {
  unwatch();
  try {
    watcher = fs.watch(path, { persistent: false }, function () { read(); });
    watcher.on('error', unwatch);
  } catch (e) { watcher = null; }
}

function lines(text) {
  text = partial + text;
  var parts = text.split('\n');
  partial = parts.pop();
  if (partial.length > MAX_READ) partial = '';
  for (var i = 0; i < parts.length; i++) {
    var r = parseLine(parts[i]);
    if (r && onLevel) onLevel(r);
  }
}

// Reads what has been added since the last read, one read at a time.
function read() {
  if (!path) return;
  if (reading) { again = true; return; }
  reading = true;
  var g = gen;
  fs.stat(path, function (err, st) {
    if (g !== gen) return;
    if (err) return done();
    if (st.ino !== ino || st.size < pos) {
      // Rotated: the new file from its start, watched afresh.
      ino = st.ino;
      pos = 0;
      partial = '';
      watch();
    }
    if (st.size <= pos) return done();
    var len = Math.min(st.size - pos, MAX_READ);
    fs.open(path, 'r', function (oerr, fd) {
      if (g !== gen) { if (!oerr) fs.close(fd, function () {}); return; }
      if (oerr) return done();
      var buf = util.allocBuffer(len);
      fs.read(fd, buf, 0, len, pos, function (rerr, n) {
        fs.close(fd, function () {});
        if (g !== gen) return;
        if (!rerr && n > 0) {
          pos += n;
          lines(buf.toString('utf8', 0, n));
        }
        done();
      });
    });
  });
  function done() {
    reading = false;
    if (again) { again = false; read(); }
  }
}

/*
 * opts.onLevel({ level, muted }) for each report, opts.path the log to follow
 * (the TV's own by default). Returns whether there is a log to follow.
 */
function start(opts) {
  opts = opts || {};
  stop();
  onLevel = typeof opts.onLevel === 'function' ? opts.onLevel : null;
  path = opts.path || findLog();
  if (!path) return false;
  try {
    var st = fs.statSync(path);
    ino = st.ino;
    pos = st.size;
  } catch (e) {
    ino = -1;
    pos = 0;
  }
  partial = '';
  watch();
  pollTimer = setInterval(read, opts.pollMs || POLL_MS);
  if (pollTimer.unref) pollTimer.unref();
  return true;
}

function stop() {
  gen++;
  unwatch();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  path = null;
  reading = false;
  again = false;
}

module.exports = {
  start: start,
  stop: stop,
  read: read,
  parseLine: parseLine,
  LOG_PATHS: LOG_PATHS
};
