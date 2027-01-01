/*
 * lib/iptv-recordings.js - IPTV programmes recorded to a USB stick
 *
 * The owner asks, from Home's guide, for a programme to be recorded: one on
 * now, from now to its end, or one to come. Half a minute before it starts
 * a worker (lib/iptv-record-worker) has curl or wget write the channel's
 * MPEG-TS stream into a file in "Glasshouse recordings" on the stick, to
 * five minutes past the guide's end. One recording at a time: it takes one
 * of the account's streams, as a second TV watching would.
 *
 * The owner may have every episode of a programme recorded: a series, kept
 * in record-series.json as a channel and a title. lib/iptv finds its
 * episodes in the guide and adds each as a recording that names it (`sid`).
 * One of those taken off again is not added a second time.
 *
 * recordings.json, beside IPTV's settings, lists them: scheduled,
 * recording, done, cut (the server stopped under it) or failed. The files
 * stay on the stick until the recording is removed here; Home plays them
 * through /api/iptv/recording.
 *
 * Strict ES5: the server runs under node 0.12 on the TV.
 */
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var spawn = require('child_process').spawn;

var MB = 1024 * 1024;
var FOLDER = 'Glasshouse recordings';
var LEAD_MS = 30000;
var TAIL_MS = 5 * 60000;
var CHECK_MS = 10000;
var MAX = 100;
// The owner's margins, in minutes: before the start (none is the half minute above) and past the end.
var LEAD_MAX_MIN = 15, TAIL_MAX_MIN = 60;
var SERIES_MAX = 20, SERIES_SKIP_MAX = 60;
var SID_RE = /^s[0-9a-f]{8}$/;
var LONGEST_MS = 8 * 3600000;
// Left free on the stick, and the least worth starting on.
var SPARE_BYTES = 256 * MB;
var MIN_BYTES = 512 * MB;
// Under FAT32's 4 GB a file.
var PART_BYTES = 3500 * MB;
var HEAP_MB = 16;
var ID_RE = /^p[0-9a-f]{6,12}:[a-z][0-9a-z]{1,24}$/;
var RID_RE = /^r[0-9a-f]{8}$/;

var workerPath = path.join(__dirname, 'iptv-record-worker.js');
var nodePath = process.execPath;
var file = null;
var nowMs = Date.now;
var launchFn = function (fn) { fn(); };
/** @type {function(): (string|null)} */
var clientFn = function () { return null; };
/** @type {function(string): ({ url: string, format: string }|null)} */
var urlFn = function () { return null; };
/** @type {function(function(({ root: string, free: number }|null)): void): void} */
var stickFn = function (cb) { cb(null); };
var changedFn = function () {};
var ua = 'VLC/3.0.18 LibVLC/3.0.18';
var partBytes = PART_BYTES;
var statusMs = 0;

var leadMs = LEAD_MS, tailMs = TAIL_MS;
var seriesFile = null;
var series = [];     // { sid, id, channel, title, skip: [start, ...] }
var list = [];
var active = null;   // { rec, proc }
var timer = null, started = false;

function noop() {}

function valid(r) {
  return r && typeof r.rid === 'string' && RID_RE.test(r.rid) && typeof r.id === 'string' && ID_RE.test(r.id) &&
    typeof r.start === 'number' && typeof r.end === 'number' && r.end > r.start && typeof r.title === 'string' &&
    /^(scheduled|recording|done|cut|failed)$/.test(r.state);
}

function load() {
  if (!file) return [];
  try {
    var raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    var out = Object.prototype.toString.call(raw) === '[object Array]' ? raw.filter(valid).slice(0, MAX) : [];
    // The server stopped under it: what was written stays, and plays.
    out.forEach(function (r) { if (r.state === 'recording') r.state = r.bytes > 0 ? 'cut' : 'failed'; });
    return out;
  } catch (e) { return []; }
}

function save() {
  if (!file) return;
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify(list), { encoding: 'utf8', mode: 384 });
    fs.renameSync(file + '.tmp', file);
  } catch (e) { console.error('iptv: could not save the recordings: ' + e.message); }
}

