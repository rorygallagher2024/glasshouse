/*
 * lib/iptv-pack.js - many small texts in a few files, for the IPTV lineup
 *
 * A guide has two or three days for each channel and a lineup a play link for
 * each. A file apiece came to 17,000 files and folders for 6,000 channels,
 * and twice that while a guide was replaced; the storage of an OLED65B8SLC
 * (webOS 4.4.3) holds 32,768 in all, LG's own among them, and filled up with
 * 75 MB of it still free. So a folder has at most 65 files here:
 *
 *   P00 to P63   each channel's texts, by a hash of its key
 *   OVER         texts that stand before those in P00 to P63: a favourite's
 *                short guide, so that the rest, linked from the last guide,
 *                is not written again every half hour
 *
 * A file is the texts one after another, then its index as JSON,
 * { key: { sub: [offset, bytes, 1 where deflated] } }, then the index's length
 * in ten digits.
 * A folder from an earlier version, a file (or a folder of files) named for
 * each key, is read too, until the next refresh replaces it.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var zlib = require('zlib');
var util = require('./util');

var SHARDS = 64;
var OVER = 'OVER';
var TAIL = 10;
// Held in memory between writes to the storage, over all the files.
var HOLD_BYTES = 1024 * 1024;

/*
 * Deflated where that is worth it: a day's guide for 6,000 channels is some
 * 70 MB of text, as much as a B8 has free. Node 0.10 cannot at once, and
 * keeps the text as it is.
 */
var DEFLATE_FROM = 400;
// Small work areas: node 0.12 keeps each call's until it next collects, and with zlib's own sizes a job grew by 80 MB.
var ZIP = { level: 1, windowBits: 12, memLevel: 4, chunkSize: 2048 };
function squeeze(buf) {
  if (buf.length < DEFLATE_FROM || !zlib.deflateRawSync) return null;
  var out = zlib.deflateRawSync(buf, ZIP);
  return out.length < buf.length ? out : null;
}
function unsqueeze(buf, deflated) { return (deflated ? zlib.inflateRawSync(buf, { windowBits: ZIP.windowBits, chunkSize: 8192 }) : buf).toString('utf8'); }

function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

