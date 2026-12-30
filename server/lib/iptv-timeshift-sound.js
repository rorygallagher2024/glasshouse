/*
 * The TV's player offers one sound track of an MPEG-TS stream. Keep all
 * tracks in the recording and select one for each playback connection.
 */
var tsAudio = require('./iptv-tsaudio');

var PACKET = 188;
var PTS_WRAP = 8589934592;
// Fed in slices, so each position in the index is close to its packet: a few tenths of a second of radio.
var SLICE = 32 * PACKET;
// Frames arrive a little out of order; a larger step back, or a long one ahead, is a new timeline.
var BACK_TICKS = 2 * 90000, AHEAD_TICKS = 60 * 90000;

function request(query) {
  var audio = /(?:^|&)audio=(\d{1,4})(?:&|$)/.exec(query);
  var lang = /(?:^|&)lang=([a-z]{3})(?:&|$)/.exec(query);
  var resume = /(?:^|&)resume=(\d{1,12})\.(\d{1,16})(?:&|$)/.exec(query);
  var pid = audio ? +audio[1] : 0;
  if (pid > 8190) pid = 0;
  return {
    pick: pid || lang ? { pid: pid, lang: lang ? lang[1] : '' } : null,
    resume: resume ? { ms: +resume[1], id: resume[2] } : null
  };
}

function Playback(pick, service, start, onSound) {
  this.pick = pick;
  this.service = service;
  this.start = start;
  this.onSound = onSound;
  this.lastSound = '';
  this.end = start;
  this.pts = -1;
  this.firstPts = -1;
  this.elapsed = 0;
  this.points = [];
  this.reset();
}

Playback.prototype.reset = function () {
  var self = this;
  var sound = this.sound = new tsAudio.TsAudio(this.pick, this.service.program);
  this.radio = this.service.radio ? new tsAudio.RadioMux(sound) : null;
  function clockPid() {
    if (self.radio) return self.radio.pid < 0 ? sound.chosen : self.radio.pid;
    // Sound alone, such as a station in a playlist, is timed by the track playing.
    return sound.videoPid < 0 ? sound.chosen : sound.videoPid;
  }
  sound.wants = function (pid, start) { return start && pid === clockPid(); };
  sound.onPacket = function (packet, pid) {
    if (pid === clockPid() && (packet[1] & 0x40)) self.clock(tsAudio.pesPts(packet));
  };
  sound.onTracks = function (tracks, chosen) {
    // Match native playback's first track and RadioMux's preference for regular audio.
    if (chosen < 0 && tracks.length) {
      var first = self.radio && tracks.filter(function (track) { return !track.ad; })[0];
      sound.chosen = (first || tracks[0]).pid;
    }
    var info = { audio: tracks, chosen: sound.chosen }, signature = JSON.stringify(info);
    if (signature !== self.lastSound) {
      self.lastSound = signature;
      self.onSound(info);
    }
  };
};

Playback.prototype.clock = function (pts) {
  if (pts < 0) return;
  if (this.firstPts < 0) this.firstPts = pts;
  var delta = this.pts < 0 ? 0 : (pts - this.pts + PTS_WRAP * 1.5) % PTS_WRAP - PTS_WRAP / 2;
  // A source opened again starts its clock anew; the recording's own time carries on.
  if (delta < -BACK_TICKS || delta > AHEAD_TICKS) {
    this.pts = pts;
    return;
  }
  var elapsed = this.elapsed + delta / 90;
  var points = this.points;
  if (elapsed < 0 || (points.length && elapsed < this.elapsed + 250)) return;
  this.pts = pts;
  this.elapsed = elapsed;
  points.push([elapsed, this.block]);
  if (points.length > 14400) points.splice(0, 3600);
};

Playback.prototype.feed = function (buf, at) {
  // A deleted chunk can leave an incomplete packet in the previous parser.
  if (at !== this.end) this.reset();
  this.end = at + buf.length;
  var parts = [];
  for (var from = 0; from < buf.length; from += SLICE) {
    this.block = at + from - (at + from) % PACKET;
    var part = this.sound.feed(buf.slice(from, from + SLICE));
    if (part.length) parts.push(part);
  }
  if (!parts.length) return null;
  var out = parts.length === 1 ? parts[0] : Buffer.concat(parts);
  return this.radio ? this.radio.feed(out) : out;
};

Playback.prototype.positionAt = function (ms) {
  if (ms === 0) return this.start;
  var points = this.points;
  for (var i = points.length - 1; i >= 0; i--) {
    if (points[i][0] <= ms) return points[i][1];
  }
  return -1;
};

function resumer() {
  var offsets = Object.create(null);
  return function position(playback, resume) {
    // The native player may open the same URL again after replacing the reader.
    if (offsets[resume.id] === undefined) offsets[resume.id] = playback.positionAt(resume.ms);
    return offsets[resume.id];
  };
}

function tracksFor(recorded, relayed) {
  return recorded ? { audio: recorded.audio, chosen: recorded.chosen, text: relayed ? relayed.text : [] } : relayed;
}

module.exports = {
  request: request,
  Playback: Playback,
  resumer: resumer,
  tracksFor: tracksFor
};
