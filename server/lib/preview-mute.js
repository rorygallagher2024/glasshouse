/*
 * lib/preview-mute.js - the sound of one preview on Glasshouse Home off or on,
 * its picture playing on
 *
 * webOS 4's browser plays a channel's or input's sound whatever the <video>'s
 * muted says (an OLED55C8, 4.4.3), and refuses the page this call, so the page
 * asks here. The TV mutes that stream alone, not its own sound, and forgets it
 * with the stream. See "On a C8" in TV-RESEARCH.md.
 *
 * Strict ES5: runs on node 0.12.
 */
var MEDIA_RE = /^[0-9A-Za-z-]{8,64}$/;
var lunaFn = null;

/** @param {{ luna: any }} opts */
function init(opts) { lunaFn = opts.luna; }

// media: the <video>'s mediaId.
function set(media, muted, cb) {
  if (!lunaFn || !MEDIA_RE.test(media)) return cb({ ok: false });
  lunaFn('com.webos.service.tv.avblock/' + (muted ? 'startMute' : 'stopMute'),
    { context: media, muteOwner: 'glasshouse-preview', audio: true, video: false },
    function (r) { cb({ ok: !!(r && r.returnValue) }); });
}

module.exports = { init: init, set: set };
