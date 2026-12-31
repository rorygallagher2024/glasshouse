/*
 * scripts/benchmark-timeshift-subs.js - memory and CPU cost of the subtitle tap
 *
 * Runs the timeshift worker against a local provider and reports the RSS
 * and CPU time of the driver and worker with the tap off, tables-only,
 * and forwarding, over a few seconds of pumped stream.
 *
 * node scripts/benchmark-timeshift-subs.js
 */
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var spawn = require('child_process').spawn;
var text = require('../test/fixtures/teletext');
var util = require('../server/lib/util');

var PACKET = 188, TXT = 0x962;
var dir = path.join(os.tmpdir(), 'ts-bench-' + process.pid + '-' + Date.now());

// A provider streaming a constant bit rate of plausible TS: PAT/PMT each
// 40th packet, video PES frames, and periodic DVB and teletext PES packets.
function crc32mpeg2(b, from, to) {
  var crc = 0xffffffff;
  for (var i = from; i < to; i++) { crc ^= b[i] << 24; for (var j = 0; j < 8; j++) crc = (crc & 0x80000000) ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0; }
  return crc >>> 0;
}
function pkt(pid, pusi, payload) {
  var p = util.allocBuffer(PACKET); p.fill(0xff);
  p[0] = 0x47; p.writeUInt16BE(((pusi ? 0x4000 : 0) | pid) & 0x7fff, 1); p[3] = 0x10;
  for (var i = 0; i < payload.length; i++) p[4 + i] = payload[i];
  return p;
}
function sec(id, body) {
  var len = body.length + 4;
  var full = [id, 0xb0 | ((len >> 8) & 15), len & 255].concat(body);
  var crc = crc32mpeg2(util.toBuffer(full), 0, full.length);
  return util.toBuffer([0].concat(full, [(crc >> 24) & 255, (crc >> 16) & 255, (crc >> 8) & 255, crc & 255]));
}
var pat = pkt(0, 1, sec(0, [0, 1, 0xc1, 0, 0, 0, 1, 0xe0, 0x10]));
var pb = [0, 1, 0xc1, 0, 0, 0xe1, 0, 0xf0, 0];
pb = pb.concat([0x1b, 0xe1, 0, 0xf0, 0]);
pb = pb.concat([6, 0xe9, 0x61, 0xf0, 10, 0x59, 8, 0x65, 0x6e, 0x67, 0x10, 0, 1, 0, 0]);
pb = pb.concat([6, 0xe0 | (TXT >> 8), TXT & 255, 0xf0, 7, 0x56, 5, 0x64, 0x65, 0x75, 0x17, 0x77]);
var pmt = pkt(0x10, 1, sec(2, pb));
function pes(sid, pts, extra) {
  var body = [0x80, 0x80, 5, 0x21 | ((pts / 536870912) & 0x0e), (pts >> 22) & 255, ((pts >> 14) & 0xfe) | 1, (pts >> 7) & 255, ((pts << 1) & 0xfe) | 1, 0].concat(extra || []);
  return util.toBuffer([0, 0, 1, sid, (body.length + 2) >> 8, (body.length + 2) & 255].concat(body));
}
var fill = util.allocBuffer(178);
fill.fill(0x25);
var n = 0, live = null;
var provider = http.createServer(function (req, res) { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); live = res; });
provider.on('error', function (err) {
  console.error('Cannot start benchmark provider: ' + err.code);
  process.exitCode = 1;
});
provider.listen(0, '127.0.0.1', function () {
  fs.mkdirSync(dir);
  var worker = path.join(__dirname, '..', 'server', 'lib', 'iptv-timeshift-worker.js');
  var child = spawn(process.execPath, [worker], { stdio: ['pipe', 'pipe', 'pipe'] });
  var out = '', port = 0;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', function (d) {
    out += d; var i;
    while ((i = out.indexOf('\n')) !== -1) {
      var line = out.slice(0, i); out = out.slice(i + 1);
      try { var m = JSON.parse(line); if (m.port) port = m.port; } catch (e) {}
    }
  });
  function rss(pid) {
    try {
      var st = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
      var m = /VmRSS:\s+(\d+) kB/.exec(st); return m ? Math.round(+m[1] / 1024) + ' MiB' : 'unavailable';
    } catch (e) { return 'unavailable'; }
  }
  function cpu(pid) {
    try {
      var stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
      // comm may contain spaces and parentheses. The remaining fields start at field 3.
      var fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      return Number(fields[11]) + Number(fields[12]);
    } catch (e) { return NaN; }
  }
  function cpuSince(pid, start) {
    var ticks = cpu(pid) - start;
    return isNaN(ticks) ? 'unavailable' : ticks + ' clock ticks';
  }
  function report(label, secs, cb) {
    var driverStart = cpu(process.pid), workerStart = cpu(child.pid);
    setTimeout(function () {
      console.log(label + ': driver RSS ' + rss(process.pid) + ', CPU ' + cpuSince(process.pid, driverStart) +
        ', worker RSS ' + rss(child.pid) + ', CPU ' + cpuSince(child.pid, workerStart));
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
    if (n % 200 === 0) {
      b = b.concat(text.pes(TXT, n * 3600, [
        text.header(7, 0x77, true), text.row(7, 20, 'Grün ' + n), text.header(7, 0, false)
      ]));
    }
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
