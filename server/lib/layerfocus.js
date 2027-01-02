/*
 * lib/layerfocus.js - keeps the remote with the app while the TV draws a
 * channel's subtitles in a window over it
 *
 * The TV gives the remote to the topmost window of an app's window group, so
 * the subtitles, which do nothing with a button, would take it from the player
 * (#3145). Asked for the group's owner instead, it leaves the remote there, for
 * every window the group gets later too. A web page can only ask that from a
 * window above the owner's, so the server asks, over the window manager's own
 * Wayland socket: bind wl_webos_surface_group_compositor, name the group,
 * focus_owner. The call numbers are the same on webOS 4.4.3 and 9.2.2.
 *
 * Strict ES5: runs on node 0.12.
 */
var net = require('net');
var util = require('./util');

var SOCKET = '/tmp/xdg/wayland-0';
var COMPOSITOR = 'wl_webos_surface_group_compositor';
var TIMEOUT_MS = 2000;
// The ids this connection gives its own objects; wl_display is always 1.
var DISPLAY = 1, REGISTRY = 2, LISTED = 3, GROUPS = 4, GROUP = 5, ASKED = 6;
var socketPath = SOCKET;

/** @param {{ socket?: string }} opts */
function init(opts) { socketPath = opts.socket || SOCKET; }

function word(n) { var b = util.allocBuffer(4); b.writeUInt32LE(n, 0); return b; }

// Length with the closing zero, the text, and zeros up to a multiple of four.
function text(s) {
  var t = util.toBuffer(s + '\0', 'utf8');
  return Buffer.concat([word(t.length), t, util.allocBuffer((4 - t.length % 4) % 4)]);
}

function request(object, op, args) {
  var body = Buffer.concat(args || []);
  // Size in the high half; >>> 0 keeps it unsigned.
  return Buffer.concat([word(object), word((((8 + body.length) << 16) | op) >>> 0), body]);
}

// cb(ok): ok once the TV has taken the request, false where it has no such group or does not answer.
function keepWithOwner(group, cb) {
  var got = util.allocBuffer(0), name = null, over = false, sock;
  var timer = setTimeout(function () { finish(false, 'no answer'); }, TIMEOUT_MS);

  function finish(ok, why) {
    if (over) return;
    over = true;
    clearTimeout(timer);
    if (sock) sock.destroy();
    if (!ok) console.error('layerfocus: the remote could not be kept with ' + group + ': ' + why);
    cb(ok);
  }

  function event(object, op, body) {
    if (object === DISPLAY && op === 0) return finish(false, 'refused');
    // global: its number, its name as text(), its version.
    if (object === REGISTRY && op === 0) {
      if (body.toString('utf8', 8, 8 + body.readUInt32LE(4) - 1) === COMPOSITOR) name = body.readUInt32LE(0);
    } else if (object === LISTED) {
      if (name === null) return finish(false, 'no window groups on this TV');
      sock.write(Buffer.concat([
        request(REGISTRY, 0, [word(name), text(COMPOSITOR), word(1), word(GROUPS)]),
        request(GROUPS, 1, [word(GROUP), text(group)]),
        request(GROUP, 5),
        request(DISPLAY, 0, [word(ASKED)])
      ]));
    } else if (object === GROUP) finish(false, 'no such group');
    else if (object === ASKED) finish(true);
  }

  sock = net.connect({ path: socketPath }, function () {
    sock.write(Buffer.concat([request(DISPLAY, 1, [word(REGISTRY)]), request(DISPLAY, 0, [word(LISTED)])]));
  });
  sock.on('data', function (d) {
    got = Buffer.concat([got, d]);
    while (!over && got.length >= 8) {
      var head = got.readUInt32LE(4), size = head >>> 16;
      if (size < 8) return finish(false, 'an answer it cannot read');
      if (got.length < size) return;
      var body = got.slice(8, size), object = got.readUInt32LE(0);
      got = got.slice(size);
      event(object, head & 0xffff, body);
    }
  });
  sock.on('error', function (e) { finish(false, e.message); });
  sock.on('close', function () { finish(false, 'closed'); });
}

module.exports = { init: init, keepWithOwner: keepWithOwner };