function validSeries(x) {
  return x && typeof x.sid === 'string' && SID_RE.test(x.sid) && typeof x.id === 'string' && ID_RE.test(x.id) &&
    typeof x.title === 'string' && x.title.length > 0;
}

function loadSeries() {
  if (!seriesFile) return [];
  try {
    var raw = JSON.parse(fs.readFileSync(seriesFile, 'utf8'));
    var out = Object.prototype.toString.call(raw) === '[object Array]' ? raw.filter(validSeries).slice(0, SERIES_MAX) : [];
    out.forEach(function (x) {
      x.channel = typeof x.channel === 'string' ? x.channel : '';
      x.skip = Object.prototype.toString.call(x.skip) === '[object Array]' ? x.skip.filter(function (n) { return typeof n === 'number'; }).slice(-SERIES_SKIP_MAX) : [];
    });
    return out;
  } catch (e) { return []; }
}

function saveSeries() {
  if (!seriesFile) return;
  try {
    fs.writeFileSync(seriesFile + '.tmp', JSON.stringify(series), { encoding: 'utf8', mode: 384 });
    fs.renameSync(seriesFile + '.tmp', seriesFile);
  } catch (e) { console.error('iptv: could not save the series to record: ' + e.message); }
}

function bySid(sid) {
  for (var i = 0; i < series.length; i++) if (series[i].sid === sid) return series[i];
  return null;
}

// A programme's title as two of its episodes share it: case and spacing aside.
function sameTitle(a, b) {
  function plain(v) { return String(v || '').toLowerCase().replace(/\s+/g, ' ').replace(/^ | $/g, ''); }
  return plain(a) !== '' && plain(a) === plain(b);
}

function allSeries() {
  return series.map(function (x) { return { sid: x.sid, id: x.id, channel: x.channel, title: x.title }; });
}

/*
 * { id, title, channel, on }: every episode of that title on that channel is
 * recorded from now on; on false, or { sid, on: false }, no more of them.
 * Its recordings still to come go with it; those made stay.
 */
function setSeries(body) {
  var id = String(body && body.id || ''), title = text(body && body.title, 120);
  var had = body && body.sid ? bySid(String(body.sid)) : series.filter(function (x) { return x.id === id && sameTitle(x.title, title); })[0];
  if (body && body.on === false) {
    if (!had) return { ok: true, series: allSeries(), recordings: all() };
    series = series.filter(function (x) { return x !== had; });
    list = list.filter(function (r) { return !(r.sid === had.sid && r.state === 'scheduled'); });
    arm();
    saveSeries();
    save();
    changedFn();
    return { ok: true, series: allSeries(), recordings: all() };
  }
  if (had) return { ok: true, sid: had.sid, series: allSeries(), recordings: all() };
  if (!ID_RE.test(id) || !title) return { ok: false, error: 'series' };
  if (series.length >= SERIES_MAX) return { ok: false, error: 'series-full', max: SERIES_MAX };
  var made = { sid: 's' + crypto.randomBytes(4).toString('hex'), id: id, channel: text(body.channel, 80), title: title, skip: [] };
  series.push(made);
  saveSeries();
  changedFn();
  return { ok: true, sid: made.sid, series: allSeries(), recordings: all() };
}

// The series for lib/iptv to find episodes of: each with the starts not to add again.
function seriesRules() {
  return series.map(function (x) { return { sid: x.sid, id: x.id, title: x.title, channel: x.channel, skip: x.skip.slice() }; });
}

// Whether a programme is on the list already, whatever became of it.
function has(id, start) {
  return list.some(function (r) { return r.id === id && r.start === start; });
}

/*
 * The margins, in minutes: lead before a programme's start (0 is the half
 * minute a stream takes to come) and tail past its end.
 */
function setMargins(leadMin, tailMin) {
  var lead = Math.max(0, Math.min(LEAD_MAX_MIN, Math.round(Number(leadMin) || 0)));
  var tail = typeof tailMin === 'number' && tailMin >= 0 ? Math.min(TAIL_MAX_MIN, Math.round(tailMin)) : TAIL_MS / 60000;
  leadMs = lead > 0 ? lead * 60000 : LEAD_MS;
  tailMs = tail * 60000;
}

