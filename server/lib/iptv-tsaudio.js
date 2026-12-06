/*
 * A satellite tuner's sound tracks, for the Internet TV relay (lib/iptv
 * relayStream).
 *
 * An Enigma2 receiver streams a channel with every sound track it carries
 * (TVN 7 HD from 13°E: Polish in MPEG audio and the original in AC-3), but
 * the TV's own player plays the first one the PMT lists and offers no other
 * (webOS 11 listed one audio track for such a stream). This reads the
 * tracks from the channel's PMT and, once one is chosen by PID or language,
 * rewrites each PMT to list that one alone and drops the others' packets, so
 * the TV's player has no other to choose. Nothing chosen, the stream passes
 * as it came.
 *
 * The receiver passes the transponder's whole PAT (TVN 7 HD's lists 19
 * programs), so the channel's PMT is found by its program number, the
 * service ID in its reference. Its PMT can take more than one packet (TVN 7
 * HD's is 194 bytes, with 80 of CA and other program descriptors): PMT
 * packets are held until the section is whole, then passed on as they came,
 * or as the rewritten section in as many packets as it needs, counted on
 * from the receiver's continuity counter.
 *
 * Strict ES5 for Node 0.12 on webOS 4.
 */
'use strict';

var allocBuffer = require('./util').allocBuffer;

var PACKET = 188;
var SYNC = 0x47;
// A section is at most 1024 bytes; more held than that is not a PMT being built.
var MAX_SECTION = 1024;

// Stream types that are sound by themselves.
var AUDIO_TYPES = { 3: 'MPEG', 4: 'MPEG', 15: 'AAC', 17: 'AAC', 129: 'AC-3', 135: 'E-AC-3' };
// A private stream (type 6) is sound when it carries one of these descriptors.
var AUDIO_DESCRIPTORS = { 106: 'AC-3', 122: 'E-AC-3', 123: 'DTS', 124: 'AAC' };
// ISO 639 descriptor, with its audio type (3: a description for the visually impaired).
var LANGUAGE = 10;
var VISUAL_IMPAIRED = 3;
// Teletext descriptor: per page a language, a type (2: subtitles, 5: for the hard of hearing), magazine and page.
var TELETEXT = 0x56;
var TELETEXT_SUBTITLES = 2;
var TELETEXT_HARD_OF_HEARING = 5;

var CRC_TABLE = (function () {
  var t = [], c, i, j;
  for (i = 0; i < 256; i++) {
    c = i << 24;
    for (j = 0; j < 8; j++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    t.push(c >>> 0);
  }
  return t;
})();

// The CRC-32 of MPEG-2 sections (not zlib's).
function crc32(buf, from, to) {
  var crc = 0xffffffff;
  for (var i = from; i < to; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ buf[i]) & 0xff]) >>> 0;
  return crc >>> 0;
}

/*
 * want: { pid } for a track by its PID, or { lang } for the first track in
 * that language (a description for the visually impaired only when nothing
 * else has it). Either missing from the stream, it passes as it came.
 * program: the channel's program number (its service ID); without one, a PAT
 * with a single program names the PMT.
 */
function TsAudio(want, program) {
  this.want = want || {};
  this.program = program || 0;
  this.carry = null;
  this.pmtPid = -1;
  // The PMT being gathered: its packets as they came, and the section's bytes.
  this.held = [];
  this.section = null;
  this.cc = -1;
  // [{ pid, lang, codec, ad }] once a PMT was read; null until then.
  this.tracks = null;
  // Teletext subtitle pages: [{ pid, lang, magazine, page, hoh }].
  this.subs = [];
  // Every packet, for lib/iptv-teletext; the channel's video PID, for the relay's clock.
  this.onPacket = null;
  this.videoPid = -1;
  this.chosen = -1;
  this.drop = {};
  this.onTracks = null;
}

// Bytes from the tuner in; the bytes to pass on out (possibly empty).
TsAudio.prototype.feed = function (chunk) {
  var data = this.carry ? Buffer.concat([this.carry, chunk]) : chunk;
  this.carry = null;
  var out = [], i = alignment(data, 0), runFrom = -1;
  while (i >= 0 && i + PACKET <= data.length) {
    if (data[i] !== SYNC) {
      if (runFrom >= 0) { out.push(data.slice(runFrom, i)); runFrom = -1; }
      i = alignment(data, i + 1);
      continue;
    }
    var p = data.slice(i, i + PACKET);
    var sent = this.packet(p);
    if (sent === p) {
      if (runFrom < 0) runFrom = i;
    } else {
      // Unchanged packets go out as runs of the input; anything else ends the run.
      if (runFrom >= 0) { out.push(data.slice(runFrom, i)); runFrom = -1; }
      if (sent) out.push(sent);
    }
    i += PACKET;
  }
  if (runFrom >= 0) out.push(data.slice(runFrom, i));
  if (i >= 0 && i < data.length) this.carry = data.slice(i);
  if (!out.length) return allocBuffer(0);
  return out.length === 1 ? out[0] : Buffer.concat(out);
};

