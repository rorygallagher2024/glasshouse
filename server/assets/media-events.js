/*
 * assets/media-events.js - video.onplaying and the like, for webOS 2.
 *
 * The browser of webOS 2 (WebKit 538, a 55EG910V on 2.2.3) sends a <video>'s
 * events to listeners, but knows none of their on... properties: a page that
 * sets video.onplaying never hears that a channel plays. They are added here,
 * each a listener of its own. A page loads this file only where they are
 * missing, so no later TV asks for it. Strict ES5.
 */
(function (root) {
  var NAMES = ['playing', 'canplay', 'loadedmetadata', 'loadeddata', 'timeupdate', 'waiting', 'stalled', 'seeked', 'ended', 'pause', 'play', 'resize'];

  function add(proto) {
    NAMES.forEach(function (name) {
      if ('on' + name in proto) return;
      var slot = '_on' + name;
      Object.defineProperty(proto, 'on' + name, {
        configurable: true,
        get: function () { return this[slot] || null; },
        set: function (fn) {
          var el = this, size = '';
          if (el[slot] === undefined) {
            var run = function (e) { if (el[slot]) el[slot].call(el, e); };
            el.addEventListener(name, run);
            // It sends no resize either: a size that changes shows as the picture moves on.
            if (name === 'resize') el.addEventListener('timeupdate', function (e) {
              var now = el.videoWidth + 'x' + el.videoHeight;
              if (now === size) return;
              size = now;
              run(e);
            });
          }
          el[slot] = typeof fn === 'function' ? fn : null;
        }
      });
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { add: add };
  else if (root.HTMLMediaElement) add(root.HTMLMediaElement.prototype);
})(this);
