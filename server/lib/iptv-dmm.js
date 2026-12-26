'use strict';

var parse = require('./iptv-parse');
var ELEMENT_BYTES = 64 * 1024;

function reference(value) {
  var match = /^((?:[0-9a-f]+:){10})/i.exec(String(value || '').trim());
  return match ? match[1] : '';
}

function piconPath(value) {
  var ref = reference(value);
  return ref ? '/file?file=/usr/share/enigma2/picon/' + ref.slice(0, -1).replace(/:/g, '_') + '.png' : '';
}

function eventText(value) {
  var text = String(value || '').trim();
  return text === 'None' ? '' : text.replace(/\u008a/g, '\n');
}

function invalid() { return parse.LimitError('format'); }

/*
 * DMM returns shallow XML lists. Retain one record and an unfinished token,
 * with a byte limit on each. Lists themselves can span several megabytes.
 */
function XmlReader(root, element, onRecord) {
  this.root = root;
  this.element = element;
  this.onRecord = onRecord;
  this.stack = [];
  this.pending = '';
  this.record = null;
  this.sawRoot = false;
}

XmlReader.prototype.push = function (text) {
  var input = this.pending + text, at = 0, token;
  // Defer trailing text so entities can span chunks without retrying a lookahead at every character.
  var tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?[\w:.-]+(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+/g;
  while ((token = tokens.exec(input)) && token.index === at) {
    if (tokens.lastIndex === input.length && token[0].charAt(0) !== '<') break;
    this.readToken(token[0]);
    at = tokens.lastIndex;
  }
  this.pending = input.slice(at);
  if (Buffer.byteLength(this.pending, 'utf8') > ELEMENT_BYTES) throw invalid();
};

XmlReader.prototype.readToken = function (token) {
  var tag = /^<(\/?)([\w:.-]+)/.exec(token);
  var bytes = Buffer.byteLength(token, 'utf8');
  if (bytes > ELEMENT_BYTES) throw invalid();
  if (this.record) {
    this.record.bytes += bytes;
    if (this.record.bytes > ELEMENT_BYTES) throw invalid();
  }
  if (!tag) {
    if (token.indexOf('<!--') === 0 || token.indexOf('<?') === 0) return;
    var cdata = token.indexOf('<![CDATA[') === 0;
    if (!this.stack.length && /\S/.test(token)) throw invalid();
    if (this.record && this.stack.length <= this.record.depth + 1) {
      this.record.text += cdata ? token.slice(9, -3) : parse.unescapeXml(token);
    }
    return;
  }
  var name = tag[2], closing = tag[1] === '/', selfClosing = /\/>$/.test(token);
  if (!closing) {
    if (!this.stack.length) {
      if (this.sawRoot || (this.root && name !== this.root)) throw invalid();
      this.sawRoot = true;
    }
    if (this.stack.length >= 16) throw invalid();
    this.stack.push(name);
    var depth = this.stack.length;
    if (!this.record && name === this.element && (depth === 2 || (!this.root && depth === 1))) {
      this.record = { depth: depth, bytes: bytes, fields: Object.create(null), text: '' };
    } else if (this.record && this.stack.length === this.record.depth + 1) {
      this.record.text = '';
    }
    if (!selfClosing) return;
  }
  if (this.stack[this.stack.length - 1] !== name) throw invalid();
  if (this.record && this.stack.length === this.record.depth + 1) this.record.fields[name] = this.record.text;
  if (this.record && this.stack.length === this.record.depth) {
    var record = this.record;
    this.record = null;
    this.onRecord(record.fields, record.text);
  }
  this.stack.pop();
};

XmlReader.prototype.end = function () {
  if (!this.sawRoot || this.stack.length || /\S/.test(this.pending)) throw invalid();
};

function session(text) {
  var values = [];
  var reader = new XmlReader('', 'e2sessionid', function (fields, value) { values.push(value.trim()); });
  reader.push(text);
  reader.end();
  if (values.length !== 1 || !/^[^\x00-\x20\x7f]{1,256}$/.test(values[0])) throw invalid();
  return values[0];
}

module.exports = { reference: reference, piconPath: piconPath, eventText: eventText, XmlReader: XmlReader, session: session };
