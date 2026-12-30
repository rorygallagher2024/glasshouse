/*
 * Subtitle tracks and cues shared by the pause worker and its mirror.
 */
var Teletext = require('./iptv-teletext').Teletext;
var dvbSub = require('./iptv-dvbsub');

function listed(subs) {
  return subs.map(function (track) {
    var page = track.page;
    if (track.dvb) {
      return { dvb: true, pid: track.pid, page: page, extra: track.extra, lang: track.lang, hoh: track.hoh, id: dvbSub.idOf(track) };
    }
    var id = String(track.magazine) + (page < 16 ? '0' : '') + page.toString(16).toUpperCase();
    return { pid: track.pid, magazine: track.magazine, page: page, lang: track.lang, hoh: track.hoh, id: id };
  });
}

function TextTap(subs) {
  var self = this;
  this.pending = [];
  this.tele = new Teletext(subs.filter(function (track) { return !track.dvb; }));
  this.tele.onCue = function (id, cue) { self.pending.push([id, cue.pts, cue.lines]); };
}

TextTap.prototype.wanted = function (pid) { return this.tele.wanted(pid); };
TextTap.prototype.packet = function (packet, pid) { this.tele.packet(packet, pid); };
TextTap.prototype.take = function () {
  var cues = this.pending;
  this.pending = [];
  return cues;
};

function TextCues() {
  this.pages = Object.create(null);
  this.seq = 0;
}

TextCues.prototype.add = function (list) {
  var self = this;
  list.forEach(function (item) {
    var cues = self.pages[item[0]] || (self.pages[item[0]] = []);
    cues.push({ seq: ++self.seq, pts: item[1], lines: item[2] });
    if (cues.length > 120) cues.shift();
  });
};
TextCues.prototype.cues = function (id, since) {
  return (this.pages[id] || []).filter(function (cue) { return cue.seq > since; });
};

function restart(reader, run) {
  reader.pictures = [];
  reader.pages = [];
  reader.dvb = reader.tele = null;
  reader.teleSeq = 0;
  reader.playing = true;
  reader.run = run;
}

function setTracks(reader, tracks, page) {
  var pictures = tracks.filter(function (track) { return track.dvb; });
  var pages = tracks.filter(function (track) { return !track.dvb; });
  if (JSON.stringify(pages) !== JSON.stringify(reader.pages || [])) {
    reader.pages = pages;
    // Home has read up to a number: cues from a new list of pages count on from it.
    if (reader.tele) reader.teleSeq = reader.tele.seq;
    reader.tele = pages.length ? new TextCues() : null;
    if (reader.tele) reader.tele.seq = reader.teleSeq || 0;
  }
  if (JSON.stringify(pictures) !== JSON.stringify(reader.pictures)) {
    reader.pictures = pictures;
    var selected = pictures.filter(function (track) { return track.id === page; });
    reader.dvb = selected.length ? new dvbSub.DvbSub(selected) : null;
  }
}

function readerFor(open, has) {
  var fallback = null, live = false;
  for (var i = open.length - 1; i >= 0; i--) {
    var reader = open[i];
    if (reader.mirror === 'gone') continue;
    if (reader.mirror) {
      if (reader.playing) return !live && has(reader) ? reader : null;
      if (!fallback && has(reader)) fallback = reader;
    } else {
      if (has(reader)) return reader;
      if (reader.ready) live = true;
    }
  }
  return fallback;
}

module.exports = {
  listed: listed,
  TextTap: TextTap,
  TextCues: TextCues,
  restart: restart,
  setTracks: setTracks,
  readerFor: readerFor
};
