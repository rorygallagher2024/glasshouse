/*
 * lib/iptv-worker.js - one IPTV job in a process of its own
 *
 * Started by lib/iptv.js as `node iptv-worker.js`, in its own process group,
 * under nice where the TV has it. The job comes as one JSON line on stdin;
 * the worker answers with short JSON lines on stdout ({"child":pid},
 * {"progress":..}, then {"done":true,..} or {"error":{code,status}}) and
 * exits. stdin closing means the server has gone: the worker kills its
 * download and exits too.
 *
 * Everything that reads the owner's provider data runs here, never in the
 * server: downloading the playlist and guide, parsing them, writing the
 * snapshot files, fetching logos, and browsing or searching the index. The
 * server reads only the small files a job publishes (meta.json, groups.json,
 * added.json, nownext.json, a result file), each held under a byte limit here.
 *
 * Downloads go through curl or wget (node 0.12 cannot speak the TLS most
 * servers use) and are parsed as they arrive, so a 200 MB guide is never on
 * disk whole. Errors are codes, never a provider's or curl's own words, which
 * can carry the URL and with it the account's password.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var crypto = require('crypto');
var path = require('path');
var urlLib = require('url');
var zlib = require('zlib');
var spawn = require('child_process').spawn;
var StringDecoder = require('string_decoder').StringDecoder;
var parse = require('./iptv-parse');
var dmm = require('./iptv-dmm');
var allocBuffer = require('./util').allocBuffer;
var pack = require('./iptv-pack');
var guidesLib = require('./iptv-guides');

var MB = 1024 * 1024;
var CEIL = {
  // A full lineup carries its channel names and groups to the worker.
  jobBytes: 4 * MB,
  downloadBytes: 300 * MB,
  unzippedBytes: 1536 * MB,
  // Files the server reads.
  metaBytes: 16 * 1024,
  groupsBytes: 384 * 1024,
  // A lineup of 6,000 channels, about 250 bytes each.
  addedBytes: 3 * MB,
  nownextBytes: 2 * MB,
  // The guides' channels, for the owner to choose from: about 30,000 of them.
  guideListBytes: 2 * MB,
  // The entry of each channel of the lineup.
  guideInfoBytes: 3 * MB,
  resultBytes: 96 * 1024,
  streamBytes: 4 * 1024,
  // A DASH channel's DRM settings (lib/iptv-drm): a licence address, its headers and PlayReady's custom data.
  dashBytes: 12 * 1024,
  catchupBytes: 4 * 1024,
  logoBytes: 256 * 1024,
  logosTotal: 32 * MB
};
// A group section carries at most this many of its group's channels.
var GROUP_MAX = 2000;
var LINEUP_MAX = 6000;
// New logos fetched in one select job; the rest wait for the next (added.json logosLeft).
var LOGOS_PER_RUN = 300;
// Channels that are not favourites keep a shorter guide: the lineup can be 6,000 of them.
var GUIDE_LINEUP_AHEAD_MS = 26 * 3600000;
var GUIDE_LINEUP_PROGS = 80;
var GUIDE_LINEUP_DESC = 160;
// nownext.json: from an hour back, for a programme still running, to this far ahead.
var NOWNEXT_AHEAD_MS = 6 * 3600000;
var NOWNEXT_BACK_MS = 3600000;
var NOWNEXT_LIMIT = 12;
// The guide's window: what the grid can show.
var GUIDE_BACK_MS = 2 * 3600000;
// A channel with an archive keeps its past programmes as far back as the provider keeps them, to this many days.
var ARCHIVE_DAYS_MAX = 7;
var DAY_MS = 24 * 3600000;
var GUIDE_AHEAD_MS = 48 * 3600000;
var PAGE = 50;
var PAGE_MAX = 200;
var SEARCH_MAX = 100;
// Between two requests to a provider: at most two a second (short EPG, logos).
var REQUEST_GAP_MS = 500;

var job = null;
var children = [];
// Bytes this job has written, against the room the server found for it (job.diskLimit).
var written = 0;

function charge(bytes) {
  written += bytes;
  if (job && job.diskLimit && written > job.diskLimit) throw fail('disk');
}
var finished = false;
var umask = 63; // 077

// ---------------------------------------------------------------- protocol

function say(obj) {
  var line = JSON.stringify(obj);
  if (line.length > 4000) line = JSON.stringify({ progress: { truncated: true } });
  try { process.stdout.write(line + '\n'); } catch (e) {}
}

function afterGap(fn) { setTimeout(fn, typeof job.requestGapMs === 'number' ? job.requestGapMs : REQUEST_GAP_MS); }

function killChildren() {
  children.forEach(function (c) { try { c.kill('SIGKILL'); } catch (e) {} });
  children = [];
}

function finish(err, result) {
  if (finished) return;
  finished = true;
  killChildren();
  if (err) {
    var code = typeof err === 'string' ? err : err.code === 'ENOSPC' || err.code === 'EDQUOT' ? 'disk'
      : (err.code && /^[a-z\-]+$/.test(err.code) ? err.code : 'failed');
    var out = { code: code };
    if (err.status) out.status = err.status;
    if (err.retryAfter) out.retryAfter = err.retryAfter;
    if (err.detail) out.detail = String(err.detail).slice(0, 40);
    // A crash's own message names a file at most, never a URL.
    if (code === 'failed' && err.message) console.error('iptv-worker: ' + String(err.message).replace(/https?:\/\/\S+/g, '<url>').slice(0, 200));
    say({ error: out });
  } else {
    result = result || {};
    result.done = true;
    say(result);
  }
  // Let stdout drain before going.
  setTimeout(function () { process.exit(err ? 1 : 0); }, 50);
}

function fail(code, extra) {
  var e = new Error(code);
  /** @type {any} */ var any = e;
  any.code = code;
  if (extra) for (var k in extra) any[k] = extra[k];
  return e;
}

// ---------------------------------------------------------------- files

function mkdirs(dir) {
  if (fs.existsSync(dir)) return;
  mkdirs(path.dirname(dir));
  try { fs.mkdirSync(dir, 448); } catch (e) { if (!fs.existsSync(dir)) throw e; }
}

function rmTree(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (n) { rmTree(path.join(p, n)); });
    try { fs.rmdirSync(p); } catch (e) {}
  } else {
    try { fs.unlinkSync(p); } catch (e) {}
  }
}

// A file the server will read, refused when over its limit.
function writeLimited(file, text, limit) {
  var bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > limit) throw fail('limit-output', { detail: path.basename(file) });
  charge(bytes);
  fs.writeFileSync(file, text, { encoding: 'utf8', mode: 384 });
}

// Lines written in batches with writeSync: a worker may block on its own disk.
function Writer(file) {
  this.fd = fs.openSync(file, 'w', 384);
  this.buf = '';
}
Writer.prototype.line = function (s) {
  this.buf += s + '\n';
  if (this.buf.length > 65536) this.flush();
};
Writer.prototype.flush = function () {
  if (this.buf) {
    charge(Buffer.byteLength(this.buf, 'utf8'));
    fs.writeSync(this.fd, this.buf);
  }
  this.buf = '';
};
Writer.prototype.close = function () {
  this.flush();
  fs.closeSync(this.fd);
};

