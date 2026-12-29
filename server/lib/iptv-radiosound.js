/*
 * lib/iptv-radiosound.js - the sound of a radio station played on Glasshouse
 * Home.
 *
 * webOS connects the decoder of a playing <video> to the TV's sound output
 * (MAIN) along with its picture. For LG's Home (com.webos.app.home, whose
 * place Glasshouse Home takes) it leaves a stream with no picture
 * unconnected: the station plays, and nothing is heard. The same page in the
 * Glasshouse IPTV app is connected. Measured on a C3 (webOS 11): the same
 * load, and no MAIN_SOUND acquired for Home.
 *
 * So the server makes the call the TV makes for any other app. Only for
 * Home's own pipeline, with sound and no picture, while nothing is connected;
 * the TV takes the connection down with the pipeline.
 */
'use strict';

var HOME = 'com.webos.app.home';
// The pipeline has its decoder about a second after the page opens the stream.
// Wait SETTLE_MS after an unconnected decoder first appears so TVs that connect
// Home's radio sound themselves (such as webOS 10) finish before UMI/connect.
var TRY_MS = 500, SETTLE_MS = 1500, TRIES = 10;

var luna = null, timer = null, run = 0, refused = false;
var tryMs = TRY_MS, settleMs = SETTLE_MS;

function init(opts) {
  luna = opts.luna || null;
  tryMs = typeof opts.tryMs === 'number' ? opts.tryMs : TRY_MS;
  settleMs = typeof opts.settleMs === 'number' ? opts.settleMs : SETTLE_MS;
  refused = false;
}

// Home's playing pipeline that has a sound decoder and no picture's: { id, port }, or null.
function radioPipeline(reply) {
  var list = Array.isArray(reply) ? reply : reply && reply.pipelines;
  if (!Array.isArray(list)) return null;
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    if (!p || p.type !== 'media' || p.appId !== HOME || !p.id || !Array.isArray(p.resource)) continue;
    var port = -1, picture = false;
    p.resource.forEach(function (r) {
      if (r && r.resource === 'ADEC') port = r.index;
      if (r && /^VDEC/.test(r.resource)) picture = true;
    });
    if (typeof port === 'number' && port >= 0 && !picture) return { id: String(p.id), port: port };
  }
  return null;
}

function connected(status) {
  return !!(status && Array.isArray(status.audio) && status.audio.some(function (a) { return a && a.sink === 'MAIN'; }));
}

function stop() {
  run++;
  clearTimeout(timer);
  timer = null;
}

/*
 * A station plays full screen on Home: its sound is connected, if the TV has
 * not. Called again for the next one; stop() once none plays.
 */
function start() {
  stop();
  if (!luna || refused) return;
  var mine = run, left = TRIES, settledId = null;
  function schedule(delay) {
    timer = setTimeout(look, delay);
    if (timer.unref) timer.unref();
  }
  function again(delay) {
    if (mine !== run || --left <= 0) return;
    schedule(typeof delay === 'number' ? delay : tryMs);
  }
  function look() {
    luna('com.webos.media/getActivePipelines', {}, function (list) {
      if (mine !== run) return;
      var p = radioPipeline(list);
      if (!p) return again();
      luna('com.webos.service.audiooutput/audio/getStatus', {}, function (st) {
        if (mine !== run) return;
        if (!st || st.returnValue === false || connected(st)) return;
        if (settleMs > 0 && settledId !== p.id) {
          var firstSettle = settledId === null;
          settledId = p.id;
          if (firstSettle) return schedule(settleMs);
          return again(settleMs);
        }
        luna('com.webos.service.audio/UMI/connect', { source: 'ADEC', sourcePort: p.port, sink: 'MAIN', activate: true,
          pipelineId: p.id, streamType: 'umimedia',
          pipelineAttribute: { playFormatType: 'media', sourceType: 'MEDIA', sourceAttribute: 'MEDIA' } }, function (r) {
          if (mine !== run) return;
          if (r && r.returnValue !== false && r.connectStatus !== false) return console.log('iptv: connected the radio station\'s sound, which the TV leaves out on Home');
          var why = String(r && (r.errorText || r.errorMessage || r.errorCode) || 'no answer').slice(0, 120);
          console.log('iptv: the TV would not connect the radio station\'s sound: ' + why);
          // A TV without the call is not asked again until the server restarts.
          if (/unknown method|not exist|denied/i.test(why)) refused = true;
          else again();
        });
      });
    });
  }
  look();
}

module.exports = { init: init, start: start, stop: stop, radioPipeline: radioPipeline };