function shardOf(key) {
  var h = 0;
  for (var i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  h = h % SHARDS;
  return 'P' + (h < 10 ? '0' : '') + h;
}

/*
 * Texts added in any order; one key's sub added again takes the earlier one's
 * place. opts: over (all in OVER), charge (told of the bytes before a write).
 */
function Writer(dir, opts) {
  opts = opts || {};
  this.dir = dir;
  this.over = !!opts.over;
  this.charge = opts.charge || function () {};
  this.files = {};
  this.held = 0;
}

Writer.prototype.add = function (key, sub, text) {
  var name = this.over ? OVER : shardOf(key);
  var f = this.files[name] = this.files[name] || { parts: [], held: 0, size: 0, index: {} };
  var plain = util.toBuffer(text), small = squeeze(plain), buf = small || plain;
  if (!own(f.index, key)) f.index[key] = {};
  f.index[key][sub] = small ? [f.size, buf.length, 1] : [f.size, buf.length];
  f.parts.push(buf);
  f.size += buf.length;
  f.held += buf.length;
  this.held += buf.length;
  if (this.held >= HOLD_BYTES) this.flush();
};

// A key with nothing: what a file under OVER has of it is not read.
Writer.prototype.none = function (key) {
  var name = this.over ? OVER : shardOf(key);
  (this.files[name] = this.files[name] || { parts: [], held: 0, size: 0, index: {} }).index[key] = {};
};

Writer.prototype.append = function (name, buf) {
  this.charge(buf.length);
  fs.appendFileSync(path.join(this.dir, name), buf, { mode: 384 });
};

Writer.prototype.flush = function () {
  var self = this;
  Object.keys(this.files).forEach(function (name) {
    var f = self.files[name];
    if (!f.parts.length) return;
    self.append(name, Buffer.concat(f.parts, f.held));
    f.parts = [];
    f.held = 0;
  });
  this.held = 0;
};

Writer.prototype.finish = function () {
  var self = this;
  this.flush();
  Object.keys(this.files).forEach(function (name) {
    var index = util.toBuffer(JSON.stringify(self.files[name].index));
    self.append(name, Buffer.concat([index, util.toBuffer(('000000000' + index.length).slice(-TAIL))]));
  });
  this.files = {};
};

// ---------------------------------------------------------------- reading

function readAt(fd, at, bytes) {
  var buf = util.allocBuffer(bytes), got = 0, n;
  while (got < bytes && (n = fs.readSync(fd, buf, got, bytes - got, at + got)) > 0) got += n;
  if (got < bytes) throw new Error('short read');
  return buf;
}

// fn(fd, index) on an open file, or null where there is none or it is cut short.
function withFile(file, fn) {
  var fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) { return null; }
  try {
    var size = fs.fstatSync(fd).size;
    var bytes = parseInt(readAt(fd, size - TAIL, TAIL).toString('ascii'), 10);
    if (!(bytes > 0) || bytes > size - TAIL) return null;
    return fn(fd, JSON.parse(readAt(fd, size - TAIL - bytes, bytes).toString('utf8')));
  } catch (e) {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

// An earlier version's { sub: file } for a key, or null: a day's file each, or a play link and its .fallback.
function oldFiles(dir, key) {
  var at = path.join(dir, key), st, out = {};
  try { st = fs.statSync(at); } catch (e) { return null; }
  if (st.isDirectory()) {
    fs.readdirSync(at).forEach(function (f) { if (/^\d{8}\.json$/.test(f)) out[f.slice(0, 8)] = path.join(at, f); });
  } else {
    out[''] = at;
    if (fs.existsSync(at + '.fallback')) out.fallback = at + '.fallback';
  }
  return out;
}

// Every text of one key, { sub: text }, or null; only: just that one.
function readAll(dir, key, only) {
  var names = [OVER, shardOf(key)], out = {};
  for (var i = 0; i < names.length; i++) {
    var hit = withFile(path.join(dir, names[i]), function (fd, index) {
      if (!own(index, key)) return null;
      Object.keys(index[key]).forEach(function (sub) {
        if (only === undefined || sub === only) out[sub] = unsqueeze(readAt(fd, index[key][sub][0], index[key][sub][1]), index[key][sub][2]);
      });
      return out;
    });
    if (hit) return hit;
  }
  var old = oldFiles(dir, key);
  if (!old) return null;
  Object.keys(old).forEach(function (sub) {
    if (only === undefined || sub === only) try { out[sub] = fs.readFileSync(old[sub], 'utf8'); } catch (e) {}
  });
  return out;
}

// One text of one key, or null: what a request for a single channel reads.
function read(dir, key, sub) {
  var all = readAll(dir, key, sub);
  return all && own(all, sub) ? all[sub] : null;
}

/*
 * A folder read channel by channel. One file at a time is held whole, so a
 * caller goes through its keys in the order of inOrder().
 */
function Reader(dir) {
  this.dir = dir;
  this.overFile = this.load(OVER);
  this.name = null;
  this.file = null;
}

Reader.prototype.load = function (name) {
  return withFile(path.join(this.dir, name), function (fd, index) { return { buf: readAt(fd, 0, fs.fstatSync(fd).size), index: index }; });
};

// { sub: text } for a key, or null.
Reader.prototype.get = function (key) {
  var f = this.overFile, out = {};
  if (!f || !own(f.index, key)) {
    var name = shardOf(key);
    if (name !== this.name) { this.name = name; this.file = null; this.file = this.load(name); }
    f = this.file;
  }
  if (f && own(f.index, key)) {
    Object.keys(f.index[key]).forEach(function (sub) {
      var at = f.index[key][sub];
      out[sub] = unsqueeze(f.buf.slice(at[0], at[0] + at[1]), at[2]);
    });
    return out;
  }
  var old = oldFiles(this.dir, key);
  if (!old) return null;
  Object.keys(old).forEach(function (sub) { try { out[sub] = fs.readFileSync(old[sub], 'utf8'); } catch (e) {} });
  return out;
};

// The keys in OVER.
Reader.prototype.overKeys = function () { return this.overFile ? Object.keys(this.overFile.index) : []; };

// Every key there is, in the order to read them.
Reader.prototype.keys = function () {
  var seen = {}, dir = this.dir;
  function note(k) { seen[k] = true; }
  this.overKeys().forEach(note);
  var names = [];
  try { names = fs.readdirSync(dir); } catch (e) {}
  names.forEach(function (n) {
    if (/^P\d\d$/.test(n)) withFile(path.join(dir, n), function (fd, index) { Object.keys(index).forEach(note); });
    else if (/^[a-z][0-9a-z]{1,24}$/.test(n)) note(n);
  });
  return inOrder(Object.keys(seen));
};

// Keys of one file next to each other, each file's in the order given.
function inOrder(keys) {
  var by = {};
  keys.forEach(function (k) { var s = shardOf(k); (by[s] = by[s] || []).push(k); });
  return Object.keys(by).sort().reduce(function (out, s) { return out.concat(by[s]); }, []);
}

// The P files' names in a folder: none where it is an earlier version's.
function packs(dir) {
  try { return fs.readdirSync(dir).filter(function (n) { return /^P\d\d$/.test(n); }); } catch (e) { return []; }
}

// ---------------------------------------------------------------- spill

/*
 * Lines kept on the storage by an id until all of an id's are wanted: a
 * guide's programmes as they are read, which came to more than the job's
 * memory for a few thousand channels. Held in memory up to HOLD_CHARS, then
 * written a block for each id.
 */
var HOLD_CHARS = 1024 * 1024;

function Spill(file, charge) {
  this.fd = fs.openSync(file, 'w+', 384);
  this.file = file;
  this.charge = charge || function () {};
  this.lines = Object.create(null);
  this.blocks = Object.create(null);
  this.held = 0;
  this.at = 0;
}

Spill.prototype.add = function (id, line) {
  (this.lines[id] = this.lines[id] || []).push(line);
  this.held += line.length + 1;
  if (this.held >= HOLD_CHARS) this.flush();
};

Spill.prototype.flush = function () {
  var self = this, parts = [], bytes = 0;
  function out() {
    if (!parts.length) return;
    var buf = Buffer.concat(parts, bytes), done = 0;
    self.charge(buf.length);
    while (done < buf.length) done += fs.writeSync(self.fd, buf, done, buf.length - done, null);
    parts = [];
    bytes = 0;
  }
  Object.keys(this.lines).forEach(function (id) {
    var plain = util.toBuffer(self.lines[id].join('\n') + '\n'), small = squeeze(plain), buf = small || plain;
    (self.blocks[id] = self.blocks[id] || []).push(self.at, buf.length, small ? 1 : 0);
    self.at += buf.length;
    parts.push(buf);
    bytes += buf.length;
    if (bytes >= 256 * 1024) out();
  });
  out();
  this.lines = Object.create(null);
  this.held = 0;
};

// An id's lines, in the order they were added.
Spill.prototype.read = function (id) {
  var b = this.blocks[id] || [], text = '';
  for (var i = 0; i < b.length; i += 3) text += unsqueeze(readAt(this.fd, b[i], b[i + 1]), b[i + 2]);
  var out = text ? text.slice(0, -1).split('\n') : [];
  return this.lines[id] ? out.concat(this.lines[id]) : out;
};

Spill.prototype.close = function () {
  try { fs.closeSync(this.fd); } catch (e) {}
  try { fs.unlinkSync(this.file); } catch (e) {}
};

module.exports = {
  Writer: Writer,
  Reader: Reader,
  Spill: Spill,
  read: read,
  readAll: readAll,
  packs: packs,
  inOrder: inOrder,
  OVER: OVER,
  SHARDS: SHARDS
};