// The packet as it goes on: itself, null (dropped or held), or the bytes that replace it.
TsAudio.prototype.packet = function (p) {
  var pid = ((p[1] & 0x1f) << 8) | p[2], start = (p[1] & 0x40) !== 0;
  if (this.onPacket) this.onPacket(p, pid);
  if (this.drop[pid]) return null;
  var at = payloadAt(p);
  if (pid === this.pmtPid) return this.pmtPacket(p, at, start);
  if (pid === 0 && start && at >= 0) this.readPat(p, at);
  return p;
};

TsAudio.prototype.readPat = function (p, at) {
  var s = at + 1 + p[at];
  if (s + 8 > PACKET || p[s] !== 0) return;
  var end = Math.min(PACKET, s + 3 + (((p[s + 1] & 0x0f) << 8) | p[s + 2])) - 4;
  var found = -1, count = 0;
  for (var k = s + 8; k + 4 <= end; k += 4) {
    var number = (p[k] << 8) | p[k + 1];
    // Program 0 is the network's, not a channel.
    if (number === 0) continue;
    count++;
    var pmt = ((p[k + 2] & 0x1f) << 8) | p[k + 3];
    if (number === this.program || (!this.program && found < 0)) found = pmt;
  }
  if (found < 0 || (!this.program && count !== 1)) return;
  if (found !== this.pmtPid) {
    this.pmtPid = found;
    this.held = [];
    this.section = null;
  }
};

// A packet of the PMT's PID: held until its section is whole.
TsAudio.prototype.pmtPacket = function (p, at, start) {
  if (at < 0) return p;
  if (start) {
    // A section left unfinished goes on as it came.
    var unfinished = this.release();
    var s = at + 1 + p[at];
    if (s >= PACKET) return joinPackets(unfinished, p);
    this.held = [p];
    this.section = p.slice(s);
    return joinPackets(unfinished, this.whole());
  }
  if (!this.section) return p;
  this.held.push(p);
  this.section = Buffer.concat([this.section, p.slice(at)]);
  return this.whole();
};

// The held packets, as they came; none held, null.
TsAudio.prototype.release = function () {
  var held = this.held;
  this.held = [];
  this.section = null;
  if (held.length) this.cc = held[held.length - 1][3] & 0x0f;
  return held.length ? Buffer.concat(held) : null;
};

// The PMT section once it is whole: passed on, or rewritten; null while it is not.
TsAudio.prototype.whole = function () {
  var sec = this.section;
  if (sec.length < 3) return null;
  var length = 3 + (((sec[1] & 0x0f) << 8) | sec[2]);
  if (sec[0] !== 2 || length > MAX_SECTION) return this.release();
  if (sec.length < length) return this.held.length * PACKET > MAX_SECTION + PACKET ? this.release() : null;
  var rewritten = this.readPmt(sec.slice(0, length));
  if (!rewritten) return this.release();
  var first = this.held[0];
  this.held = [];
  this.section = null;
  return this.packets(first, rewritten);
};

/*
 * The tracks a PMT section lists, learnt; the section with one sound track
 * when one is chosen and there is more than one, else null.
 */
