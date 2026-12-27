/*
 * scripts/benchmark-timeshift-subs.js - the memory the subtitle tap costs
 *
 * Runs the real timeshift session against a local provider, and reports the
 * RSS of the server process and the worker with the tap off, tables-only,
 * and forwarding, over a few seconds of pumped stream.
 *
 * node scripts/benchmark-timeshift-subs.js
 */
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;
function alloc(n, f) {
  var b = typeof Buffer.alloc === 'function' ? Buffer.alloc(n) : new Buffer(n);
  b.fill(f === undefined ? 0 : f);
  return b;
}
function buf(list) { return typeof Buffer.from === 'function' ? Buffer.from(list) : new Buffer(list); }

var PACKET = 188;
// The old nodes of the test lanes lack a few calls newer ones have, so this
// script carries its own shims and names its temp folder itself.
var dir = path.join(os.tmpdir(), 'ts-bench-' + process.pid + '-' + Date.now());

// A provider streaming a constant bit rate of plausible TS: PAT/PMT each
// 40th packet, video PES frames at 25/s, a DVB subtitle PES every 2 s.
function crc32mpeg2(b, from, to) {
  var crc = 0xffffffff;
  for (var i = from; i < to; i++) { crc ^= b[i] << 24; for (var j = 0; j < 8; j++) crc = (crc & 0x80000000) ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0; }
  return crc >>> 0;
}
function pkt(pid, pusi, payload) {
  var p = alloc(PACKET); p.fill(0xff);
  p[0] = 0x47; p.writeUInt16BE(((pusi ? 0x4000 : 0) | pid) & 0x7fff, 1); p[3] = 0x10;
  for (var i = 0; i < payload.length; i++) p[4 + i] = payload[i];
  return p;
}
function sec(id, body) {
  var len = body.length + 4;
  var full = [id, 0xb0 | ((len >> 8) & 15), len & 255].concat(body);
  var crc = crc32mpeg2(buf(full), 0, full.length);
  return buf([0].concat(full, [(crc >> 24) & 255, (crc >> 16) & 255, (crc >> 8) & 255, crc & 255]));
}
var pat = pkt(0, 1, sec(0, [0, 1, 0xc1, 0, 0, 0, 1, 0xe0, 0x10]));
var pb = [0, 1, 0xc1, 0, 0, 0xe1, 0, 0xf0, 0];
pb = pb.concat([0x1b, 0xe1, 0, 0xf0, 0]);
pb = pb.concat([6, 0xe9, 0x61, 0xf0, 8, 0x59, 8, 0x65, 0x6e, 0x67, 0x10, 0, 1, 0, 0]);
var pmt = pkt(0x10, 1, sec(2, pb));
function pes(sid, pts, extra) {
  var body = [0x80, 0x80, 5, 0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 255, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 255, ((pts << 1) & 0xfe) | 1, 0].concat(extra || []);
  return buf([0, 0, 1, sid, (body.length + 2) >> 8, (body.length + 2) & 255].concat(body));
}
var fill = alloc(178, 0x25);
var n = 0, live = null;
var provider = http.createServer(function (req, res) { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); live = res; });
provider.listen(0, '127.0.0.1', function () {
  var worker = path.join(__dirname, '..', 'server', 'lib', 'iptv-timeshift-worker.js');
  var child = spawn(process.execPath, [worker], { stdio: ['pipe', 'pipe', 'pipe'] });
  var out = '', port = 0, wpid = 0;
  child.stdout.on('data', function (d) {
    out += d; var i;
    while ((i = out.indexOf('\n')) !== -1) {
      var line = out.slice(0, i); out = out.slice(i + 1);
      try { var m = JSON.parse(line); if (m.port) port = m.port; if (m.child) wpid = m.child; } catch (e) {}
    }
  });
  function rss(pid) {
    try {
      var st = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
      var m = /VmRSS:\s+(\d+) kB/.exec(st); return m ? Math.round(+m[1] / 1024) : 0;
    } catch (e) { return 0; }
  }
  function report(label, secs, cb) {
    setTimeout(function () {
      console.log(label + ': server RSS ' + rss(process.pid) + ' MB, worker RSS ' + rss(wpid) + ' MB');
      cb();
    }, secs * 1000);
  }
  child.stdin.write(JSON.stringify({ url: 'http://127.0.0.1:' + provider.address().port + '/live.ts', ua: 'bench',
    client: (fs.existsSync('/usr/bin/curl') ? '/usr/bin/curl' : '/bin/busybox'), dir: dir, maxBytes: 188 * 40000, chunkBytes: 188 * 340,
    token: '0123456789abcdef0123456789abcdef', statusMs: 1000, prerollBytes: 188 * 1400 }) + '\n');
  var iv = setInterval(function () {
    if (!live) return;
    var b = [];
    for (var i = 0; i < 40; i++) {
      b.push(i === 0 ? pat : i === 20 ? pmt : pkt(0x100, n % 25 === 0, n % 25 === 0 ? pes(0xe0, n * 3600) : fill));
      n++;
    }
    if (n % 500 < 40) b.push(pkt(0x961, 1, pes(0xbd, n * 3600, [0x20, 0, 0x0f, 0x10, 0, 1, 0, 20, 0, 0, 3, 0xfc, 0, 0, 0, 0, 0, 0, 3, 0xff, 0xf0, 0, 0, 0, 0])));
    live.write(Buffer.concat(b));
  }, 400);
  var player = null;
  function start() {
    if (!port) return setTimeout(start, 200);
    player = http.get('http://127.0.0.1:' + port + '/0123456789abcdef0123456789abcdef/live.ts', function (res) { res.resume(); });
    player.on('error', function () {});
    report('tap off        ', 4, function () {
      child.stdin.write(JSON.stringify({ k: 'subs', on: true }) + '\n');
      report('tables only    ', 4, function () {
        child.stdin.write(JSON.stringify({ k: 'subs', on: true, fwd: true }) + '\n');
        report('forwarding subs', 6, function () {
          child.stdin.write(JSON.stringify({ k: 'subs', on: false }) + '\n');
          report('back off       ', 3, function () {
            clearInterval(iv); if (player) player.destroy(); child.kill('SIGKILL'); provider.close();
            fs.readdirSync(dir).forEach(function (f) { fs.unlinkSync(path.join(dir, f)); });
            fs.rmdirSync(dir);
            process.exit(0);
          });
        });
      });
    });
  }
  setTimeout(start, 800);
});