// Each line of a file, read in blocks, to fn; fn returning false stops early.
function eachLine(file, fn) {
  var fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) { return false; }
  var buf = allocBuffer(65536), rest = '', n, stop = false;
  var dec = new StringDecoder('utf8');
  try {
    while (!stop && (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      var s = rest + dec.write(buf.slice(0, n));
      var start = 0, i;
      while ((i = s.indexOf('\n', start)) !== -1) {
        if (fn(s.slice(start, i)) === false) { stop = true; break; }
        start = i + 1;
      }
      rest = s.slice(start);
    }
    if (!stop && rest) fn(rest);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

// ---------------------------------------------------------------- downloads

/** @param {boolean} [curlOnly] */
function clientFor(curlOnly) {
  var list = (job.clients || []).concat(['/usr/bin/curl', '/usr/local/bin/curl', '/opt/homebrew/bin/curl', '/usr/bin/wget', '/bin/wget']);
  for (var i = 0; i < list.length; i++) {
    if (curlOnly && isWget(list[i])) continue;
    try { if (list[i] && fs.existsSync(list[i])) return list[i]; } catch (e) {}
  }
  return null;
}

function isWget(bin) { return /wget$/.test(bin); }

// A value inside the double quotes of a curl config line.
function curlConfigQuote(s) {
  return String(s).replace(/[\r\n]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/*
 * Streams url to sink.push(text) and sink.end(). A gzip body, told by its
 * first bytes rather than its name or headers, is unzipped on the way.
 * opts: maxBytes, timeoutS, binary (sink.push gets Buffers, no unzip).
 * cb(err) with a code: network, timeout, http (status), login (401/403),
 * busy (429, retryAfter), limit-download, limit-unzipped, empty.
 */
function download(url, opts, sink, cb) {
  var retried = false;
  function start() {
    // LG's node 8.12.0 runs a fork handler that calls uv_close on handles
    // still closing; a timer runs after libuv's closing phase, whereas
    // setImmediate runs before it (see lib/children.js drainLaunches).
    setTimeout(function () {
      downloadOnce(url, opts, sink, function (err, aborted) {
        if (aborted && !retried) {
          retried = true;
          return setTimeout(start, 200);
        }
        cb(err);
      });
    }, 0);
  }
  start();
}

function downloadOnce(url, opts, sink, cb) {
  var bin = clientFor(!!opts.dmm);
  if (!bin) return cb(fail('no-client'));
  var hdrFile = path.join(job.tmp || '/tmp', 'h-' + process.pid + '-' + Date.now());
  var maxBytes = opts.maxBytes || CEIL.downloadBytes;
  var ua = job.ua || 'Glasshouse';
  /*
   * A login for this one request (an Enigma2 receiver's OpenWebif asks for
   * HTTP Basic). curl reads it from its stdin and wget from a private 0600
   * wgetrc so the password is on no command line, where every process can read it.
   */
  var auth = opts.auth && opts.auth.user ? opts.auth : null;
  var viaStdin = !isWget(bin) && (!!auth || opts.post !== undefined);
  var wgetRc = null, spawnEnv = null;
  if (isWget(bin) && auth) {
    wgetRc = path.join(job.tmp || '/tmp', 'w-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2));
    var wu = String(auth.user).replace(/[\r\n]/g, ''), wp = String(auth.pass || '').replace(/[\r\n]/g, '');
    try {
      fs.writeFileSync(wgetRc, 'http_user = ' + wu + '\nhttp_password = ' + wp + '\nauth_no_challenge = on\n', { mode: 384 });
    } catch (e) { return cb(fail('no-client')); }
    /** @type {Object<string, string | undefined>} */
    var env = {};
    for (var ek in process.env) env[ek] = process.env[ek];
    env.WGETRC = wgetRc;
    spawnEnv = env;
  }
  // Disable curlrc for DMM so it cannot re-enable redirects or verbose output.
  var curlStart = opts.dmm ? ['-q', '-sS', '-f'] : ['-sS', '-f', '-L', '--max-redirs', opts.noRedirect ? '0' : '5'];
  var args = isWget(bin)
    ? ['-q', '-T', '60', '-U', ua, '-O', '-', '--', url]
    : curlStart.concat(['--proto', '=http,https', '--proto-redir', '=http,https',
       '--connect-timeout', '20', '--speed-limit', '256', '--speed-time', '60',
       '--max-time', String(opts.timeoutS || 600), '-A', ua, '-D', hdrFile],
      auth ? ['--basic'] : [], viaStdin ? ['-K', '-'] : [], ['--', url]);
  var child;
  try { child = spawn(bin, args, { stdio: [viaStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'], env: spawnEnv || process.env }); } catch (e) {
    if (wgetRc) { try { fs.unlinkSync(wgetRc); } catch (e2) {} }
    return cb(fail('no-client'));
  }
  if (viaStdin) {
    var config = auth ? 'user = "' + curlConfigQuote(auth.user + ':' + (auth.pass || '')) + '"\n' : '';
    if (opts.post !== undefined) config += 'data = "' + curlConfigQuote(opts.post) + '"\n';
    child.stdin.on('error', function () {});
    child.stdin.end(config);
  }
  children.push(child);
  say({ child: child.pid });
  var bytes = 0, unzipped = 0, first = true, gunzip = null, stderr = '', done = false, sinkErr = null;
  var dec = new StringDecoder('utf8');

  function end(err, aborted) {
    if (done) return;
    done = true;
    children = children.filter(function (c) { return c !== child; });
    try { fs.unlinkSync(hdrFile); } catch (e) {}
    if (wgetRc) { try { fs.unlinkSync(wgetRc); } catch (e) {} }
    cb(err, aborted);
  }
  function feed(chunk) {
    if (sinkErr) return;
    try {
      if (opts.binary) sink.push(chunk);
      else sink.push(dec.write(chunk));
    } catch (e) {
      sinkErr = e;
      try { child.kill('SIGKILL'); } catch (x) {}
    }
  }
  child.stdout.on('data', function (chunk) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      sinkErr = fail('limit-download');
      try { child.kill('SIGKILL'); } catch (e) {}
      return;
    }
    if (first) {
      first = false;
      if (!opts.binary && chunk.length >= 2 && chunk[0] === 0x1f && chunk[1] === 0x8b) {
        gunzip = zlib.createGunzip();
        gunzip.on('data', function (d) {
          unzipped += d.length;
          if (unzipped > (opts.dmm ? maxBytes : CEIL.unzippedBytes)) {
            sinkErr = fail('limit-unzipped');
            try { child.kill('SIGKILL'); } catch (e) {}
            return;
          }
          feed(d);
        });
        // Nothing more drains, so a body held back is let through to its end.
        gunzip.on('error', function () { if (!sinkErr) sinkErr = fail('format', { detail: 'gzip' }); child.stdout.resume(); });
        gunzip.on('drain', function () { child.stdout.resume(); });
      }
    }
    // Held back while it is unzipped: a slow TV had the whole download waiting in memory.
    if (gunzip) { if (gunzip.write(chunk) === false && !sinkErr) child.stdout.pause(); }
    else feed(chunk);
  });
  child.stderr.on('data', function (d) { if (stderr.length < 2000) stderr += d; });
  child.on('error', function () { end(fail('no-client')); });
  child.on('close', function (code, signal) {
    // Only retry an early abort: a sink that has received bytes cannot be
    // replayed without duplicating playlist entries or corrupting the guide.
    if (signal === 'SIGABRT' && !bytes && !sinkErr) return end(fail('aborted'), true);
    var after = function () {
      if (opts.dmm) {
        var status = downloadStatus(hdrFile);
        if (status >= 300 && status < 400) return end(fail('http', { status: status }));
      }
      if (sinkErr) return end(sinkErr);
      if (code !== 0) return end(downloadError(bin, code, stderr, hdrFile));
      if (!bytes) return end(fail('empty'));
      try {
        if (!opts.binary) { var tail = dec.end(); if (tail) sink.push(tail); }
        if (sink.end) sink.end();
      } catch (e) { return end(e); }
      end(null);
    };
    if (gunzip && !sinkErr && code === 0) {
      gunzip.on('end', after);
      gunzip.on('error', after);
      gunzip.end();
    } else after();
  });
}

function downloadStatus(hdrFile) {
  var status = 0;
  try {
    fs.readFileSync(hdrFile, 'utf8').split('\n').forEach(function (line) {
      var match = /^HTTP\/[\d.]+\s+(\d{3})/.exec(line);
      if (match) status = +match[1];
    });
  } catch (e) {}
  return status;
}

// curl's and wget's failures as codes. Their messages are not passed on.
function downloadError(bin, code, stderr, hdrFile) {
  var text = String(stderr || '');
  var m = /returned error:?\s*(?:HTTP\/[\d.]+\s+)?([1-5]\d\d)/i.exec(text) || /\b(?:ERROR|error:? HTTP\/[\d.]+)\s+([1-5]\d\d)\b/i.exec(text);
  var status = m ? parseInt(m[1], 10) : 0;
  if (!status && code === 22) status = downloadStatus(hdrFile);
  if (status === 429) {
    var ra = 0;
    try {
      var h = /\nretry-after:\s*(\d+)/i.exec('\n' + fs.readFileSync(hdrFile, 'utf8'));
      if (h) ra = Math.min(86400, +h[1]);
    } catch (e) {}
    return fail('busy', { status: 429, retryAfter: ra || undefined });
  }
  if (status === 401 || status === 403) return fail('login', { status: status });
  if (status) return fail('http', { status: status });
  if (isWget(bin)) return fail(/timed out/i.test(text) ? 'timeout' : 'network');
  if (code === 28) return fail('timeout');
  if (code === 6 || code === 7 || code === 35 || code === 52 || code === 56) return fail('network');
  if (code === 63) return fail('limit-download');
  // The body ended before its Content-Length: cut off part way.
  if (code === 18) return fail('truncated');
  return fail('network', { detail: 'exit ' + code });
}

// A small JSON document, into memory: an account answer or a category list.
function getJson(url, maxBytes, cb, auth) {
  var text = '';
  download(url, { maxBytes: maxBytes, timeoutS: 60, auth: auth }, { push: function (s) { text += s; } }, function (err) {
    if (err) return cb(err);
    var doc;
    try { doc = JSON.parse(text); } catch (e) { return cb(fail('format', { detail: 'json' })); }
    cb(null, doc);
  });
}

// ---------------------------------------------------------------- playlist

function xtreamBase(src) {
  return String(src.server || '').replace(/\/+$/, '');
}

function xtreamApi(src, action, extra) {
  return xtreamBase(src) + '/player_api.php?username=' + encodeURIComponent(src.user) +
    '&password=' + encodeURIComponent(src.pass) + (action ? '&action=' + action : '') + (extra || '');
}

function xtreamStreamUrl(src, id, ext) {
  return xtreamBase(src) + '/live/' + encodeURIComponent(src.user) + '/' + encodeURIComponent(src.pass) + '/' + id + '.' + ext;
}

/*
 * index.tsv, one live channel a line:
 *   key group name number epgId logo flags dupe shift archive bitrate codec
 * flags: h needs headers, d DRM, u not http(s), r a radio station, c an M3U's own catch-up. dupe: "2/3" where entries
 * share name, group and tvg-id. archive: days of past programmes the
 * provider keeps (catch-up), on Xtream or as an M3U declares it. bitrate (kbps) and codec: a radio
 * station's, on Radio Browser.
 */
function indexLine(e) {
  var flags = (e.headers ? 'h' : '') + (e.drm ? 'd' : '') + (e.unsupported ? 'u' : '') + (e.radio ? 'r' : '') + (e.mpeg2 ? '2' : '') + (e.catchup ? 'c' : '');
  return [e.key, parse.cell(e.group, 120), parse.cell(e.name, 200), parse.cell(e.number, 12), parse.cell(e.tvgId, 200),
    parse.safeDerivedUrl(e.logo, !!job.allowLoopback) ? e.logo.replace(/\t/g, '') : '', flags, e.dupe || '', e.shift || '', e.archive || '', e.bitrate || '', e.codec || ''].join('\t');
}

function readIndexLine(line) {
  var p = line.split('\t');
  if (p.length < 7) return null;
  var br = parseInt(p[10], 10) || 0;
  return { key: p[0], group: p[1], name: p[2], number: p[3], epgId: p[4], logo: p[5], flags: p[6], dupe: p[7] || '', shift: parseFloat(p[8]) || 0,
    archive: Math.min(ARCHIVE_DAYS_MAX, parseInt(p[9], 10) || 0), bitrate: br >= 8 && br <= 2048 ? br : 0,
    codec: parse.codec(p[11]) };
}

function Groups() { this.order = []; this.counts = {}; this.radio = {}; }
Groups.prototype.add = function (g, radio) {
  if (!this.counts.hasOwnProperty(g)) { this.counts[g] = 0; this.radio[g] = 0; this.order.push(g); }
  this.counts[g]++;
  if (radio) this.radio[g]++;
};
// The groups of radio stations only, for the dashboard to list apart from the TV ones.
Groups.prototype.radioNames = function (max) {
  var self = this;
  return this.order.filter(function (g) { return self.radio[g] > 0 && self.radio[g] === self.counts[g]; }).slice(0, max);
};
Groups.prototype.list = function (max) {
  var self = this;
  return this.order.slice(0, max).map(function (g) { return { name: parse.clip(g, 80), count: self.counts[g] }; });
};

/*
 * groups.json: every group, its name as index.tsv has it (a group section
 * matches it exactly) and its count, in the provider's order. Too many to
 * fit lists fewer rather than refusing the snapshot.
 */
function writeGroups(dir, groups) {
  var list = groups.order.map(function (g) { return [g, groups.counts[g]]; });
  var text = JSON.stringify({ total: list.length, groups: list });
  while (Buffer.byteLength(text, 'utf8') > CEIL.groupsBytes && list.length > 100) {
    list = list.slice(0, Math.floor(list.length * 0.8));
    text = JSON.stringify({ total: groups.order.length, groups: list, cut: true });
  }
  writeLimited(path.join(dir, 'groups.json'), text, CEIL.groupsBytes);
}

function playlistJob(cb) {
  var src = job.source;
  if (src.kind === 'xtream') return xtreamPlaylist(src, cb);
  if (src.kind === 'enigma2') return enigma2Playlist(src, cb);
  if (src.kind === 'hdhomerun') return hdhomerunPlaylist(src, cb);
  if (src.kind === 'radiobrowser') return radioBrowserPlaylist(src, cb);
  m3uPlaylist(src, cb);
}

var RADIO_GENRES = [
  { name: 'News & Talk', re: /\b(news|talk|public radio|bbc|npr|speech|politics|info|current affairs|podcast|comedy)\b/i },
  { name: 'Sport', re: /\b(sport|sports|football|soccer|cricket|racing)\b/i },
  { name: '80s & Retro', re: /\b(50s|60s|70s|80s|90s|oldies|retro|classic hits|gold|nostalgia)\b/i },
  { name: 'Pop & Hits', re: /\b(pop|top 40|top hits|hits|chart|charts|chr|contemporary|adult contemporary|mainstream)\b/i },
  { name: 'Rock & Indie', re: /\b(rock|indie|alternative|metal|punk|grunge|classic rock|hard rock|britpop)\b/i },
  { name: 'Dance & Electronic', re: /\b(dance|electronic|edm|house|techno|trance|drum and bass|dnb|club|disco|synth)\b/i },
  { name: 'Jazz & Blues', re: /\b(jazz|blues|swing|smooth jazz|bossa)\b/i },
  { name: 'Classical', re: /\b(classical|orchestra|opera|symphony|baroque|piano|instrumental)\b/i },
  { name: 'Hip-Hop & R&B', re: /\b(hip[\s\-]?hop|rap|rnb|r&b|soul|funk|urban|motown|grime)\b/i },
  { name: 'Country & Folk', re: /\b(country|folk|americana|bluegrass|acoustic|celtic)\b/i },
  { name: 'Chill & Ambient', re: /\b(chill|chillout|ambient|lounge|lo[\s\-]?fi|lofi|relax|sleep|meditation|easy listening|smooth)\b/i },
  { name: 'World', re: /\b(world|latin|reggae|afrobeat|bollywood|asian|arabic|salsa|kpop)\b/i }
];

function radioGenre(tags) {
  var s = String(tags || '');
  for (var i = 0; i < RADIO_GENRES.length; i++) {
    if (RADIO_GENRES[i].re.test(s)) return RADIO_GENRES[i].name;
  }
  return 'General Radio';
}

// A country's stations from Radio Browser, the most played first, then those of the lineup no longer among them (job.keep).
var KEEP_IDS = 200, KEEP_NAMES = 20;

function radioBrowserPlaylist(src, cb) {
  var tmp = job.tmp;
  var index = new Writer(path.join(tmp, 'index.tsv'));
  var urls = new Writer(path.join(tmp, 'urls.tsv'));
  var groups = new Groups(), count = 0, dropped = 0, seen = {}, only = null;
  function station(s) {
    if (!s || typeof s !== 'object') return;
    var url = String(s.url_resolved || s.url || '').replace(/^\s+|\s+$/g, '');
    if (!/^https?:\/\//i.test(url)) { dropped++; return; }
    var name = String(s.name || '').replace(/\s+/g, ' ').trim();
    if (!name) { dropped++; return; }
    var uuid = String(s.stationuuid || '').replace(/[^0-9a-f]/gi, '').slice(0, 12).toLowerCase();
    var key = 'r' + (uuid || parse.sha1(url).slice(0, 12));
    if (seen[key] || (only && !only[key])) return;
    seen[key] = true;
    var group = radioGenre(s.tags);
    var logo = String(s.favicon || '').replace(/^\s+|\s+$/g, '');
    var br = parseInt(s.bitrate, 10) || 0;
    var e = { key: key, group: group, name: name, number: '', tvgId: '', logo: logo, radio: true, bitrate: br >= 8 && br <= 2048 ? br : 0,
      codec: parse.codec(s.codec) };
    groups.add(e.group, true);
    index.line(indexLine(e));
    urls.line(e.key + '\t' + url);
    // Its full id, to ask for it by once it has left the list.
    if (/^[0-9a-f-]{36}$/i.test(s.stationuuid || '')) urls.line(e.key + '.id\t' + s.stationuuid);
    if (++count % 500 === 0) say({ progress: { entries: count } });
    if (count > parse.LIMITS.entries) throw parse.LimitError('limit-entries');
  }
  function read(url, next) {
    var reader = new parse.JsonArrayReader(station);
    download(url, { maxBytes: CEIL.downloadBytes, timeoutS: 120 }, reader, function (err) {
      next(err || (reader.notArray() !== null ? fail('format', { detail: 'radiobrowser' }) : null));
    });
  }
  /*
   * The addresses of the lineup's stations the list does not have. By id where
   * the last read had them; one lost before ids were kept is looked up by name,
   * and not finding it is no failure.
   */
  function lostStations() {
    var host = /^(https?:\/\/[^\/]+\/json\/stations\/)(?:bycountrycodeexact\/([A-Za-z]{2}))?/.exec(src.url);
    var lost = host ? (job.keep || []).filter(function (k) { return !seen[k.key]; }) : [];
    if (!lost.length) return [];
    only = {};
    lost.forEach(function (k) { only[k.key] = true; });
    var ids = [], known = {}, out = [];
    if (job.prev) {
      eachLine(path.join(job.prev, 'urls.tsv'), function (l) {
        var m = /^(r[0-9a-f]{12})\.id\t([0-9a-f-]{36})$/i.exec(l);
        if (m && only[m[1]] && !known[m[1]]) { known[m[1]] = true; ids.push(m[2]); }
      });
    }
    for (var i = 0; i < ids.length; i += KEEP_IDS) out.push({ url: host[1] + 'byuuid?uuids=' + ids.slice(i, i + KEEP_IDS).join(','), optional: false });
    lost.filter(function (k) { return !known[k.key] && k.name; }).slice(0, KEEP_NAMES).forEach(function (k) {
      out.push({ url: host[1] + 'search?name=' + encodeURIComponent(k.name) + (host[2] ? '&countrycode=' + host[2].toUpperCase() : '') +
        '&limit=100&order=clickcount&reverse=true', optional: true });
    });
    return out;
  }
  read(src.url, function (err) {
    if (err || !count) return finish(err || fail('empty'));
    var asks = lostStations();
    (function next() {
      var ask = asks.shift();
      if (!ask) return finish(null);
      read(ask.url, function (err2) {
        if (err2 && !ask.optional) return finish(err2);
        next();
      });
    })();
  });
  function finish(err) {
    index.close(); urls.close();
    if (err) return cb(err);
    var meta = { kind: 'radiobrowser', at: Date.now(), channels: count, dropped: dropped,
      groupsTotal: groups.order.length, groups: groups.list(200), headers: 0, drm: 0, guideInPlaylist: false };
    var radioGroups = groups.radioNames(200);
    if (radioGroups.length) meta.radioGroups = radioGroups;
    writeMeta(tmp, meta);
    writeGroups(tmp, groups);
    cb(null, { channels: count, groups: groups.order.length });
  }
}

function m3uPlaylist(src, cb) {
  readM3uFeeds([{ url: src.url, name: src.name || 'Channel 1' }], 'm3u', cb);
}

function hdhomerunPlaylist(src, cb) {
  var text = '', host = urlLib.parse(src.server).hostname;
  download(src.server + '/lineup.json', { maxBytes: 1024 * 1024, timeoutS: 20 }, {
    push: function (chunk) { text += chunk; }, end: function () {}
  }, function (err) {
    if (err) return cb(err);
    var lineup;
    try { lineup = JSON.parse(text); } catch (e) { return cb(fail('format')); }
    if (!Array.isArray(lineup)) return cb(fail('format'));
    var lines = ['#EXTM3U'], seen = Object.create(null);
    lineup.forEach(function (channel) {
      if (!channel || channel.DRM || typeof channel.URL !== 'string' || typeof channel.GuideName !== 'string') return;
      var number = String(channel.GuideNumber || '');
      if (!/^\d{1,5}(?:\.\d{1,4})?$/.test(number) || seen[number]) return;
      var link = urlLib.parse(channel.URL);
      if (link.protocol !== 'http:' || link.hostname !== host || link.auth ||
          link.pathname !== '/auto/v' + number) return;
      var name = channel.GuideName.replace(/[\r\n\t\u0000]/g, ' ').trim();
      if (!name) return;
      seen[number] = channel.VideoCodec === 'MPEG2' ? 'mpeg2' : 'other';
      lines.push('#EXTINF:-1 tvg-chno="' + number + '",' + name, link.href);
    });
    readM3uFeeds([{ text: lines.join('\n') + '\n', fix: function (e) {
      e.mpeg2 = seen[e.number] === 'mpeg2';
    } }], 'hdhomerun', cb);
  });
}

/*
 * The entries of one or more M3U downloads, read in turn into one snapshot.
 * A feed may name the group its entries belong to, carry a login (auth) and
 * a fix(e) that changes an entry or returns false to leave it out. extraMeta
 * is added to meta.json.
 */
function readM3uFeeds(feeds, kind, cb, extraMeta) {
  var tmp = job.tmp;
  var entriesFile = path.join(tmp, 'entries.tmp');
  var w = new Writer(entriesFile);
  var fresh = [];
  var dupeCount = {};
  var guides = [];
  var count = 0, dropped = 0, sawHeader = false, nextFeed = 0;
  // A channel naming its own catch-up ends the header's for every channel that does not (lib/iptv-catchup).
  var ownCatchup = false;

  function readFeed() {
    if (nextFeed >= feeds.length) return finishFeeds();
    var feed = feeds[nextFeed++];
    var reader = new parse.M3uReader(function (e) {
      if (feed.group !== undefined) e.group = feed.group;
      if (feed.fix && feed.fix(e) === false) return;
      var dupeId = parse.sha1([e.name, e.group, e.tvgId].join('\u0001')).slice(0, 16);
      var ord = dupeCount[dupeId] = (dupeCount[dupeId] || 0) + 1;
      var digest = parse.urlDigest(feed.identity ? feed.identity(e) : e.url);
      var hint = feed.identity ? digest : parse.entryHint(e);
      fresh.push({ digest: digest, hint: hint });
      if (e.catchupOwn) ownCatchup = true;
      w.line([digest, hint, dupeId, ord, parse.cell(e.group, 120), parse.cell(e.name, 200), parse.cell(e.number, 12), parse.cell(e.tvgId, 200),
        parse.safeDerivedUrl(e.logo, !!job.allowLoopback) ? e.logo.replace(/\t/g, '') : '', (e.headers ? 'h' : '') + (e.drm ? 'd' : '') + (e.unsupported ? 'u' : '') + (e.radio ? 'r' : '') + (e.mpeg2 ? '2' : ''),
        e.shift || '', e.url.replace(/[\t\n]/g, ''), e.fallback || '', e.dash || '',
        e.catchup ? e.archive : '', e.catchup || '', e.catchupOwn ? 'o' : ''].join('\t'));
      if (++count % 20000 === 0) say({ progress: { entries: count } });
    }, feed.load ? undefined : function (u) {
      if (parse.safeDerivedUrl(u, !!job.allowLoopback) && guides.length < 4 && guides.indexOf(u) === -1) guides.push(u);
    });
    if (feed.text !== undefined) {
      reader.push(feed.text);
      reader.end();
      sawHeader = !!reader.seenHeader;
      return readFeed();
    }
    function loaded(err) {
      dropped += reader.dropped || 0;
      sawHeader = sawHeader || !!reader.seenHeader;
      if (err) { try { w.close(); } catch (e) {} return cb(err); }
      // A link to one stream: a channel of its own, named as its source is.
      if (reader.stream && feed.name) feeds.splice(nextFeed, 0, { text: '#EXTM3U\n#EXTINF:-1,' + parse.cell(feed.name) + '\n' + feed.url + '\n' });
      // Several downloads from one host: a request at a time, a pause between.
      if (nextFeed < feeds.length) return afterGap(readFeed);
      readFeed();
    }
    if (feed.load) return feed.load(reader, loaded);
    download(feed.url, { maxBytes: CEIL.downloadBytes, timeoutS: 600, auth: feed.auth }, reader, loaded);
  }

  function finishFeeds() {
    try { w.close(); } catch (e) {}
    if (!count) return cb(fail(sawHeader ? 'empty' : 'format', { detail: kind }));
    // Keys from the last snapshot, carried where the entry is the same one.
    var old = [];
    if (job.prev) {
      eachLine(path.join(job.prev, 'keys.tsv'), function (l) {
        var p = l.split('\t');
        if (p.length >= 3) old.push({ key: p[0], digest: p[1], hint: p[2] });
      });
    }
    var keys = parse.carryKeys(old, fresh);
    old = null;
    fresh = null;
    var index = new Writer(path.join(tmp, 'index.tsv'));
    var urls = new Writer(path.join(tmp, 'urls.tsv'));
    var keyFile = new Writer(path.join(tmp, 'keys.tsv'));
    var groups = new Groups(), i = 0, flagged = { headers: 0, drm: 0 };
    eachLine(entriesFile, function (l) {
      var p = l.split('\t');
      var key = keys[i++];
      var total = dupeCount[p[2]];
      var e = { key: key, group: p[4], name: p[5], number: p[6], tvgId: p[7], logo: p[8],
        headers: p[9].indexOf('h') !== -1, drm: p[9].indexOf('d') !== -1, unsupported: p[9].indexOf('u') !== -1, radio: p[9].indexOf('r') !== -1, mpeg2: p[9].indexOf('2') !== -1,
        dupe: total > 1 ? p[3] + '/' + total : '', shift: p[10] };
      var withCatchup = p[15] && (p[16] === 'o' || !ownCatchup);
      if (withCatchup) { e.archive = p[14]; e.catchup = true; }
      if (e.headers) flagged.headers++;
      if (e.drm) flagged.drm++;
      groups.add(e.group, e.radio);
      index.line(indexLine(e));
      // The backup is private too. Put it before its channel so selection can stop at the last primary.
      if (p[12]) urls.line(key + '.fallback\t' + p[12]);
      // A DASH channel's DRM (lib/iptv-drm), private as its link is: a licence's headers can carry a token.
      if (p[13]) urls.line(key + '.dash\t' + p[13]);
      // The playlist's own catch-up (lib/iptv-catchup), private too: a template can carry a token.
      if (withCatchup) urls.line(key + '.catchup\t' + p[15]);
      urls.line(key + '\t' + p[11]);
      keyFile.line(key + '\t' + p[0] + '\t' + p[1]);
    });
    index.close(); urls.close(); keyFile.close();
    try { fs.unlinkSync(entriesFile); } catch (e) {}
    if (guides.length) writeLimited(path.join(tmp, 'guides.txt'), guides.join('\n'), 16384);
    var meta = { kind: kind, at: Date.now(), channels: count, dropped: dropped, groupsTotal: groups.order.length,
      groups: groups.list(200), headers: flagged.headers, drm: flagged.drm, guideInPlaylist: guides.length > 0 };
    var radioGroups = groups.radioNames(200);
    if (radioGroups.length) meta.radioGroups = radioGroups;
    if (extraMeta) Object.keys(extraMeta).forEach(function (k) { meta[k] = extraMeta[k]; });
    writeMeta(tmp, meta);
    writeGroups(tmp, groups);
    cb(null, { channels: count, groups: groups.order.length });
  }

  readFeed();
}

function writeMeta(dir, meta) {
  var text = JSON.stringify(meta);
  // Very many groups: fewer listed rather than the snapshot refused.
  while (Buffer.byteLength(text, 'utf8') > CEIL.metaBytes && meta.groups.length > 10) {
    meta.groups = meta.groups.slice(0, Math.floor(meta.groups.length * 0.75));
    text = JSON.stringify(meta);
  }
  writeLimited(path.join(dir, 'meta.json'), text, CEIL.metaBytes);
}

function xtreamPlaylist(src, cb) {
  var tmp = job.tmp;
  getJson(xtreamApi(src), MB, function (err, doc) {
    if (err) return cb(err);
    var acct = parse.xtreamAccount(doc);
    if (!acct.ok) return cb(fail(acct.code, acct.status ? { detail: acct.status } : null));
    say({ progress: { account: true } });
    getJson(xtreamApi(src, 'get_live_categories'), 8 * MB, function (err2, cats) {
      if (err2) return cb(err2);
      var catNames = {}, catOrder = [];
      (Object.prototype.toString.call(cats) === '[object Array]' ? cats : []).forEach(function (c) {
        if (c && c.category_id !== undefined) {
          catNames[String(c.category_id)] = String(c.category_name || '');
          catOrder.push(String(c.category_id));
        }
      });
      var ext = parse.xtreamExtension(acct.formats);
      var index = new Writer(path.join(tmp, 'index.tsv'));
      var urls = new Writer(path.join(tmp, 'urls.tsv'));
      var groups = new Groups(), count = 0, dupeCount = {};
      var reader = new parse.JsonArrayReader(function (s) {
        if (!s || typeof s !== 'object' || s.stream_id === undefined) return;
        if (s.stream_type && s.stream_type !== 'live' && s.stream_type !== 'created_live' && s.stream_type !== 'radio_streams') return;
        var id = parseInt(s.stream_id, 10);
        if (!(id >= 0)) return;
        var e = { key: 'x' + id, group: catNames[String(s.category_id)] || '', name: String(s.name || ''),
          number: s.num !== undefined && s.num !== null ? String(s.num) : '', tvgId: String(s.epg_channel_id || ''),
          logo: String(s.stream_icon || ''), radio: s.stream_type === 'radio_streams',
          archive: String(s.tv_archive) === '1' ? Math.min(ARCHIVE_DAYS_MAX, parseInt(s.tv_archive_duration, 10) || 1) : 0 };
        var dupeId = parse.sha1([e.name, e.group, e.tvgId].join('\u0001')).slice(0, 16);
        e.ord = dupeCount[dupeId] = (dupeCount[dupeId] || 0) + 1;
        e.dupeId = dupeId;
        groups.add(e.group, e.radio);
        index.line(indexLine(e));
        urls.line(e.key + '\t' + xtreamStreamUrl(src, id, ext));
        if (++count % 20000 === 0) say({ progress: { entries: count } });
        if (count > parse.LIMITS.entries) throw parse.LimitError('limit-entries');
      });
      download(xtreamApi(src, 'get_live_streams'), { maxBytes: CEIL.downloadBytes, timeoutS: 600 }, reader, function (err3) {
        index.close(); urls.close();
        if (err3) return cb(err3);
        var other = reader.notArray();
        if (other !== null) {
          // An object where the list should be: a refusal some panels send with 200.
          var again = other && parse.xtreamAccount(other);
          return cb(fail(again && again.code === 'login' ? 'login' : 'format', { detail: 'streams' }));
        }
        if (!count) return cb(fail('empty'));
        // Duplicates are labelled "2 of 3" once every entry has been seen.
        var needDupes = false;
        for (var d in dupeCount) if (dupeCount[d] > 1) { needDupes = true; break; }
        if (needDupes) relabelDupes(path.join(tmp, 'index.tsv'), dupeCount);
        var meta = { kind: 'xtream', at: Date.now(), channels: count, dropped: 0, groupsTotal: groups.order.length,
          groups: groups.list(200), headers: 0, drm: 0, guideInPlaylist: false,
          account: { expires: acct.expires, maxConnections: acct.maxConnections, activeConnections: acct.activeConnections,
            trial: acct.trial, format: ext, formats: acct.formats, utcOffset: acct.utcOffset } };
        var radioGroups = groups.radioNames(200);
        if (radioGroups.length) meta.radioGroups = radioGroups;
        writeMeta(tmp, meta);
        writeGroups(tmp, groups);
        cb(null, { channels: count, groups: groups.order.length });
      });
    });
  });
}

// Writes the "n/total" column for Xtream entries that share name, group and guide id.
function relabelDupes(file, dupeCount) {
  var out = new Writer(file + '.new');
  var seen = {};
  eachLine(file, function (l) {
    var e = readIndexLine(l);
    if (!e) return;
    var dupeId = parse.sha1([e.name, e.group, e.epgId].join('\u0001')).slice(0, 16);
    var total = dupeCount[dupeId] || 1;
    var ord = seen[dupeId] = (seen[dupeId] || 0) + 1;
    var p = l.split('\t');
    p[7] = total > 1 ? ord + '/' + total : '';
    out.line(p.join('\t'));
  });
  out.close();
  fs.renameSync(file + '.new', file);
}

// ---------------------------------------------------------------- Enigma2

/*
 * A satellite or cable receiver running Enigma2 (OpenATV, OpenPLi, ...), read
 * through its OpenWebif like a playlist. Its bouquets are the groups. A
 * bouquet's channels come from the receiver's own M3U export, which already
 * has each channel's stream URL (its port is the receiver's own setting), its
 * picon and its service reference; that reference is the channel's guide id,
 * so the receiver's guide matches every channel it has one for, by id and not
 * by a name that may differ.
 */
var ENIGMA2_BOUQUETS_MAX = 200;
// The guide the receiver holds is as long as its broadcasters send: asked for a week.
var ENIGMA2_AHEAD_MS = 7 * 24 * 3600000;
var ENIGMA2_EVENTS_MAX = 2500;
var ENIGMA2_DESC_MAX = 240;
var ENIGMA2_EPG_TIMEOUT_S = 900;

function enigma2Url(src, p) {
  return String(src.server || '').replace(/\/+$/, '') + p;
}

function enigma2Auth(src) {
  return src && src.user ? { user: src.user, pass: src.pass || '' } : null;
}

function dmmRequests(src) {
  var session = null, auth = enigma2Auth(src);
  function open(cb) {
    var text = '';
    download(enigma2Url(src, '/web/session'), { auth: auth, dmm: true, maxBytes: 64 * 1024, timeoutS: 60 },
      { push: function (chunk) { text += chunk; } }, function (err) {
        if (err) return cb(err);
        try { session = dmm.session(text); } catch (e) { return cb(e); }
        cb(null);
      });
  }
  return function (endpoint, params, makeReader, maxBytes, cb) {
    var form = Object.keys(params).map(function (key) { return '&' + key + '=' + encodeURIComponent(params[key]); }).join('');
    function send(retry) {
      download(enigma2Url(src, '/web/' + endpoint), { auth: auth, dmm: true, maxBytes: maxBytes,
        timeoutS: endpoint === 'epgmulti' ? ENIGMA2_EPG_TIMEOUT_S : 60,
        post: 'sessionid=' + encodeURIComponent(session) + form }, makeReader(), function (err) {
        if (err && err.status === 412) {
          session = null;
          if (retry) return open(function (err2) { if (err2) cb(err2); else send(false); });
        }
        cb(err);
      });
    }
    if (session !== null) return send(true);
    open(function (err) { if (err) cb(err); else send(true); });
  };
}

function withoutUserInfo(u) {
  return String(u || '').replace(/^(https?:\/\/)[^\/?#@]*@/i, '$1');
}

// The characters a URL cannot carry as they are, in a picon's name for one.
function encodeUrlChars(u) {
  return String(u || '').replace(/[^\x21-\x7e]/g, function (c) {
    try { return encodeURIComponent(c); } catch (e) { return ''; }
  });
}

/*
 * The receiver's bouquets, [{ref, name}]: its TV bouquets, then its radio
 * ones ("<provider> - <anything>" named "<provider> Radio", whatever
 * language the receiver gave), services whose reference starts 1:7:, the rest being channels. OpenWebif
 * lists the TV ones with no reference asked, the radio ones under the radio
 * root, and names a radio bouquet 1:7:1 like a TV one; its M3U still gives its
 * radio services (1:0:2:), which stream from the same port. The TV list is
 * also the check that the address and login are right, which a 401 answers
 * as a login refused; radio bouquets that cannot be read are left out.
 */
var ENIGMA2_RADIO_ROOT = '1:7:2:0:0:0:0:0:0:0:FROM BOUQUET "bouquets.radio" ORDER BY bouquet';

function addBouquet(list, ref, name, radio) {
  if (!/^1:7:/.test(ref) || !name || list.length >= ENIGMA2_BOUQUETS_MAX) return;
  // The dashboard and Home read the part before a dash as a prefix.
  if (radio && name.indexOf(' - ') > 0) name = name.slice(0, name.indexOf(' - ')) + ' Radio';
  list.push(radio ? { ref: ref, name: name, radio: true } : { ref: ref, name: name });
}

function dmmBouquets(src, cb) {
  var request = dmmRequests(src);
  function read(radio, done) {
    var list;
    request('getservices', radio ? { sRef: ENIGMA2_RADIO_ROOT } : {}, function () {
      list = [];
      return new dmm.XmlReader('e2servicelist', 'e2service', function (s) {
        addBouquet(list, (s.e2servicereference || '').trim(), (s.e2servicename || '').trim(), radio);
      });
    }, 2 * MB, function (err) { done(err, list); });
  }
  read(false, function (err, tv) {
    if (err) return cb(err);
    read(true, function (err2, radio) {
      cb(null, err2 ? tv : tv.concat(radio.slice(0, ENIGMA2_BOUQUETS_MAX - tv.length)), request);
    });
  });
}

function enigma2Bouquets(src, cb) {
  var list = [];
  function reader(radio) {
    return new parse.JsonArrayReader(function (s) {
      if (!s || typeof s !== 'object') return;
      addBouquet(list, String(s.servicereference || ''), String(s.servicename || ''), radio);
    });
  }
  var tv = reader(false);
  var auth = enigma2Auth(src);
  download(enigma2Url(src, '/api/getservices'), { maxBytes: 2 * MB, timeoutS: 60, auth: auth }, tv, function (err) {
    if (err && err.status === 404) return dmmBouquets(src, cb);
    if (err) return cb(err);
    if (tv.notArray() !== null) return cb(fail('format', { detail: 'bouquets' }));
    var count = list.length, radio = reader(true);
    download(enigma2Url(src, '/api/getservices?sRef=' + encodeURIComponent(ENIGMA2_RADIO_ROOT)), { maxBytes: 2 * MB, timeoutS: 60, auth: enigma2Auth(src) }, radio, function (err2) {
      if (err2 || radio.notArray() !== null) list.length = count;
      cb(null, list);
    });
  });
}

/*
 * Whether the receiver serves HLS, as OpenWebif's WebTV page says: openATV's
 * HLS server (enigma2-live555, HLS in Transcoding Settings) puts its address
 * into the page's player setup, empty when it is off. { port, path }, or
 * null: off, an older OpenWebif, or an address with a login, which the TV's
 * player cannot send. Its own port is never asked: any request there starts
 * the receiver's encoder.
 */
var ENIGMA2_HLS_PAGE_MAX = 64 * 1024;
function enigma2Hls(src, cb) {
  var text = '';
  var sink = { push: function (t) { if (text.length < ENIGMA2_HLS_PAGE_MAX) text += t; } };
  download(enigma2Url(src, '/ajax/webtv'), { maxBytes: ENIGMA2_HLS_PAGE_MAX, timeoutS: 30, auth: enigma2Auth(src) }, sink, function (err) {
    if (err) return cb(null);
    cb(enigma2HlsFrom(text));
  });
}
function enigma2HlsFrom(text) {
  var m = /playerObj\.setup\(\s*'[^']*'\s*,\s*'[^']*'\s*,\s*'([^']*)'/.exec(String(text || ''));
  if (!m || !m[1]) return null;
  var u = urlLib.parse(m[1]);
  if (u.auth || u.protocol !== 'http:') return null;
  var port = +(u.port || 80), name = String(u.pathname || '').replace(/^\//, '').replace(/\.m3u8$/i, '');
  if (!(port > 0 && port < 65536) || !/^[A-Za-z0-9._-]{1,64}$/.test(name)) return null;
  return { port: port, path: name };
}

/*
 * Whether the receiver can transcode a channel, as OpenWebif's /api/about
 * says (info.transcoding, from the box's own capabilities). Its encoder's
 * port is never asked here: a request there starts the encoder.
 */
var ENIGMA2_ABOUT_MAX = 256 * 1024;
function enigma2Transcoding(src, cb) {
  var text = '';
  var sink = { push: function (t) { if (text.length < ENIGMA2_ABOUT_MAX) text += t; } };
  download(enigma2Url(src, '/api/about'), { maxBytes: ENIGMA2_ABOUT_MAX, timeoutS: 30, auth: enigma2Auth(src) }, sink, function (err) {
    if (err) return cb(false);
    cb(enigma2TranscodingFrom(text));
  });
}
function enigma2TranscodingFrom(text) {
  try { return JSON.parse(text).info.transcoding === true; } catch (e) { return false; }
}

function enigma2Playlist(src, cb) {
  enigma2Bouquets(src, function (err, bouquets, request) {
    if (err) return cb(err);
    if (!bouquets.length) return cb(fail('empty', { detail: 'bouquets' }));
    if (request) return dmmPlaylist(src, bouquets, request, cb);
    var auth = enigma2Auth(src);
    var feeds = bouquets.map(function (b) {
      var position = 0;
      return {
        url: enigma2Url(src, '/web/services.m3u?bRef=' + encodeURIComponent(b.ref)),
        auth: auth,
        group: b.name,
        fix: function (e) {
          // A marker is a heading in the bouquet, not a channel.
          if (/^1:64:/.test(e.tvgId)) return false;
          // The number of the channel in its bouquet, as the receiver lists it.
          e.number = String(++position);
          // A radio service: its reference's service type, 2 or 0xA (radio with AAC).
          var type = parseInt(String(e.tvgId).split(':')[2], 16);
          if (type === 2 || type === 10) e.radio = true;
          // A receiver with a login puts a session (-sid:token@) into every address, new on each read: the
          // channel's key would move with it and the logo would be refused. The login is sent apart instead.
          e.url = withoutUserInfo(e.url);
          e.logo = encodeUrlChars(withoutUserInfo(e.logo));
          return true;
        }
      };
    });
    say({ progress: { bouquets: bouquets.length } });
    enigma2Hls(src, function (hls) {
      enigma2Transcoding(src, function (transcoding) {
        // The radio bouquets' names, for the dashboard to list them apart from the TV ones.
        var radio = bouquets.filter(function (b) { return b.radio; }).map(function (b) { return b.name; });
        readM3uFeeds(feeds, 'enigma2', cb, { bouquets: bouquets.length, hls: hls, transcoding: transcoding, radioGroups: radio });
      });
    });
  });
}

function dmmPlaylist(src, bouquets, request, cb) {
  var hostname = urlLib.parse(src.server).hostname;
  var feeds = bouquets.map(function (bouquet) {
    var seen = Object.create(null), position = 0;
    return {
      group: bouquet.name,
      load: function (reader, done) {
        // curl discards a 412 body before the M3U reader sees it.
        request('services.m3u', { bRef: bouquet.ref }, function () { return reader; }, 8 * MB, done);
      },
      identity: function (entry) { return src.server + '\n' + bouquet.ref + '\n' + entry.tvgId; },
      fix: function (entry) {
        var url, ref;
        try {
          url = urlLib.parse(withoutUserInfo(parse.unescapeXml(entry.url)));
          if (url.protocol !== 'http:' || url.hostname !== hostname || !url.pathname) return false;
          ref = dmm.reference(decodeURIComponent(url.pathname.slice(1).split('::')[0]) + ':');
        } catch (e) { return false; }
        if (!ref || /^1:(?:64|7):/.test(ref) || seen[ref]) return false;
        seen[ref] = true;
        entry.url = 'http://' + url.host + '/' + ref;
        entry.tvgId = ref;
        entry.name = parse.unescapeXml(entry.name);
        entry.logo = enigma2Url(src, dmm.piconPath(ref));
        entry.number = String(++position);
        var type = parseInt(ref.split(':')[2], 16);
        if (bouquet.radio || type === 2 || type === 10) entry.radio = true;
        return true;
      }
    };
  });
  say({ progress: { bouquets: bouquets.length } });
  var radio = bouquets.filter(function (b) { return b.radio; }).map(function (b) { return b.name; });
  readM3uFeeds(feeds, 'enigma2', cb, { bouquets: bouquets.length, webif: 'dmm', webifServer: src.server, radioGroups: radio });
}

// ---------------------------------------------------------------- selection

/*
 * The owner's added channels from one playlist: added.json, a play URL
 * each in streams/, and their logos. A key gone from the playlist is
 * matched again only to the one entry with its name and group (or its
 * tvg-id, where unique); otherwise it stays missing for the owner to pick
 * again.
 */
/*
 * The lineup's channels in a playlist, read from its snapshot: the ones
 * asked for by key (job.keys: picks, favourites, renamed), followed when a
 * refresh moved them, and each group section's channels (job.groups), in
 * the provider's order less the ones taken out. Writes added.json, the play
 * links (streams/, packed by lib/iptv-pack.js) and the logos.
 */
function selectJob(cb) {
  var snap = job.snap, out = job.tmp;
  var wanted = {}, found = {}, missingKeys = [];
  (job.keys || []).forEach(function (w) { wanted[w.key] = w; });
  var bySection = {}, byGroup = {}, groupsCut = {}, lineupCut = false, carried = 0;
  (job.groups || []).forEach(function (g) {
    bySection[g.id] = [];
    var ex = {};
    (g.except || []).forEach(function (k) { ex[k] = true; });
    (byGroup[g.group] = byGroup[g.group] || []).push({ id: g.id, except: ex });
  });
  var byNameGroup = {}, byEpg = {};
  var nameGroupOf = function (n, g) { return parse.normalise(n) + '\u0001' + g; };
  (job.keys || []).forEach(function (w) {
    if (w.name) byNameGroup[nameGroupOf(w.name, w.group)] = [];
    if (w.epgId) byEpg[w.epgId] = [];
  });
  var ok = eachLine(path.join(snap, 'index.tsv'), function (l) {
    var e = readIndexLine(l);
    if (!e) return;
    if (wanted.hasOwnProperty(e.key)) found[e.key] = e;
    var secs = byGroup.hasOwnProperty(e.group) ? byGroup[e.group] : null;
    if (secs && !SEPARATOR.test(e.name)) {
      secs.forEach(function (sec) {
        if (sec.except[e.key]) return;
        var list = bySection[sec.id];
        if (list.length >= GROUP_MAX) { groupsCut[sec.id] = 'group'; return; }
        if (carried >= LINEUP_MAX) { groupsCut[sec.id] = 'lineup'; lineupCut = true; return; }
        list.push(e.key);
        carried++;
        found[e.key] = e;
      });
    }
    var ng = byNameGroup[nameGroupOf(e.name, e.group)];
    if (ng && ng.length < 2) ng.push(e);
    var ep = e.epgId && byEpg[e.epgId];
    if (ep && ep.length < 2) ep.push(e);
  });
  if (!ok) return cb(fail('no-snapshot'));
  var rematch = {}, taken = {};
  Object.keys(wanted).forEach(function (k) {
    if (found[k]) return;
    var w = wanted[k];
    var ng = w.name ? byNameGroup[nameGroupOf(w.name, w.group)] || [] : [];
    var ep = w.epgId ? byEpg[w.epgId] || [] : [];
    var hit = ng.length === 1 ? ng[0] : ep.length === 1 ? ep[0] : null;
    // A key a group section already carries still follows: only a second wanted key may not claim it too.
    if (hit && !wanted.hasOwnProperty(hit.key) && !taken[hit.key]) {
      taken[hit.key] = true;
      found[hit.key] = hit;
      rematch[k] = hit.key;
    } else missingKeys.push(k);
  });
  mkdirs(path.join(out, 'streams'));
  var links = new pack.Writer(path.join(out, 'streams'), { charge: charge });
  var streamsLeft = {}, leftCount = 0;
  Object.keys(found).forEach(function (k) { streamsLeft[k] = true; leftCount++; });
  if (leftCount) {
    eachLine(path.join(snap, 'urls.tsv'), function (l) {
      var tab = l.indexOf('\t');
      var k = l.slice(0, tab);
      if (/\.fallback$/.test(k) && streamsLeft[k.slice(0, -9)]) {
        var backup = l.slice(tab + 1);
        if (parse.safeDerivedUrl(backup, !!job.allowLoopback) && Buffer.byteLength(backup, 'utf8') < CEIL.streamBytes) {
          links.add(k.slice(0, -9), 'fallback', backup);
        }
        return;
      }
      if (/\.catchup$/.test(k) && streamsLeft[k.slice(0, -8)]) {
        var conf = l.slice(tab + 1);
        if (Buffer.byteLength(conf, 'utf8') < CEIL.catchupBytes) links.add(k.slice(0, -8), 'catchup', conf);
        return;
      }
      if (/\.dash$/.test(k) && streamsLeft[k.slice(0, -5)]) {
        var dash = l.slice(tab + 1);
        if (Buffer.byteLength(dash, 'utf8') < CEIL.dashBytes) links.add(k.slice(0, -5), 'dash', dash);
        return;
      }
      if (!streamsLeft[k]) return;
      delete streamsLeft[k];
      var url = l.slice(tab + 1);
      if (url.length < CEIL.streamBytes && /^https?:\/\//i.test(url)) links.add(k, '', url);
      if (--leftCount === 0) return false;
    });
  }
  links.finish();
  // Logos: the favourites' first, as Home's row shows them; then in the lineup's order.
  var channels = {}, logoJobs = [], queued = {};
  var source = job.source;
  var meta = source && source.kind === 'enigma2' && readJsonSmall(path.join(snap, 'meta.json'), CEIL.metaBytes);
  var dmmLogos = !!(meta && meta.webif === 'dmm');
  function logoFor(k) {
    var e = found[k];
    if (!e || queued[k] || !e.logo) return;
    if (dmmLogos && (meta.webifServer !== source.server || e.logo !== enigma2Url(source, dmm.piconPath(e.epgId)))) return;
    queued[k] = true;
    logoJobs.push({ key: k, id: parse.sha1(e.logo).slice(0, 16), url: e.logo, dmm: dmmLogos });
  }
  Object.keys(found).forEach(function (k) {
    var e = found[k];
    channels[k] = { name: parse.clip(e.name, 80), group: e.group, number: e.number, epgId: parse.clip(e.epgId, 120),
      logo: null, headers: e.flags.indexOf('h') !== -1, drm: e.flags.indexOf('d') !== -1,
      unsupported: e.flags.indexOf('u') !== -1, dupe: e.dupe, shift: e.shift || 0 };
    if (e.archive) channels[k].archive = e.archive;
    if (e.flags.indexOf('r') !== -1) channels[k].radio = true;
    if (e.bitrate) channels[k].bitrate = e.bitrate;
    if (e.codec) channels[k].codec = e.codec;
    if (e.flags.indexOf('2') !== -1) channels[k].mpeg2 = true;
    // Its archive is the playlist's own (lib/iptv-catchup): Home pauses through it.
    if (e.archive && e.flags.indexOf('c') !== -1) channels[k].catchup = true;
  });
  (job.favs || []).forEach(logoFor);
  (job.keys || []).forEach(function (w) { logoFor(rematch[w.key] || w.key); });
  Object.keys(bySection).forEach(function (sid) { bySection[sid].forEach(logoFor); });
  var prev = job.prevSel ? readJsonSmall(path.join(job.prevSel, 'added.json'), CEIL.addedBytes) : null;
  fetchLogos(logoJobs, path.join(out, 'logos'), job.prevSel ? path.join(job.prevSel, 'logos') : null, prev && prev.logoFail || {}, function (got, left, logoFail) {
    Object.keys(got).forEach(function (k) { if (channels[k]) channels[k].logo = got[k]; });
    var added = { at: Date.now(), channels: channels, groups: bySection, groupsCut: groupsCut, lineupCut: lineupCut, rematch: rematch, missing: missingKeys,
      logosLeft: left, logoFail: logoFail };
    var text = JSON.stringify(added);
    // Names are cut before the file is refused.
    if (Buffer.byteLength(text, 'utf8') > CEIL.addedBytes) {
      Object.keys(channels).forEach(function (k) { channels[k].name = parse.clip(channels[k].name, 40); channels[k].group = parse.clip(channels[k].group, 30); });
      added.logoFail = {};
      text = JSON.stringify(added);
    }
    try { writeLimited(path.join(out, 'added.json'), text, CEIL.addedBytes); } catch (e) { return cb(e); }
    cb(null, { found: Object.keys(found).length, missing: missingKeys.length, rematched: Object.keys(rematch).length, logosLeft: left });
  });
}

function readJsonSmall(file, limit) {
  try {
    var st = fs.statSync(file);
    if (!st.isFile() || st.size > limit) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { return null; }
}

// A file of the last candidate's in this one: a hard link where the filesystem allows, else a copy.
function carryFile(from, to) {
  try { fs.linkSync(from, to); return fs.statSync(to).size; } catch (e) {}
  var buf = fs.readFileSync(from);
  charge(buf.length);
  fs.writeFileSync(to, buf, { mode: 384 });
  return buf.length;
}

/*
 * Each logo checked by its first bytes and size before it is kept; one the
 * last selection had is carried over. At most two requests a second,
 * LOGOS_PER_RUN new ones a job (the next job fetches more), and 32 MB in
 * all. A logo that failed is not asked for again for a day.
 * cb(got, left, failures).
 */
var LOGO_RETRY_MS = 24 * 3600000;

/*
 * An image host's "not available" picture, sent with a 200 in place of each
 * logo: imgur's "Content not viewable in your region" in the UK, the same
 * 336 x 478 picture for every channel. Known ones by their SHA-1, and any
 * picture that came back the same from PLACEHOLDER_REPEATS logo addresses or
 * more. They are not kept, so the channel shows its name, and are asked for
 * again after LOGO_RETRY_MS, as a logo that failed.
 */
var PLACEHOLDERS = parse.PLACEHOLDER_LOGOS.map(function (p) { return p.sha1; });
var PLACEHOLDER_REPEATS = 5;

// A receiver's picons are behind its login, sent to its own address only.
function logoAuth(url) {
  var src = job.source;
  if (!src || src.kind !== 'enigma2' || !src.user) return null;
  var host = /^https?:\/\/([^\/?#]+)/i.exec(String(url));
  var own = /^https?:\/\/([^\/?#]+)/i.exec(String(src.server || ''));
  return host && own && host[1].toLowerCase() === own[1].toLowerCase() ? enigma2Auth(src) : null;
}

function fetchLogos(list, dir, prevDir, failedBefore, cb) {
  var got = {}, failures = {}, total = 0, i = 0, fetched = 0, left = 0, seen = {}, now = Date.now();
  // Leave time for publishing the listings even when an image server stalls.
  var deadline = job.type === 'guide' ? now + 180000 : Infinity;
  Object.keys(failedBefore).forEach(function (id) {
    if (/^[0-9a-f]{16}$/.test(id) && typeof failedBefore[id] === 'number' && now - failedBefore[id] < LOGO_RETRY_MS) failures[id] = failedBefore[id];
  });
  if (!list.length || job.noLogos) return cb(got, 0, failures);
  mkdirs(dir);
  function next() {
    while (i < list.length && !finished) {
      var l = list[i++];
      var file = path.join(dir, l.id);
      // Several channels can share one logo.
      if (seen.hasOwnProperty(l.id)) { if (seen[l.id]) got[l.key] = l.id; continue; }
      if (failures[l.id]) { seen[l.id] = false; continue; }
      if (prevDir && total < CEIL.logosTotal) {
        try {
          total += carryFile(path.join(prevDir, l.id), file);
          seen[l.id] = true;
          got[l.key] = l.id;
          continue;
        } catch (e) {}
      }
      if (Date.now() >= deadline || fetched >= (typeof job.logoBudget === 'number' && job.logoBudget > 0 ? job.logoBudget : LOGOS_PER_RUN) || total >= CEIL.logosTotal) { left++; continue; }
      fetched++;
      return download1(l, file);
    }
    dropPlaceholders();
    cb(got, left, failures);
  }
  function dropPlaceholders() {
    var byHash = {};
    Object.keys(seen).forEach(function (id) {
      if (!seen[id]) return;
      var hash;
      try { hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, id))).digest('hex'); } catch (e) { return; }
      (byHash[hash] = byHash[hash] || []).push(id);
    });
    Object.keys(byHash).forEach(function (hash) {
      var ids = byHash[hash];
      if (ids.length < PLACEHOLDER_REPEATS && PLACEHOLDERS.indexOf(hash) === -1) return;
      ids.forEach(function (id) {
        try { fs.unlinkSync(path.join(dir, id)); } catch (e) {}
        seen[id] = false;
        failures[id] = now;
      });
    });
    Object.keys(got).forEach(function (k) { if (!seen[got[k]]) delete got[k]; });
  }
  function download1(l, file) {
    var bufs = [], size = 0;
    download(l.url, { maxBytes: CEIL.logoBytes, timeoutS: 15, binary: true, dmm: l.dmm,
      auth: l.dmm ? enigma2Auth(job.source) : l.auth || logoAuth(l.url), noRedirect: !!l.auth }, {
      push: function (b) { bufs.push(b); size += b.length; }
    }, function (err) {
      var buf = err ? null : Buffer.concat(bufs, size);
      if (buf && parse.imageType(buf) && total + size <= CEIL.logosTotal) {
        try { charge(size); } catch (e) { return cb(got, left, failures); }
        try { fs.writeFileSync(file, buf, { mode: 384 }); } catch (e) { return cb(got, left, failures); }
        total += size;
        seen[l.id] = true;
        got[l.key] = l.id;
      } else {
        seen[l.id] = false;
        failures[l.id] = now;
      }
      afterGap(next);
    });
  }
  next();
}

// ---------------------------------------------------------------- guide

/*
 * The schedule: a channel's programmes by their UTC day, for the grid, packed
 * in schedule/ (lib/iptv-pack.js: the key, then YYYYMMDD); nownext.json for
 * the row, the band and the channel list.
 */
function scheduleOut(over) {
  var dir = path.join(job.tmp, 'schedule');
  mkdirs(dir);
  return new pack.Writer(dir, { charge: charge, over: over });
}

function addDays(out, key, list) {
  var days = {};
  list.forEach(function (p) {
    var d = new Date(p.start), day = d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate());
    var entry = [p.start, p.stop, parse.clip(p.title, 120), parse.clip(p.desc, p.descMax || 400)];
    // Keep the combined title for recordings. A colon in the title itself is not a separator.
    if (p.titleLength && p.titleLength + 2 < entry[2].length) entry.push(p.titleLength);
    (days[day] = days[day] || []).push(entry);
  });
  Object.keys(days).forEach(function (day) { out.add(key, day, JSON.stringify(days[day])); });
}

function scheduleIn(guideDir) { return guideDir ? new pack.Reader(path.join(guideDir, 'schedule')) : null; }

// What nownext.json needs of a channel's programmes, and no more: a title cut from a larger text keeps all of it in memory.
function soon(list, now) {
  var w = nowNextWindow(list, now, NOWNEXT_LIMIT, NOWNEXT_LIMIT);
  return w.past.concat(w.upcoming).map(function (p) { return { start: p.start, stop: p.stop, title: JSON.parse(JSON.stringify(parse.clip(p.title, 80))) }; });
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }

// Keep recent history separate so a run of short shows cannot crowd out
// the current programme or the next one. One extra entry signals a refresh.
function nowNextWindow(programmes, now, history, ahead) {
  var past = [], upcoming = [];
  programmes.forEach(function (p) {
    if (p.stop <= now) {
      if (p.stop > now - NOWNEXT_BACK_MS) past.push(p);
    } else if (p.start < now + NOWNEXT_AHEAD_MS && upcoming.length <= ahead) upcoming.push(p);
  });
  return { past: past.slice(Math.max(0, past.length - history)), upcoming: upcoming };
}

function writeNowNext(dir, progs, now) {
  var from = now - NOWNEXT_BACK_MS, to = now + NOWNEXT_AHEAD_MS;
  var history = NOWNEXT_LIMIT, perChannel = NOWNEXT_LIMIT, title = 80, text;
  for (;;) {
    var ch = {}, refreshAt = to - 3600000;
    Object.keys(progs).forEach(function (key) {
      var window = nowNextWindow(progs[key], now, history, perChannel);
      // A dozen short programmes may cover far less than the six-hour window.
      // Rebuild from disk before the last cached programme starts, even after
      // the byte limit has reduced the number kept for each channel.
      if (window.upcoming.length > perChannel) {
        window.upcoming.pop();
        refreshAt = Math.min(refreshAt, Math.max(now + 60000, window.upcoming[perChannel - 1].start - 120000));
      }
      var list = window.past.concat(window.upcoming);
      if (list.length) ch[key] = list.map(function (p) { return [p.start, p.stop, parse.clip(p.title, title)]; });
    });
    text = JSON.stringify({ at: now, from: from, to: to, refreshAt: refreshAt, ch: ch });
    if (Buffer.byteLength(text, 'utf8') <= CEIL.nownextBytes || title < 80) break;
    // Two each at the least, then shorter titles: 6,000 channels of long ones.
    if (perChannel <= 2) title = 30;
    else if (history) history = Math.floor(history / 2);
    else perChannel = Math.max(2, Math.floor(perChannel / 2));
  }
  writeLimited(path.join(dir, 'nownext.json'), text, CEIL.nownextBytes);
}

/*
 * A channel's part of the last guide, where this job has nothing new for it
 * (a favourite's short EPG when the XMLTV has none of it; the rest of the
 * lineup when only the favourites' short EPG was asked for): added to out
 * where given, less the days the grid can no longer show. Returns its
 * programmes around now, for nownext.json, or null where it had none.
 */
function carryChannel(out, prev, key, now) {
  var texts = prev && prev.get(key), list = [], any = false;
  if (!texts) return null;
  var oldest = utcDay(now - guideBack(key) - DAY_MS);
  Object.keys(texts).sort().forEach(function (day) {
    if (!/^\d{8}$/.test(day) || day < oldest) return;
    try {
      JSON.parse(texts[day]).forEach(function (p) {
        if (p[1] > now - NOWNEXT_BACK_MS && p[0] < now + NOWNEXT_AHEAD_MS) list.push({ start: p[0], stop: p[1], title: p[2] });
      });
    } catch (e) { return; }
    if (out) out.add(key, day, texts[day]);
    any = true;
  });
  return any ? list : null;
}

// Past programmes kept for a channel: enough for one every quarter of an hour.
function pastCap(backMs) { return Math.ceil(backMs / 900000) + 2; }

// How far back a channel's guide goes: its archive's days, else the grid's two hours.
function guideBack(key) {
  var days = job && job.archive && job.archive[key];
  return days > 0 ? Math.min(ARCHIVE_DAYS_MAX, days) * DAY_MS : GUIDE_BACK_MS;
}

function utcDay(ms) {
  var d = new Date(ms);
  return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate());
}

// Sorted by start; a programme with no stop runs to the next one's start.
function tidy(list, shiftMs) {
  list.sort(function (a, b) { return a.start - b.start; });
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (shiftMs) { p.start += shiftMs; if (p.stop) p.stop += shiftMs; }
    if (!p.stop) p.stop = list[i + 1] ? list[i + 1].start + (shiftMs || 0) : p.start + 3600000;
    if (p.stop <= p.start) continue;
    if (out.length && out[out.length - 1].start === p.start) continue;
    out.push(p);
  }
  return out;
}

// A guide link and the login written into it, apart: { url, auth }, auth null for a bare link.
function guideLogin(u) {
  u = String(u || '');
  var m = /^https?:\/\/([^\/?#@]*)@/i.exec(u);
  if (!m) return { url: u, auth: null };
  var colon = m[1].indexOf(':');
  var user = colon === -1 ? m[1] : m[1].slice(0, colon), pass = colon === -1 ? '' : m[1].slice(colon + 1);
  try { user = decodeURIComponent(user); pass = decodeURIComponent(pass); } catch (e) { return { url: u, auth: null }; }
  return { url: withoutUserInfo(u), auth: user ? { user: user, pass: pass } : null };
}

// Only TVHeadend's numeric image cache on the guide's own origin can
// receive its Basic login. External artwork never gets guide credentials.
function guideLogo(g, key, url) {
  var icon = { key: key, id: parse.sha1(url).slice(0, 16), url: url };
  var origin = /^(https?:\/\/[^\/?#]+)/i.exec(g.url);
  if (g.auth && origin && url.indexOf(origin[1] + '/') === 0 &&
      /^\/imagecache\/[0-9]+$/.test(url.slice(origin[1].length)) && !isWget(clientFor())) icon.auth = g.auth;
  return icon;
}

function saveGuideLogos(icons, done) {
  var list = Object.keys(icons).map(function (k) { return icons[k]; });
  if (!list.length) return done();
  var prev = job.prevGuide && path.join(job.prevGuide, 'logos');
  fetchLogos(list, path.join(job.tmp, 'logos'), prev, {}, function (got) {
    // Optional artwork must never cost a successful guide refresh.
    try { writeLimited(path.join(job.tmp, 'logos.json'), JSON.stringify(got), MB); } catch (e) {}
    done();
  });
}

// guides.tsv: every entry of the guides, for the owner to choose a channel's from: feed, ID and name (lib/iptv-guides).
function GuideList(feedIds) {
  this.out = new Writer(path.join(job.tmp, 'guides.tsv'));
  this.feedIds = feedIds;
  this.bytes = 0;
  this.cut = false;
}
GuideList.prototype.add = function (nth, c) {
  if (!guidesLib.idFits(c.id)) return;
  var line = this.feedIds[nth] + '\t' + c.id + '\t' + guidesLib.titleOf(c), bytes = Buffer.byteLength(line, 'utf8') + 1;
  // Each guide leaves the ones after it their share.
  if (this.bytes + bytes > CEIL.guideListBytes * (nth + 1) / this.feedIds.length) { this.cut = true; return; }
  this.bytes += bytes;
  this.out.line(line);
};

/*
 * guide.json, what a guide job made of the guides: { at: when, matched:
 * { key: its entry }, choices: { key: tagOf the one chosen }, cut: guides.tsv
 * has no room for them all, failed: one could not be read }.
 */
function writeGuideInfo(info) { writeLimited(path.join(job.tmp, 'guide.json'), JSON.stringify(info), CEIL.guideInfoBytes); }

// What the last guide job wrote, or null.
function lastGuideInfo() { return job.prevGuide && readJsonSmall(path.join(job.prevGuide, 'guide.json'), CEIL.guideInfoBytes); }

// A short EPG job keeps what the last guide job wrote, but for the channels it has programmes for: those come from no entry now.
function carryGuideInfo(keys) {
  var info = lastGuideInfo();
  if (!info) return;
  keys.forEach(function (k) {
    info.choices[k] = '';
    delete info.matched[k];
  });
  writeGuideInfo(info);
  carryFile(path.join(job.prevGuide, 'guides.tsv'), path.join(job.tmp, 'guides.tsv'));
}

function overlaps(list, count, p) {
  var end = p.stop || p.start + 3600000;
  for (var i = 0; i < count; i++) {
    if (list[i].start < end && list[i].stop > p.start) return true;
  }
  return false;
}

function guideJob(cb) {
  var now = Date.now(), from = now - GUIDE_BACK_MS, to = now + GUIDE_AHEAD_MS;
  var wanted = job.channels || [];
  var caps = {};
  wanted.forEach(function (w) {
    caps[w.key] = w.fav ? { to: to, n: 400, desc: 400 } : { to: Math.min(to, now + GUIDE_LINEUP_AHEAD_MS), n: GUIDE_LINEUP_PROGS, desc: GUIDE_LINEUP_DESC };
    // Programmes over count apart, so a channel's archive does not crowd out what is to come.
    var back = guideBack(w.key);
    caps[w.key].from = now - back;
    caps[w.key].past = pastCap(back);
    if (now - back < from) from = now - back;
  });
  /*
   * The owner's own link may carry a login, as the playlist link may. It goes
   * as HTTP Basic (to curl on its standard input, where a tuner's does) and
   * the address is asked for without it. A link found in a playlist never
   * has one: iptv.js leaves those out.
   */
  var urls = (job.urls || []).map(guideLogin).filter(function (g) { return parse.safeDerivedUrl(g.url, !!job.allowLoopback); }).slice(0, 4);
  if (!urls.length) return cb(fail('no-guide'));
  var feedIds = urls.map(function (g) { return guidesLib.feedOf(g.url); }), matched = {}, choices = {};
  /*
   * Only guide channels that could match an added one are kept: a guide can
   * list 100,000 channels, and indexing all of them by name ran a 64 MB heap
   * out of memory on a 200 MB guide.
   */
  var guideIds, images, icons = {};
  var entries = new GuideList(feedIds);
  var wantedNames = Object.create(null);
  var wantedIds = Object.create(null), wantedNorms = Object.create(null);
  wanted.forEach(function (w) {
    choices[w.key] = guidesLib.tagOf(w.choice);
    if (w.choice) {
      wantedIds[w.choice.id] = true;
      wantedNames[parse.guideName(w.choice.name)] = true;
      return;
    }
    if (w.epgId) wantedIds[w.epgId] = true;
    [w.name, parse.withoutListNotes(w.name)].forEach(function (name) {
      wantedNames[parse.guideName(name)] = true;
      wantedNames[parse.guideAlias(name)] = true;
    });
    wantedNorms[parse.normalise(parse.guideAlias(w.name))] = true;
    [parse.normalise(w.epgId), parse.normalise(w.name)].forEach(function (n) { if (n) wantedNorms[n] = true; });
  });
  var map = null, withoutNotes = null, byGuide, lastErr = null, i = 0;
  var dirty = true;
  // A channel's other entries in the feed, read in case its own has no programmes.
  var variants = {}, byVariant = Object.create(null), descMax = Object.create(null);
  /*
   * The feeds read, in order: { feed, spill, map, withoutNotes, variants, images, titles, g }.
   * Their programmes wait on the storage by guide channel: a day of them for
   * 4,000 channels ran a 64 MB heap out of memory.
   */
  var feeds = [], spill = null;
  function charged(bytes) { charge(bytes); }
  function copyCap(cap) { return { from: cap.from, to: cap.to, n: cap.n, past: cap.past, desc: cap.desc }; }
  function keep(cap, p) {
    if (p.start > cap.to || (p.stop !== null && p.stop < cap.from)) return false;
    if (p.stop !== null && p.stop <= now) {
      if (cap.past <= 0) return false;
      cap.past--;
    } else {
      if (cap.n <= 0) return false;
      cap.n--;
    }
    return true;
  }
  function resolve() {
    map = parse.matchGuide(wanted, guideIds);
    withoutNotes = parse.matchWithoutNotes(wanted, guideIds, map);
    dirty = false;
    byGuide = Object.create(null);
    variants = parse.guideVariants(wanted, guideIds, map);
    byVariant = Object.create(null);
    descMax = Object.create(null);
    function note(id, k) { descMax[id] = Math.max(descMax[id] || 0, caps[k].desc); }
    [map, withoutNotes].forEach(function (m) { Object.keys(m).forEach(function (k) { byGuide[m[k]] = true; note(m[k], k); }); });
    Object.keys(variants).forEach(function (k) { variants[k].forEach(function (id) { byVariant[id] = true; note(id, k); }); });
  }
  function readSpill(from, id) {
    return from.read(id).map(function (l) {
      var c = l.split('\t');
      return { start: +c[0], stop: c[1] === '' ? null : +c[1], title: c[2], desc: c[3], titleLength: +c[4] };
    });
  }
  // A channel's programmes from every feed, an earlier feed's before a later one's where they overlap.
  function channelProgrammes(w) {
    var k = w.key, cap = caps[k], start0 = copyCap(cap), list = [];
    // Without its notes only where no guide has the channel as it is: a namesake in an earlier one would go first.
    var asItIs = feeds.some(function (f) { return f.map[k] || f.variants[k]; });
    feeds.forEach(function (f) {
      var start = list.length, used = f.map[k] || !asItIs && f.withoutNotes[k] || null;
      function take(p) {
        // Overlaps go before entries are counted, so duplicates cannot use up the programmes kept.
        if (start && p.stop !== null && overlaps(list, start, p)) return;
        if (keep(cap, p)) { p.descMax = cap.desc; list.push(p); }
      }
      if (used) readSpill(f.spill, used).forEach(take);
      // One whose entry gave nothing from this feed takes the first variant that has programmes.
      if (list.length === start && f.variants[k]) {
        for (var v = 0; v < f.variants[k].length; v++) {
          var other = copyCap(start0);
          var got = readSpill(f.spill, f.variants[k][v]).filter(function (p) { return keep(other, p); });
          if (!got.length) continue;
          got.forEach(take);
          used = f.variants[k][v];
          break;
        }
      }
      if (!used) return;
      // A guide that only lists it gives way to the first with programmes for it.
      if (!matched[k] || (!start && list.length)) matched[k] = { feed: f.feed, id: used, name: f.titles[used] };
      if (!w.logo && !icons[k] && f.images[used]) icons[k] = guideLogo(f.g, k, f.images[used]);
      // Missing stop times are worked out within this feed before the next.
      tidy(list.splice(start), 0).forEach(function (item) {
        // A stop inferred from the next start can reach into an earlier feed.
        if (!start || !overlaps(list, start, item)) list.push(item);
      });
    });
    return tidy(list, (w.shift || 0) * 3600000);
  }
  // One channel at a time, those of a file together: memory holds the channel and the file, not the guide.
  function write() {
    var out = scheduleOut(), prev = scheduleIn(job.prevGuide), nn = {}, carried = 0, byKey = {};
    var before = (lastGuideInfo() || { choices: {} }).choices;
    wanted.forEach(function (w) { byKey[w.key] = w; });
    pack.inOrder(Object.keys(byKey)).forEach(function (k) {
      var list = channelProgrammes(byKey[k]);
      // Programmes of an entry it no longer has are another channel's.
      var own = (before[k] || '') === choices[k] ? prev : null;
      // An archive's days the new guide no longer lists stay, from the last one.
      if (list.length && own && guideBack(k) > GUIDE_BACK_MS) {
        keepEarlier(list, own, k, now, false);
        list = tidy(list, 0);
      }
      if (list.length) {
        addDays(out, k, list);
        nn[k] = soon(list, now);
        return;
      }
      var last = carryChannel(out, own, k, now);
      nn[k] = soon(last || [], now);
      if (last) carried++;
    });
    out.finish();
    writeNowNext(job.tmp, nn, now);
    entries.out.close();
    writeGuideInfo({ at: now, matched: matched, choices: choices, cut: entries.cut, failed: !!lastErr });
    return carried;
  }
  function closeSpills() { feeds.forEach(function (f) { f.spill.close(); }); }
  (function nextUrl() {
    if (i >= urls.length) {
      if (!feeds.length) return cb(lastErr || fail('no-guide'));
      var carried = write();
      closeSpills();
      return saveGuideLogos(icons, function () {
        cb(null, { matched: Object.keys(matched).length, channels: wanted.length, carried: carried });
      });
    }
    var nth = i++, g = urls[nth], titles = Object.create(null);
    // IDs are local to a feed. Never resolve the next guide against the last one's names.
    guideIds = { feed: feedIds[nth], feeds: feedIds, aliases: Object.create(null), ids: Object.create(null), byNorm: Object.create(null), names: Object.create(null) };
    images = Object.create(null);
    map = null;
    dirty = true;
    spill = new pack.Spill(path.join(job.tmp, 'spill' + i), charged);
    var reader = new parse.XmltvReader(function (c) {
      if (!c.id) return;
      entries.add(nth, c);
      // Some XMLTV feeds interleave each channel with its programmes.
      if (wantedIds[c.id] && !guideIds.ids[c.id]) {
        guideIds.ids[c.id] = true;
        dirty = true;
      }
      var relevant = !!wantedIds[c.id];
      c.names.forEach(function (name) {
        var alias = parse.guideAlias(name);
        if (alias && wantedNames[alias]) {
          var variants = guideIds.aliases[alias] = guideIds.aliases[alias] || [];
          if (variants.length < 2 && variants.indexOf(c.id) < 0) { variants.push(c.id); relevant = dirty = true; }
        }
        var exact = parse.guideName(name);
        if (!exact || !wantedNames[exact]) return;
        var ids = guideIds.names[exact] = guideIds.names[exact] || [];
        if (ids.length < 2 && ids.indexOf(c.id) < 0) { ids.push(c.id); relevant = dirty = true; }
      });
      var norms = [parse.normalise(c.id)].concat(c.names.map(parse.normalise), c.names.map(function (name) { return parse.normalise(parse.guideAlias(name)); }));
      var seen = Object.create(null);
      norms.forEach(function (n) {
        if (!n || seen[n] || !wantedNorms[n]) return;
        seen[n] = true;
        var l = guideIds.byNorm[n] = guideIds.byNorm[n] || [];
        if (l.indexOf(c.id) === -1 && l.length < 3) {
          relevant = true;
          l.push(c.id);
          dirty = true;
        }
      });
      if (relevant && c.icon) images[c.id] = c.icon;
      if (relevant) titles[c.id] = guidesLib.titleOf(c);
    }, function (p) {
      if (p.start === null) return;
      if (p.start > to || (p.stop !== null && p.stop < from)) return;
      var name = parse.clip(p.title, Infinity), sub = parse.clip(p.sub, Infinity);
      var title = sub && sub !== name ? name + ': ' + sub : name;
      // A feed may put the whole synopsis in sub-title. Keep it past the title limit.
      var desc = parse.clip(p.desc, descMax[p.channel]);
      if (!desc && title !== name && title.length > 120) desc = parse.clip(sub, descMax[p.channel]);
      spill.add(p.channel, p.start + '\t' + (p.stop === null ? '' : p.stop) + '\t' + parse.clip(title, 120) + '\t' + desc +
        (title !== name ? '\t' + name.length : ''));
    }, function (id) {
      if (dirty) resolve();
      return !!(byGuide[id] || byVariant[id]);
    }, !!job.allowLoopback);
    download(g.url, { maxBytes: CEIL.downloadBytes, timeoutS: 1200, auth: g.auth }, reader, function (err) {
      if (err) {
        spill.close();
        lastErr = err;
        return nextUrl();
      }
      if (dirty) resolve();
      feeds.push({ feed: guideIds.feed, spill: spill, map: map, withoutNotes: withoutNotes, variants: variants, images: images, titles: titles, g: g });
      say({ progress: { guide: i, programmes: reader.programmes } });
      nextUrl();
    });
  })();
}

/*
 * Xtream's short EPG for each added channel: a request each, two a second at
 * most. Numeric timestamps, not the panel's local date strings.
 */
function epgJob(cb) {
  var src = job.source, now = Date.now();
  var list = (job.channels || []).filter(function (c) { return /^x\d+$/.test(c.key); });
  var progs = {}, failed = {}, i = 0, failures = 0, okCount = 0;
  (function next() {
    if (finished) return;
    if (i >= list.length) {
      if (!okCount && failures) return cb(fail('epg'));
      var carried = writeEpg(progs, failed, now);
      return cb(null, { channels: okCount, carried: carried });
    }
    var c = list[i++];
    // A channel with an archive: its whole guide, past programmes included; else the next few.
    var archive = guideBack(c.key) > GUIDE_BACK_MS;
    var ask = archive ? xtreamApi(src, 'get_simple_data_table', '&stream_id=' + c.key.slice(1)) :
      xtreamApi(src, 'get_short_epg', '&stream_id=' + c.key.slice(1) + '&limit=' + (job.limit || 12));
    getJson(ask, archive ? 8 * MB : 2 * MB, function (err, doc) {
      // An expired or disabled account answers 200 with auth 0: stop, as for a 401.
      var refused = !err && doc && typeof doc === 'object' && doc.user_info && !parse.xtreamAccount(doc).ok;
      if (refused) return cb(fail('login'));
      if (err) {
        if (err.code === 'login' || err.code === 'busy') return cb(err);
        failures++;
        // Not answered: its last guide stands, rather than none.
        progs[c.key] = [];
        failed[c.key] = true;
      } else {
        okCount++;
        var l = doc && Object.prototype.toString.call(doc.epg_listings) === '[object Array]' ? doc.epg_listings : [];
        progs[c.key] = [];
        var oldest = now - guideBack(c.key), past = pastCap(guideBack(c.key)), ahead = 400;
        l.forEach(function (p) {
          var s = parseInt(p.start_timestamp, 10) * 1000, e = parseInt(p.stop_timestamp, 10) * 1000;
          if (!(s > 0) || !(e > s) || e < oldest || s > now + GUIDE_AHEAD_MS) return;
          if (e <= now ? past-- <= 0 : ahead-- <= 0) return;
          progs[c.key].push({ start: s, stop: e, title: parse.maybeBase64(p.title), desc: parse.maybeBase64(p.description) });
        });
      }
      afterGap(next);
    });
  })();
}

/*
 * The short EPG beside the last guide, which the rest of the lineup keeps.
 * Its files are linked rather than written again, every half hour, and the
 * channels read now stand before them (iptv-pack's OVER).
 */
function writeEpg(progs, failed, now) {
  var prev = scheduleIn(job.prevGuide), from = job.prevGuide && path.join(job.prevGuide, 'schedule');
  var packs = from ? pack.packs(from) : [], linked = packs.length > 0;
  var out = scheduleOut(linked), nn = {}, carried = 0;
  packs.forEach(function (n) { carryFile(path.join(from, n), path.join(job.tmp, 'schedule', n)); });
  var over = {}, carry = job.carry || [], before = lastGuideInfo() || { matched: {}, choices: {} };
  // One the panel lists nothing for keeps what the entry it matches by itself gave it.
  carry = carry.concat(Object.keys(progs).filter(function (k) { return !progs[k].length && before.matched[k] && !before.choices[k]; }));
  carry.forEach(function (k) { delete progs[k]; });
  carryGuideInfo(Object.keys(progs));
  (prev ? prev.overKeys() : []).forEach(function (k) { over[k] = true; });
  Object.keys(progs).forEach(function (k) {
    if (prev && !before.choices[k]) keepEarlier(progs[k], prev, k, now, !!failed[k]);
    var list = tidy(progs[k], 0);
    // None now: what the linked files have of it does not come back.
    if (list.length) addDays(out, k, list);
    else if (linked) out.none(k);
    nn[k] = soon(list, now);
  });
  pack.inOrder(carry).forEach(function (k) {
    var last = carryChannel(!linked || over[k] ? out : null, prev, k, now);
    if (!last) return;
    nn[k] = soon(last, now);
    carried++;
  });
  out.finish();
  writeNowNext(job.tmp, nn, now);
  return carried;
}

/*
 * A panel's short EPG can leave out the programme on now as it nears its end
 * (seen at 19:49 for one that ran 19:00 to 20:00): from the last guide, a
 * programme already started is kept where the new answer has nothing at
 * that time. A channel whose request failed keeps all of its last guide.
 * The same keeps an archive's earlier days when a new guide starts later.
 */
function keepEarlier(fresh, prev, key, now, failed) {
  // A channel with an archive keeps its past programmes for as long as the provider does.
  var back = guideBack(key) > GUIDE_BACK_MS ? guideBack(key) : NOWNEXT_BACK_MS, days = prev.get(key) || {};
  Object.keys(days).forEach(function (d) {
    var list;
    try { list = JSON.parse(days[d]); } catch (e) { return; }
    list.forEach(function (p) {
      if (!(p[1] > now - back)) return;
      if (!failed && p[0] > now) return;
      for (var i = 0; i < fresh.length; i++) if (fresh[i].start < p[1] && p[0] < fresh[i].stop) return;
      fresh.push({ start: p[0], stop: p[1], title: p[2], desc: p[3] || '' });
    });
  });
}

// nownext.json again from the guide's schedule, with no network.
function nownextJob(cb) {
  var now = Date.now(), nn = {}, prev = scheduleIn(job.guide), keys = prev.keys();
  if (!keys.length && !fs.existsSync(path.join(job.guide, 'schedule'))) return cb(fail('no-guide'));
  keys.forEach(function (k) { nn[k] = soon(carryChannel(null, prev, k, now) || [], now); });
  writeNowNext(job.tmp, nn, now);
  cb(null, { channels: keys.length });
}

// ---------------------------------------------------------------- browse and search

// "### UK General ###", "----- SPORT -----": a provider's heading in its list, not a channel.
var SEPARATOR_MARKS = /^\s*[#=*~\-_|\u2022]{2,}.*[#=*~\-_|\u2022]{2,}\s*$/;
// Unless it names a channel of the group's programme: "*** DYN Programm Guide ***" is a stream listing what is on.
// Whole words, in English, German, Spanish and Portuguese, so "### Guidelines ###" stays a heading; German joins its own ("Programm\u00fcbersicht").
var SEPARATOR_CHANNEL = new RegExp('(^|[^a-z0-9\\u00c0-\\u024f])(guides?|programm?(e|es|s)?|programm(guide|vorschau|\\u00fcbersicht|uebersicht)|' +
  'programaci[o\\u00f3]n|programa[c\\u00e7][a\\u00e3]o|epg|\\u00fcbersicht|uebersicht|schedules?|gu[i\\u00ed]as?|hor[a\\u00e1]rios?)(?![a-z\\u00c0-\\u024f])', 'i');
var SEPARATOR = { test: function (name) { return SEPARATOR_MARKS.test(name) && !SEPARATOR_CHANNEL.test(name); } };

function entryOut(e, dupes) {
  // The group whole, as index.tsv has it: a group section and the dashboards match it exactly.
  var o = { key: e.key, name: parse.clip(e.name, 80), group: e.group, number: e.number };
  if (e.flags.indexOf('h') !== -1) o.headers = true;
  if (e.flags.indexOf('d') !== -1) o.drm = true;
  if (e.flags.indexOf('u') !== -1) o.unsupported = true;
  if (e.dupe) o.dupe = e.dupe;
  if (e.bitrate) o.bitrate = e.bitrate;
  if (e.codec) o.codec = e.codec;
  return o;
}

function writeResult(obj) {
  var text = JSON.stringify(obj);
  while (Buffer.byteLength(text, 'utf8') > CEIL.resultBytes && obj.channels.length > 1) {
    obj.channels = obj.channels.slice(0, Math.floor(obj.channels.length * 0.8));
    obj.cut = true;
    text = JSON.stringify(obj);
  }
  writeLimited(job.out, text, CEIL.resultBytes);
}

// How many channels have each quality mark, by name or a station's sound, for the filter's choices; and whether one passes it (job.quality).
function qualityCounter() {
  var counts = {};
  return { counts: counts, passes: function (e) {
    var marks = parse.marks(e.name).concat(parse.soundMarks(e.codec, e.bitrate));
    marks.forEach(function (m) { counts[m] = (counts[m] || 0) + 1; });
    return !job.quality || marks.indexOf(job.quality) !== -1;
  } };
}

function browseJob(cb) {
  var size = Math.max(1, Math.min(PAGE_MAX, job.size | 0 || PAGE));
  var group = job.group, page = Math.max(0, job.page | 0), skip = page * size;
  var n = 0, out = [], ql = qualityCounter(), region = job.region || '', hidden = {};
  // Across a country, the groups the owner hid are left out; one opened by name shows.
  (job.hidden || []).forEach(function (g) { hidden[g] = true; });
  var ok = eachLine(path.join(job.snap, 'index.tsv'), function (l) {
    var e = readIndexLine(l);
    if (!e || (group !== null && group !== undefined && e.group !== group) || SEPARATOR.test(e.name)) return;
    if (region && (parse.regionOf(e.group) !== region || hidden[e.group])) return;
    if (!ql.passes(e)) return;
    if (n >= skip && out.length < size) out.push(entryOut(e));
    n++;
  });
  if (!ok) return cb(fail('no-snapshot'));
  writeResult({ group: group, page: page, size: size, total: n, qualities: ql.counts, channels: out });
  cb(null, { total: n });
}


/*
 * Programmes in the guide whose title or description has every word of the
 * query, for the lineup's channels: those on now and to come, and those gone
 * by that a channel's archive still has (job.keys: [{ key, archive }]).
 * On now first, then what comes soonest, then the archive's latest.
 */
function findJob(cb) {
  var words = parse.fold(job.q).split(/\s+/).filter(Boolean).slice(0, 6);
  var now = Date.now(), live = [], ahead = [], past = [], seen = 0;
  var sched = scheduleIn(job.guide), byKey = {};
  (job.keys || []).forEach(function (k) { if (/^[a-z][0-9a-z]{1,24}$/.test(k.key)) byKey[k.key] = k; });
  pack.inOrder(Object.keys(byKey)).forEach(function (key) {
    var k = byKey[key];
    var oldest = k.archive > 0 ? now - Math.min(ARCHIVE_DAYS_MAX, k.archive) * DAY_MS : now;
    var days = sched.get(key) || {}, firstDay = utcDay(oldest - DAY_MS);
    Object.keys(days).forEach(function (d) {
      if (d < firstDay) return;
      var list;
      try { list = JSON.parse(days[d]); } catch (e) { return; }
      list.forEach(function (p) {
        if (!p || !(p[1] > oldest)) return;
        seen++;
        var title = parse.fold(p[2]), desc = parse.fold(p[3]);
        for (var i = 0; i < words.length; i++) if (title.indexOf(words[i]) === -1 && desc.indexOf(words[i]) === -1) return;
        var hit = { key: k.key, start: p[0], stop: p[1], title: parse.clip(p[2], 120), inTitle: true };
        for (var j = 0; j < words.length; j++) if (title.indexOf(words[j]) === -1) hit.inTitle = false;
        (p[1] <= now ? past : p[0] <= now ? live : ahead).push(hit);
      });
    });
  });
  // A match in the title before one only in the description.
  var byTitle = function (a, b) { return (b.inTitle ? 1 : 0) - (a.inTitle ? 1 : 0); };
  live.sort(function (a, b) { return byTitle(a, b) || a.start - b.start; });
  ahead.sort(function (a, b) { return byTitle(a, b) || a.start - b.start; });
  past.sort(function (a, b) { return byTitle(a, b) || b.start - a.start; });
  var out = live.slice(0, 20).concat(ahead.slice(0, 25), past.slice(0, 15));
  out.forEach(function (h) { delete h.inTitle; });
  writeResult({ q: words.join(' '), total: live.length + ahead.length + past.length, channels: out });
  cb(null, { programmes: seen });
}

/*
 * How well a channel answers the query, lower first, or -1 where it does not.
 * Every word is in its name, among its quality marks ("4k") or starts a word of
 * its group ("uk"), and one of them at least is in the name itself: "harbour"
 * alone does not list every film channel of a Harbour Cinema group.
 */
function searchScore(q, e) {
  var name = parse.fold(e.name), group = null, marks = null, named = 0, outside = false;
  for (var i = 0; i < q.words.length; i++) {
    var w = q.words[i];
    if (name.indexOf(w.text) !== -1) { if (!w.mark) named++; continue; }
    if (w.mark) {
      marks = marks || parse.marks(e.name);
      if (marks.indexOf(w.mark) !== -1) continue;
      return -1;
    }
    if (group === null) group = ' ' + parse.fold(e.group).replace(/[^a-z0-9\u0100-\uffff]+/g, ' ');
    if (group.indexOf(' ' + w.text) === -1) return -1;
    outside = true;
  }
  if (q.plain && !named) return -1;
  e.bare = parse.bareName(e.name);
  if (outside) return 4;
  if (e.bare === q.plain) return 0;
  if (e.bare.indexOf(q.plain) === 0) return 1;
  return (' ' + e.bare).indexOf(' ' + q.plain) !== -1 ? 2 : 3;
}

// What a match from a country the owner has no channels of is put back by: past any near one that has the words together.
var FAR_SCORE = 2.5;
var MARK_ORDER = { uhd: 0, fhd: 1, hd: 2, sd: 4 };
// Copies of one channel stand together, the best picture first; "Sport 2" comes before "Sport 10".
function bySearchOrder(a, b) {
  return a.score - b.score || (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0) || a.quality - b.quality || a.at - b.at;
}

function searchQuery(text) {
  var words = parse.fold(text).split(/\s+/).filter(Boolean).slice(0, 6).map(function (w) { return { text: w, mark: parse.wordMark(w) }; });
  return { words: words, plain: words.filter(function (w) { return !w.mark; }).map(function (w) { return w.text; }).join(' ') };
}

// A jump deep into a search must still fit the 24 MB worker. Skip a
// window at a time, keeping just the sort keys until the final window.
var SEARCH_WINDOW = 6000, SEARCH_WITH_CHANNELS = 1000;
function searchWindow(q, after, need, keepChannels) {
  var group = job.group, region = job.region || '';
  // Groups the owner hid are left out of a search of the whole playlist.
  var hidden = {};
  (job.hidden || []).forEach(function (g) { hidden[g] = true; });
  var near = {};
  (job.near || []).forEach(function (r) { near[r] = true; });
  var best = [], total = 0, at = 0, ql = qualityCounter();
  var ok = eachLine(path.join(job.snap, 'index.tsv'), function (l) {
    var e = readIndexLine(l);
    at++;
    if (!e || (group && e.group !== group) || (!group && hidden[e.group]) || (region && parse.regionOf(e.group) !== region) || SEPARATOR.test(e.name)) return;
    var score = searchScore(q, e);
    if (score === -1 || !ql.passes(e)) return;
    total++;
    // The copies of a UK channel filed under NL wait behind the UK's for an owner whose channels are the UK's.
    if (job.near && job.near.length && !near[parse.regionOf(e.group)]) score += FAR_SCORE;
    var quality = MARK_ORDER[parse.quality(e.name)];
    var match = { score: score, sort: e.bare.replace(/\d+/g, function (d) { return ('00000' + d).slice(-Math.max(5, d.length)); }),
      quality: quality === undefined ? 3 : quality, at: at };
    if (after && bySearchOrder(match, after) <= 0) return;
    if (keepChannels) match.out = entryOut(e);
    best.push(match);
    if (best.length > need * 2 + 200) best = best.sort(bySearchOrder).slice(0, need);
  });
  return ok ? { best: best.sort(bySearchOrder).slice(0, need), total: total, qualities: ql.counts } : null;
}

function searchJob(cb) {
  var q = searchQuery(job.q), size = Math.max(1, Math.min(SEARCH_MAX, job.size | 0 || SEARCH_MAX));
  var page = Math.max(0, job.page | 0), after = job.after, skip = after ? 0 : page * size;
  function sendPage(found, best) {
    var last = best[best.length - 1];
    writeResult({ q: q.words.map(function (w) { return w.text; }).join(' '), page: page, size: size, total: found.total, qualities: found.qualities,
      channels: best.map(function (b) { return b.out; }) });
    if (last) delete last.out;
    cb(null, { total: found.total, after: last });
  }
  // The usual next page starts at the last result and needs only one pass.
  while (skip + size > SEARCH_WITH_CHANNELS) {
    var step = Math.min(SEARCH_WINDOW, skip);
    var part = searchWindow(q, after, step, false);
    if (!part) return cb(fail('no-snapshot'));
    if (page * size >= part.total) return sendPage(part, []);
    after = part.best[step - 1];
    skip -= step;
  }
  var found = searchWindow(q, after, skip + size, true);
  if (!found) return cb(fail('no-snapshot'));
  sendPage(found, found.best.slice(skip));
}

/*
 * An Enigma2 receiver's guide for the lineup's channels, a request for each
 * bouquet the lineup has channels in. The answer (epgmulti) is every event
 * the receiver holds for the bouquet, tens of MB for a large one, grouped by
 * channel, so it is read as it arrives and a channel's days are written as
 * soon as the next channel starts: memory holds one channel, not the guide.
 */
function enigma2EpgJob(cb) {
  var src = job.source, now = Date.now(), from = now - GUIDE_BACK_MS, to = now + ENIGMA2_AHEAD_MS;
  var wanted = job.channels || [];
  var shiftOf = {}, nn = {}, written = {}, eventsRead = 0, out = scheduleOut();
  var auth = enigma2Auth(src);

  // The lists of one service, tidied for each of its channels and written.
  function flush(refs, ref, list) {
    if (!list.length || written[ref]) return;
    written[ref] = true;
    (refs[ref] || []).forEach(function (key) { store(key, list); });
  }

  function store(key, list) {
    var own = list.map(function (p) { return { start: p.start, stop: p.stop, title: p.title, desc: p.desc, descMax: ENIGMA2_DESC_MAX }; });
    own = tidy(own, shiftOf[key] || 0);
    if (!own.length) return false;
    addDays(out, key, own);
    nn[key] = soon(own, now);
    return true;
  }

  function readBouquet(refs, bouquet, done) {
    var current = null, list = [];
    var reader = new parse.JsonArrayReader(function (ev) {
      if (!ev || typeof ev !== 'object' || !refs[ev.sref]) return;
      eventsRead++;
      if (ev.sref !== current) {
        if (current !== null) flush(refs, current, list);
        current = ev.sref;
        list = [];
      }
      var start = parseInt(ev.begin_timestamp, 10) * 1000, length = parseInt(ev.duration_sec, 10) * 1000;
      if (!(start > 0) || !(length > 0) || start > to || start + length < from || list.length >= ENIGMA2_EVENTS_MAX) return;
      // OpenWebif HTML-escapes a programme's title and descriptions (&quot;, &amp;) in its JSON.
      list.push({ start: start, stop: start + length, title: parse.unescapeXml(ev.title || ''),
        desc: parse.unescapeXml(ev.longdesc || ev.shortdesc || '') });
    });
    var url = enigma2Url(src, '/api/epgmulti?bRef=' + encodeURIComponent(bouquet.ref) + '&time=' + Math.floor(from / 1000) +
      '&endTime=' + Math.floor(to / 1000));
    download(url, { maxBytes: CEIL.downloadBytes, timeoutS: ENIGMA2_EPG_TIMEOUT_S, auth: auth }, reader, function (err) {
      if (!err && current !== null) flush(refs, current, list);
      done(err);
    });
  }

  function readDmm(request, refs, bouquet, done) {
    var lists, count;
    // DMM counts minutes from the start and can interleave services.
    var params = { bRef: bouquet.ref, time: Math.floor(from / 1000), endTime: Math.ceil((to - from) / 60000) };
    request('epgmulti', params, function () {
      lists = Object.create(null);
      count = 0;
      return new dmm.XmlReader('e2eventlist', 'e2event', function (ev) {
        var ref = dmm.reference(ev.e2eventservicereference);
        if (!refs[ref]) return;
        count++;
        var start = parseInt(ev.e2eventstart, 10) * 1000, length = parseInt(ev.e2eventduration, 10) * 1000;
        if (!(start > 0) || !(length > 0) || start > to || start + length < from) return;
        var list = lists[ref] = lists[ref] || [];
        if (list.length >= ENIGMA2_EVENTS_MAX) return;
        // Copy the clipped strings so slices cannot keep the XML chunks alive.
        list.push(JSON.parse(JSON.stringify({ start: start, stop: start + length, title: parse.clip(dmm.eventText(ev.e2eventtitle), 120),
          desc: parse.clip(dmm.eventText(ev.e2eventdescription), ENIGMA2_DESC_MAX) })));
      });
    }, CEIL.downloadBytes, function (err) {
      if (err) return done(err);
      eventsRead += count;
      try {
        Object.keys(lists).forEach(function (ref) {
          refs[ref].forEach(function (key) {
            if (!written[key] && store(key, lists[ref])) written[key] = true;
          });
          delete lists[ref];
        });
      } catch (e) { return cb(e); }
      done(null);
    });
  }

  enigma2Bouquets(src, function (err, bouquets, request) {
    if (err) return cb(err);
    var groups = request ? Object.create(null) : {};
    wanted.forEach(function (w) {
      if (!w.epgId) return;
      shiftOf[w.key] = (w.shift || 0) * 3600000;
      var name = w.group || '';
      var g = groups[name] = groups[name] || (request ? Object.create(null) : {});
      (g[w.epgId] = g[w.epgId] || []).push(w.key);
    });
    var byName = request ? Object.create(null) : {};
    bouquets.forEach(function (b) {
      if (!Object.prototype.hasOwnProperty.call(byName, b.name)) byName[b.name] = b;
    });
    var todo = Object.keys(groups).map(function (name) {
      var b = byName[name];
      // A name cut short in added.json still finds its bouquet.
      if (!b) bouquets.forEach(function (x) { if (!b && name && x.name.indexOf(name) === 0) b = x; });
      return b ? { bouquet: b, refs: groups[name] } : null;
    }).filter(Boolean);
    var read = request ? readDmm.bind(null, request) : readBouquet;
    var i = 0, failures = 0, lastErr = null;
    (function next() {
      if (finished) return;
      if (i >= todo.length) {
        if (!Object.keys(written).length) return cb(failures ? lastErr : fail('no-guide'));
        // A channel the receiver has no guide for keeps the last one it had.
        var none = wanted.filter(function (w) { return w.epgId && !nn.hasOwnProperty(w.key); }).map(function (w) { return w.key; });
        var prev = scheduleIn(job.prevGuide), carried = 0;
        pack.inOrder(none).forEach(function (key) {
          var last = carryChannel(out, prev, key, now);
          if (!last) return;
          nn[key] = soon(last, now);
          carried++;
        });
        out.finish();
        writeNowNext(job.tmp, nn, now);
        return cb(null, { channels: Object.keys(nn).length - carried, carried: carried, events: eventsRead });
      }
      var item = todo[i++];
      read(item.refs, item.bouquet, function (err2) {
        if (err2) {
          // A login refused or a receiver that is busy stops the job; one bouquet that failed does not.
          if (err2.code === 'login' || err2.code === 'busy') return cb(err2);
          failures++;
          lastErr = err2;
        }
        if (i < todo.length) afterGap(next);
        else next();
      });
    })();
  });
}

// The guides' entries, a page at a time (lib/iptv-guides finder).
function guideListJob(cb) {
  var found = guidesLib.finder(job.q, job.channel, job.from);
  var ok = eachLine(path.join(job.guide, 'guides.tsv'), function (l) {
    var p = l.split('\t');
    if (p.length === 3) found.add({ feed: p[0], id: p[1], name: p[2] });
  });
  if (!ok) return cb(fail('no-guide'));
  var out = found.result();
  writeResult(out);
  cb(null, { total: out.total });
}

// ---------------------------------------------------------------- start

var JOBS = { playlist: playlistJob, select: selectJob, guide: guideJob, epg: epgByKind, nownext: nownextJob,
  browse: browseJob, search: searchJob, find: findJob, guidelist: guideListJob };

function epgByKind(cb) {
  if (job.source && job.source.kind === 'enigma2') return enigma2EpgJob(cb);
  epgJob(cb);
}

function run() {
  process.umask(umask);
  var fn = JOBS[job.type];
  if (!fn) return finish(fail('unknown-job'));
  if (job.tmp) {
    rmTree(job.tmp);
    mkdirs(job.tmp);
  }
  // A second line of defence: the server measures the whole process group.
  if (job.rssLimit) {
    setInterval(function () {
      if (process.memoryUsage().rss > job.rssLimit) {
        if (job.tmp) rmTree(job.tmp);
        finish(fail('memory'));
      }
    }, 1000);
  }
  try {
    fn(function (err, result) {
      // A candidate is the job's only output; a failed one is not left behind.
      if (err && job.tmp) rmTree(job.tmp);
      finish(err, result);
    });
  } catch (e) {
    if (job.tmp) rmTree(job.tmp);
    finish(e);
  }
}

if (require.main === module) {
  var input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', function (d) {
    if (finished || job) return;
    input += d;
    if (Buffer.byteLength(input, 'utf8') > CEIL.jobBytes) return finish(fail('bad-job'));
    var nl = input.indexOf('\n');
    if (nl === -1) return;
    try { job = JSON.parse(input.slice(0, nl)); } catch (e) { return finish(fail('bad-job')); }
    input = '';
    run();
  });
  // The server gone: nothing left to report to.
  process.stdin.on('end', function () {
    if (finished) return;
    killChildren();
    if (job && job.tmp) rmTree(job.tmp);
    process.exit(2);
  });
  process.on('SIGTERM', function () {
    killChildren();
    if (job && job.tmp) rmTree(job.tmp);
    process.exit(2);
  });
}

module.exports = { _isHeading: function (name) { return SEPARATOR.test(name); }, _download: download, _downloadError: downloadError, _tidy: tidy, _enigma2HlsFrom: enigma2HlsFrom,
  _enigma2TranscodingFrom: enigma2TranscodingFrom };
