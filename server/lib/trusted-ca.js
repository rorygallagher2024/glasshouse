/*
 * lib/trusted-ca.js - the CA file shared by MQTT and Home Assistant TLS, and
 * the TV's own list of root certificates
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');

/*
 * Shared by MQTT and Home Assistant TLS. MQTT replaces its trust list with
 * the file when present; Home Assistant uses it only as a fallback from
 * Node's built-in roots, which webOS Node 0.12 needs for ISRG Root X1.
 */
var CA_FILE = path.join(__dirname, '..', 'mqtt-ca.pem');

var REFUSED_CODES = {
  DEPTH_ZERO_SELF_SIGNED_CERT: true,
  SELF_SIGNED_CERT_IN_CHAIN: true,
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: true,
  UNABLE_TO_GET_ISSUER_CERT: true,
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: true,
  CERT_UNTRUSTED: true
};

var REFUSED_MESSAGE = /unable to get (?:local )?issuer certificate|unable to verify the first certificate|self[- ]signed certificate(?: in certificate chain)?|certificate (?:is )?not trusted|certificate has unknown ca/i;

function read() {
  try {
    return fs.readFileSync(CA_FILE);
  } catch (e) {
    return undefined;
  }
}

// Newer than the roots built into the Node of webOS 4 and earlier.
var SYSTEM_FILES = ['/etc/ssl/certs/ca-certificates.crt', '/etc/ssl/certs/ca-bundle.crt'];

/*
 * The TV's root certificates, or undefined where it has no list. One string
 * each: Node 0.10 and 0.12 take only the first certificate of a file.
 */
function readSystem() {
  for (var i = 0; i < SYSTEM_FILES.length; i++) {
    try {
      var list = fs.readFileSync(SYSTEM_FILES[i], 'utf8')
        .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
      if (list) return list;
    } catch (e) { /* next */ }
  }
  return undefined;
}

/*
 * Whether err means the built-in roots refused the chain, so the shared CA
 * file is worth trying. Hostname, expiry and not-yet-valid failures are not
 * trust-chain refusals, and must not trigger a retry.
 */
function isCertificateRefused(err) {
  if (!err) return false;
  var code = String(err.code || '');
  var message = String(err.message || err);
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
      code === 'CERT_HAS_EXPIRED' ||
      code === 'CERT_NOT_YET_VALID') {
    return false;
  }
  if (/altname|hostname|doesn't match|does not match|\bip\b/i.test(message) ||
      /expired|not yet valid/i.test(message)) {
    return false;
  }
  // Node 0.10 gives the code as the message.
  if (REFUSED_CODES[code] || REFUSED_CODES[message]) return true;
  return REFUSED_MESSAGE.test(message);
}

module.exports = { read: read, readSystem: readSystem, isCertificateRefused: isCertificateRefused };
