/**
 * test/test-layerfocus.js - the request that keeps the remote with the app
 * (lib/layerfocus), against a stand-in for the TV's window manager (#3145)
 */
var assert = require('assert');
var fs = require('fs');
var net = require('net');
var os = require('os');
var path = require('path');
var util = require('../server/lib/util');
var layerFocus = require('../server/lib/layerfocus');

console.log('Running test-layerfocus.js ...');

var socket = path.join(os.tmpdir(), 'tvweb-layerfocus-' + process.pid + '-' + Date.now());
var got, mode;
function word(n) { var b = util.allocBuffer(4); b.writeUInt32LE(n, 0); return b; }
function text(s) {
  var b = util.allocBuffer((s.length + 4) & ~3);
  b.write(s, 0);
  return Buffer.concat([word(s.length + 1), b]);
}
function event(object, op, parts) {
  var body = Buffer.concat(parts);
  return Buffer.concat([word(object), word(((8 + body.length) << 16) | op), body]);
}

var tv = net.createServer(function (c) {
  var buf = util.allocBuffer(0);
  c.on('error', function () {});
  c.on('data', function (d) {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 8 && buf.length >= buf.readUInt16LE(6)) {
      var size = buf.readUInt16LE(6), object = buf.readUInt32LE(0), op = buf.readUInt16LE(4), body = buf.slice(8, size);
      buf = buf.slice(size);
      got.push(object + '.' + op);
      if (object === 1 && op === 1) {
        var list = [event(2, 0, [word(7), text('wl_shell'), word(1)])];
        if (mode !== 'none') list.push(event(2, 0, [word(23), text('wl_webos_surface_group_compositor'), word(1)]));
        // In two halves, as a socket may hand it over.
        var all = Buffer.concat(list);
        c.write(all.slice(0, 13));
        setTimeout(function () { c.write(Buffer.concat([all.slice(13), event(3, 0, [word(0)])])); }, 20);
      }
      if (object === 2) {
        assert.strictEqual(body.readUInt32LE(0), 23, 'by the number the TV gave it');
        assert.strictEqual(body.readUInt32LE(body.length - 4), 4);
      }
      if (object === 4) assert.strictEqual(body.toString('utf8', 8, 8 + body.readUInt32LE(4) - 1), 'com.tvweb.iptv');
      if (object === 1 && op === 0 && body.readUInt32LE(0) === 6) {
        if (mode === 'gone') c.write(event(5, 0, []));
        else if (mode === 'refused') c.write(event(1, 0, [word(5), word(0), text('no')]));
        else if (mode === 'closed') c.end();
        else c.write(event(6, 0, [word(0)]));
      }
    }
  });
});

var said = [], realError = console.error;
function ask(how, next) {
  mode = how; got = [];
  console.error = function (m) { said.push(m); };
  layerFocus.keepWithOwner('com.tvweb.iptv', function (ok) { console.error = realError; next(ok); });
}

layerFocus.init({ socket: socket });
ask('no socket', function (ok) {
  assert.strictEqual(ok, false, 'a TV without the socket');
  tv.listen(socket, function () {
    ask('ok', function (ok2) {
      assert.strictEqual(ok2, true);
      assert.deepEqual(got, ['1.1', '1.0', '2.0', '4.1', '5.5', '1.0'], 'the group by name, then its owner');
      var left = ['none', 'gone', 'refused', 'closed'];
      (function next() {
        var how = left.shift();
        if (how) return ask(how, function (ok3) { assert.strictEqual(ok3, false, how); next(); });
        assert.strictEqual(said.length, 5, 'each failure is logged once');
        console.log('  \u2713 asked in the order the TV takes, and a refusal is not taken for a yes');
        tv.close();
        try { fs.unlinkSync(socket); } catch (e) {}
        console.log('test-layerfocus.js passed');
        process.exit(0);
      })();
    });
  });
});
