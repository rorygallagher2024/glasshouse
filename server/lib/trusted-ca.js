/*
 * lib/trusted-ca.js - the CA file shared by MQTT and Home Assistant TLS
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');

/*
 * Shared by MQTT and Home Assistant TLS. When present it replaces Node's
 * built-in root list, which webOS Node 0.12 needs for ISRG Root X1 and
 * private CAs; it must then hold every root both clients need.
 */
var CA_FILE = path.join(__dirname, '..', 'mqtt-ca.pem');

function read() {
  try {
    return fs.readFileSync(CA_FILE);
  } catch (e) {
    return undefined;
  }
}

module.exports = { read: read };
