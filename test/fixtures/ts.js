/* Transport stream packets and sections for the recording tests. */
var allocBuffer = require('../../server/lib/util').allocBuffer;

function tsPacket(pid, value) {
  var ts = allocBuffer(188);
  ts.fill(value);
  ts[0] = 0x47;
  ts[1] = pid >> 8;
  ts[2] = pid & 255;
  ts[3] = 0x10;
  return ts;
}

function patPackets(pmt, cc) {
  var crc32 = require('../../server/lib/iptv-tsaudio').crc32;
  var section = allocBuffer(200);
  section[1] = 0xb0;
  section[2] = section.length - 3;
  section[4] = 1;
  section[5] = 0xc1;
  for (var i = 0; i < 47; i++) {
    section.writeUInt16BE(i + 1, 8 + i * 4);
    section.writeUInt16BE(0xe000 | (pmt[i] || 300 + i), 10 + i * 4);
  }
  section.writeUInt32BE(crc32(section, 0, section.length - 4), section.length - 4);
  var first = tsPacket(0, 0xff), second = tsPacket(0, 0xff);
  first[1] = 0x40;
  first[3] |= cc & 15;
  first[4] = 0;
  second[3] |= (cc + 1) & 15;
  section.copy(first, 5, 0, 183);
  section.copy(second, 4, 183);
  return [first, second];
}

// A section starting on a packet of its own, with its length and CRC filled in.
function sectionPackets(pid, section, cc) {
  var crc32 = require('../../server/lib/iptv-tsaudio').crc32;
  var length = section.length - 3;
  section[1] = 0xb0 | (length >> 8);
  section[2] = length & 255;
  section.writeUInt32BE(crc32(section, 0, section.length - 4), section.length - 4);
  var first = tsPacket(pid, 0xff);
  first[1] |= 64;
  first[3] |= cc;
  first[4] = 0;
  section.copy(first, 5, 0, 183);
  if (section.length <= 183) return [first];
  var second = tsPacket(pid, 0xff);
  second[3] |= (cc + 1) & 15;
  section.copy(second, 4, 183);
  return [first, second];
}

module.exports = { tsPacket: tsPacket, patPackets: patPackets, sectionPackets: sectionPackets };