function byRid(rid) {
  for (var i = 0; i < list.length; i++) if (list[i].rid === rid) return list[i];
  return null;
}

function text(v, max) { return String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/^\s+|\s+$/g, '').slice(0, max); }

function two(n) { return (n < 10 ? '0' : '') + n; }

// A name a FAT stick takes: "2026-11-30 2130 Channel - Title.ts".
function fileName(r) {
  var d = new Date(r.start);
  var stamp = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + two(d.getMinutes());
  var name = (r.channel ? r.channel + ' - ' : '') + r.title;
  name = name.replace(/[\\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').slice(0, 80);
  return stamp + ' ' + (name || 'recording') + ' ' + r.rid.slice(1, 5) + '.ts';
}

function partPath(r, n) {
  if (!r.dir || !r.file) return null;
  return path.join(r.dir, n > 1 ? r.file.replace(/\.ts$/, '.part' + n + '.ts') : r.file);
}

/*
 * What is on the stick, read when a recording is stopped before its worker
 * says: its last count can be 5 s old, and a part it had just begun is not in
 * it at all.
 */
function measure(r) {
  var bytes = 0, parts = 0;
  for (var n = 1; n <= (r.parts || 1) + 1; n++) {
    var f = partPath(r, n), size = 0;
    try { size = f ? fs.statSync(f).size : 0; } catch (e) {}
    if (!size) break;
    bytes += size;
    parts = n;
  }
  if (parts) { r.bytes = bytes; r.parts = parts; }
}

function out(r) {
  var o = { rid: r.rid, id: r.id, channel: r.channel || '', title: r.title, start: r.start, end: r.end, state: r.state,
    bytes: r.bytes || 0, parts: r.parts || (r.file ? 1 : 0) };
  if (r.error) o.error = r.error;
  if (r.sid) o.series = true;
  return o;
}

function all() { return list.map(out); }

/*
 * { id: 'pl:key', start, end, title, channel }: a programme on now is
 * recorded from now. Refused where it overlaps another, where the channel
 * has no MPEG-TS stream to write, and with no stick to write to.
 */
function add(body, cb) {
  var t = nowMs();
  var r = body && { rid: 'r' + crypto.randomBytes(4).toString('hex'), id: String(body.id || ''), start: Number(body.start), end: Number(body.end),
    title: text(body.title, 120), channel: text(body.channel, 80), state: 'scheduled', bytes: 0 };
  if (!valid(r)) return cb({ ok: false, error: 'recording' });
  // One of a series' episodes, added by lib/iptv.
  if (body.sid && bySid(String(body.sid))) r.sid = String(body.sid);
  if (r.end <= t) return cb({ ok: false, error: 'ended' });
  if (r.end - Math.max(r.start, t) > LONGEST_MS) return cb({ ok: false, error: 'long' });
  var clash = list.filter(function (x) {
    // Each runs from its lead before the start to its tail past the end: two that share any of it cannot both record.
    return (x.state === 'scheduled' || x.state === 'recording') && x.start - leadMs < r.end + tailMs && r.start - leadMs < x.end + tailMs;
  })[0];
  if (clash) return cb({ ok: false, error: clash.id === r.id && clash.start === r.start ? 'already' : 'overlap', title: clash.title });
  var s = urlFn(r.id);
  if (!s) return cb({ ok: false, error: 'channel' });
  if (s.format !== 'ts') return cb({ ok: false, error: 'format' });
  if (list.length >= MAX) return cb({ ok: false, error: 'full', max: MAX });
  stickFn(function (stick) {
    if (!stick || stick.free < SPARE_BYTES + MIN_BYTES) return cb({ ok: false, error: 'no-stick' });
    list.push(r);
    list.sort(function (a, b) { return a.start - b.start; });
    save();
    changedFn();
    check();
    cb({ ok: true, rid: r.rid, recordings: all() });
  });
}

function killActive() {
  var a = active;
  active = null;
  if (!a || !a.proc) return;
  try { a.proc.stdin.end(); } catch (e) {}
  try { process.kill(-a.proc.pid, 'SIGKILL'); } catch (e2) {
    try { a.proc.kill('SIGKILL'); } catch (e3) {}
  }
}

// Taken off the list, stopped if it is recording, and its files off the stick.
function remove(body) {
  var r = body && byRid(String(body.rid || ''));
  if (!r) return { ok: false, error: 'recording' };
  if (active && active.rec === r) killActive();
  // An episode of a series taken off before it began is not added again.
  var from = r.sid && r.state === 'scheduled' ? bySid(r.sid) : null;
  if (from) {
    from.skip = from.skip.concat([r.start]).slice(-SERIES_SKIP_MAX);
    saveSeries();
  }
  list = list.filter(function (x) { return x !== r; });
  arm();
  for (var n = 1; n <= Math.max(1, r.parts || 1) + 1; n++) {
    var f = partPath(r, n);
    if (f) fs.unlink(f, noop);
  }
  save();
  changedFn();
  return { ok: true, recordings: all() };
}

// Stopped where it is: what is written stays, as a recording that plays.
function stopNow(body) {
  var r = body && byRid(String(body.rid || ''));
  if (!r || !active || active.rec !== r) return { ok: false, error: 'recording' };
  killActive();
  measure(r);
  finish(r, 'end');
  return { ok: true, recordings: all() };
}

function finish(r, why, code) {
  if (r.state !== 'recording') return;
  r.state = why === 'end' || why === 'full' ? 'done' : r.bytes > 0 ? 'cut' : 'failed';
  if (why !== 'end') r.error = why === 'full' ? 'full' : (why === 'failed' || why === 'exited') && code !== undefined && code !== null ? why + '-' + code : why;
  console.log('iptv: recording ' + r.rid + ' of ' + r.id + ' ' + r.state + (r.error ? ' (' + r.error + ')' : '') + ', ' + Math.round((r.bytes || 0) / MB) + ' MB');
  save();
  changedFn();
}

function begin(r) {
  var s = urlFn(r.id), client = clientFn();
  r.state = 'recording';
  r.bytes = 0;
  var slot = { rec: r, proc: null };
  active = slot;
  function fail(why) {
    if (active === slot) active = null;
    finish(r, why);
  }
  if (!s || s.format !== 'ts') return fail('format');
  if (!client) return fail('no-client');
  stickFn(function (stick) {
    if (active !== slot) return;
    if (!stick || stick.free < SPARE_BYTES + MIN_BYTES) return fail('no-stick');
    var dir = path.join(stick.root, FOLDER);
    try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, 493); } catch (e) { return fail('no-stick'); }
    r.dir = dir;
    r.file = fileName(r);
    r.parts = 1;
    save();
    changedFn();
    launchFn(function () {
      if (active !== slot) return;
      var child;
      try {
        var run = require('./children').withoutInherited(nodePath, ['--max_old_space_size=' + HEAP_MB, workerPath]);
        child = spawn(run.cmd, run.args, { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) { return fail('spawn'); }
      slot.proc = child;
      var rest = '';
      child.stdout.on('data', function (d) {
        rest += d;
        if (rest.length > 16384) rest = '';
        var i;
        while ((i = rest.indexOf('\n')) !== -1) {
          var m = null;
          try { m = JSON.parse(rest.slice(0, i)); } catch (e) {}
          rest = rest.slice(i + 1);
          if (!m) continue;
          if (m.s) { r.bytes = +m.s[0] || 0; r.parts = +m.s[1] || 1; }
          if (m.done) {
            r.bytes = +m.bytes || r.bytes || 0;
            r.parts = +m.parts || r.parts || 1;
            if (active === slot) active = null;
            finish(r, m.done, m.code);
          }
        }
      });
      child.stderr.on('data', function (d) { console.error('iptv: recording: ' + String(d).slice(0, 300).replace(/\s+$/, '')); });
      child.on('error', function () { fail('spawn'); });
      /*
       * close, not exit: on the TV's node the worker's exit was heard before
       * its last line, so a recording that ended for a reason of its own was
       * marked cut with none (a C6). What ended a worker that said nothing
       * is kept: its exit code, or the signal that killed it.
       */
      child.on('close', function (code, signal) {
        if (active === slot) { active = null; finish(r, 'exited', signal || code); }
      });
      child.stdin.on('error', noop);
      // Kept open: the worker exits when it closes, as when the server dies.
      child.stdin.write(JSON.stringify({ url: s.url, ua: ua, client: client, file: path.join(dir, r.file), until: r.end + tailMs,
        maxBytes: stick.free - SPARE_BYTES, partBytes: partBytes, statusMs: statusMs || undefined }) + '\n');
      console.log('iptv: recording ' + r.rid + ' of ' + r.id + ' started');
    });
  });
}

// One due is started; one whose time went by with the TV off is marked failed.
function check() {
  var t = nowMs(), dirty = false;
  list.forEach(function (r) {
    if (r.state !== 'scheduled') return;
    if (r.end <= t) { r.state = 'failed'; r.error = 'missed'; dirty = true; return; }
    if (r.start - leadMs <= t && !active) begin(r);
  });
  if (dirty) { save(); changedFn(); }
  arm();
}

/*
 * The check runs only while a recording is waiting to start: a TV with none
 * set, as most are, has no timer for them.
 */
function arm() {
  var waiting = started && list.some(function (r) { return r.state === 'scheduled'; });
  if (waiting && !timer) {
    timer = setInterval(check, CHECK_MS);
    if (timer.unref) timer.unref();
  } else if (!waiting && timer) {
    clearInterval(timer);
    timer = null;
  }
}

// A part's file for Home's player, or null: only inside the recording's own folder.
function filePath(rid, part) {
  var r = byRid(String(rid || '')), n = parseInt(part, 10) || 1;
  if (!r || !r.file || n < 1 || n > (r.parts || 1)) return null;
  var f = partPath(r, n);
  try { return f && fs.statSync(f).isFile() ? f : null; } catch (e) { return null; }
}

function start() {
  stop();
  started = true;
  check();
}

function stop() {
  started = false;
  arm();
  if (active) {
    var r = active.rec;
    killActive();
    if (r.state === 'recording') {
      measure(r);
      r.state = r.bytes > 0 ? 'cut' : 'failed';
      r.error = 'stopped';
      save();
    }
  }
}

/**
 * @param {{ file?: string, nowMs?: function(): number, launch?: function(function(): void): void,
 *   client?: function(): (string|null), url?: function(string): ({ url: string, format: string }|null),
 *   stick?: function(function(({ root: string, free: number }|null)): void): void, onChange?: function(): void,
 *   nodePath?: string, ua?: string, partBytes?: number, statusMs?: number, seriesFile?: string }} opts
 */
function init(opts) {
  opts = opts || {};
  file = opts.file || null;
  if (opts.nowMs) nowMs = opts.nowMs;
  if (opts.launch) launchFn = opts.launch;
  if (opts.client) clientFn = opts.client;
  if (opts.url) urlFn = opts.url;
  if (opts.stick) stickFn = opts.stick;
  if (opts.onChange) changedFn = opts.onChange;
  if (opts.nodePath) nodePath = opts.nodePath;
  if (opts.ua) ua = opts.ua;
  partBytes = opts.partBytes || PART_BYTES;
  statusMs = opts.statusMs || 0;
  active = null;
  list = load();
  seriesFile = opts.seriesFile || null;
  series = loadSeries();
  leadMs = LEAD_MS;
  tailMs = TAIL_MS;
}

module.exports = {
  FOLDER: FOLDER,
  LEAD_MS: LEAD_MS,
  TAIL_MS: TAIL_MS,
  LEAD_MAX_MIN: LEAD_MAX_MIN,
  TAIL_MAX_MIN: TAIL_MAX_MIN,
  init: init,
  all: all,
  add: add,
  has: has,
  setMargins: setMargins,
  setSeries: setSeries,
  allSeries: allSeries,
  seriesRules: seriesRules,
  sameTitle: sameTitle,
  remove: remove,
  stopNow: stopNow,
  filePath: filePath,
  check: check,
  armed: function () { return !!timer; },
  start: start,
  stop: stop
};