TsAudio.prototype.readPmt = function (sec) {
  var end = sec.length;
  if (end < 16 || crc32(sec, 0, end - 4) !== sec.readUInt32BE(end - 4)) return null;
  var pcrPid = ((sec[8] & 0x1f) << 8) | sec[9];
  var first = 12 + (((sec[10] & 0x0f) << 8) | sec[11]);
  var entries = [], tracks = [], subs = [];
  for (var k = first; k + 5 <= end - 4;) {
    var type = sec[k], esPid = ((sec[k + 1] & 0x1f) << 8) | sec[k + 2];
    var next = k + 5 + (((sec[k + 3] & 0x0f) << 8) | sec[k + 4]);
    if (next > end - 4) return null;
    var codec = AUDIO_TYPES[type] || '', lang = '', ad = false;
    for (var d = k + 5; d + 2 <= next; d += 2 + sec[d + 1]) {
      if (type === 6 && AUDIO_DESCRIPTORS[sec[d]]) codec = AUDIO_DESCRIPTORS[sec[d]];
      if (sec[d] === LANGUAGE && sec[d + 1] >= 4 && d + 6 <= next) {
        lang = String.fromCharCode(sec[d + 2], sec[d + 3], sec[d + 4]).toLowerCase().replace(/[^a-z]/g, '');
        ad = sec[d + 5] === VISUAL_IMPAIRED;
      }
      if (type === 6 && sec[d] === TELETEXT) {
        for (var t = d + 2; t + 5 <= d + 2 + sec[d + 1] && t + 5 <= next; t += 5) {
          var kind = sec[t + 3] >> 3;
          if (kind !== TELETEXT_SUBTITLES && kind !== TELETEXT_HARD_OF_HEARING) continue;
          subs.push({ pid: esPid, lang: String.fromCharCode(sec[t], sec[t + 1], sec[t + 2]).toLowerCase().replace(/[^a-z]/g, ''),
            magazine: (sec[t + 3] & 7) || 8, page: sec[t + 4], hoh: kind === TELETEXT_HARD_OF_HEARING });
        }
      }
    }
    if (this.videoPid < 0 && (type === 0x1b || type === 0x24 || type === 0x02)) this.videoPid = esPid;
    entries.push({ from: k, to: next, pid: esPid, audio: !!codec });
    if (codec) tracks.push({ pid: esPid, lang: lang, codec: codec, ad: ad });
    k = next;
  }
  this.learn(tracks, subs);
  if (this.chosen < 0 || tracks.length < 2) return null;

  var parts = [sec.slice(0, first)], chosen = this.chosen, drop = {};
  entries.forEach(function (e) {
    if (e.audio && e.pid !== chosen) {
      // The PCR may ride on a sound track: its packets still go, unlisted.
      if (e.pid !== pcrPid) drop[e.pid] = true;
      return;
    }
    parts.push(sec.slice(e.from, e.to));
  });
  this.drop = drop;
  parts.push(allocBuffer(4));
  var out = Buffer.concat(parts), length = out.length - 3;
  out[1] = (sec[1] & 0xf0) | ((length >> 8) & 0x0f);
  out[2] = length & 0xff;
  out.writeUInt32BE(crc32(out, 0, out.length - 4), out.length - 4);
  return out;
};

// A section in packets of the PMT's PID, counted on from the last one sent.
TsAudio.prototype.packets = function (first, sec) {
  var out = [], at = 0, pid = ((first[1] & 0x1f) << 8) | first[2];
  var cc = this.cc < 0 ? (first[3] & 0x0f) : (this.cc + 1) & 0x0f;
  while (at < sec.length || !out.length) {
    var p = allocBuffer(PACKET), w = 4;
    p.fill(0xff);
    p[0] = SYNC;
    p[1] = (out.length ? 0 : 0x40) | (pid >> 8);
    p[2] = pid & 0xff;
    p[3] = 0x10 | cc;
    if (!out.length) p[w++] = 0;
    var n = Math.min(PACKET - w, sec.length - at);
    sec.copy(p, w, at, at + n);
    at += n;
    out.push(p);
    this.cc = cc;
    cc = (cc + 1) & 0x0f;
  }
  return Buffer.concat(out);
};

// The tracks a PMT lists, and the one wanted among them.
TsAudio.prototype.learn = function (tracks, subs) {
  var want = this.want, chosen = -1, i;
  if (want.pid) {
    for (i = 0; i < tracks.length; i++) if (tracks[i].pid === want.pid) chosen = tracks[i].pid;
  } else if (want.lang) {
    for (i = 0; i < tracks.length && chosen < 0; i++) if (tracks[i].lang === want.lang && !tracks[i].ad) chosen = tracks[i].pid;
    for (i = 0; i < tracks.length && chosen < 0; i++) if (tracks[i].lang === want.lang) chosen = tracks[i].pid;
  }
  subs = subs || [];
  var changed = chosen !== this.chosen || JSON.stringify(tracks) !== JSON.stringify(this.tracks) || JSON.stringify(subs) !== JSON.stringify(this.subs);
  this.chosen = chosen;
  if (chosen < 0) this.drop = {};
  this.tracks = tracks;
  this.subs = subs;
  if (changed && this.onTracks) this.onTracks(tracks, chosen, subs);
};

function joinPackets(a, b) {
  if (!a) return b;
  if (!b) return a;
  return Buffer.concat([a, b]);
}

// Where a packet's payload starts, or -1 with none.
function payloadAt(p) {
  var control = (p[3] >> 4) & 3;
  if (!(control & 1)) return -1;
  var at = 4;
  if (control & 2) at += 1 + p[4];
  return at < PACKET ? at : -1;
}

// The first offset from which two packets in a row start with the sync byte, or -1.
function alignment(data, from) {
  for (var i = from; i < data.length; i++) {
    if (data[i] !== SYNC) continue;
    if (i + PACKET >= data.length || data[i + PACKET] === SYNC) return i;
  }
  return -1;
}

module.exports = {
  TsAudio: TsAudio,
  crc32: crc32
};
