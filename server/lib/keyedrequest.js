'use strict';
/*
 * lib/keyedrequest.js - a request to the owner's own server (Jellyfin, Immich)
 * that carries an API key in a header
 *
 * Made in this process, never by curl, whose command line every process on the
 * TV can read. A redirect is an error, not followed: the key would go with the
 * request to wherever it pointed. A certificate that does not check out is
 * refused, after one more try with Glasshouse's own roots: webOS 4's Node 0.12
 * predates Let's Encrypt's ISRG Root X1. An error says what kind it is and
 * never holds the address, the headers or what the server answered.
 *
 * Strict ES5: runs on node 0.12.
 */
var fs = require('fs');
var path = require('path');
var http = require('http');
var https = require('https');
var urlLib = require('url');
var util = require('./util');

var caFile = path.join(__dirname, 'ca-roots.pem');
var caPem = null;
var CERT_RE = /CERT|certificate|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET)|unable to (?:verify|get)/i;

function certificateRefused(e) { return CERT_RE.test(String(e.code || '') + ' ' + String(e.message || '')); }

function bundledRoots() {
  if (caPem === null) {
    try { caPem = fs.readFileSync(caFile, 'utf8'); } catch (e) { caPem = ''; }
  }
  return caPem;
}

/**
 * @param {string} kind certificate, status, big or network
 * @param {number=} status
 * @returns {any}
 */
function failure(kind, status) {
  /** @type {any} */
  var e = new Error(kind);
  e.kind = kind;
  if (status) e.status = status;
  return e;
}

/**
 * cb(null, Buffer) for a 200 or 201, cb(error) with its kind for anything else.
 * @param {{ url: string, headers: Object, method?: string, body?: string,
 *   address?: string, ms: number, max: number }} o address is the host's,
 *   already looked up; ms how long the server may be silent, a third of the
 *   whole request
 * @param {function(any, any=): void} cb
 */
function request(o, cb) {
  attempt(o, null, function (err, buf) {
    if (!err || err.kind !== 'certificate') return cb(err, buf);
    var roots = bundledRoots();
    if (!roots) return cb(err);
    attempt(o, roots, cb);
  });
}

function attempt(o, ca, cb) {
  var done = false, req = null, deadline = null;
  function finish(err, buf) {
    if (done) return;
    done = true;
    if (deadline) clearTimeout(deadline);
    if (err && req) req.abort();
    cb(err, buf);
  }
  /** @type {any} */
  var opts = urlLib.parse(o.url);
  opts.method = o.method || 'GET';
  opts.headers = {};
  Object.keys(o.headers).forEach(function (k) { opts.headers[k] = o.headers[k]; });
  if (o.body !== undefined) opts.headers['Content-Length'] = util.toBuffer(o.body).length;
  if (o.address && opts.protocol === 'http:') {
    opts.headers.Host = opts.host;
    delete opts.host;
    opts.hostname = o.address;
  }
  if (opts.protocol === 'https:' && util.tlsCurves) opts.ecdhCurve = util.tlsCurves;
  if (ca) opts.ca = [ca];
  try {
    req = (opts.protocol === 'https:' ? https : http).request(opts, function (res) {
      if (res.statusCode !== 200 && res.statusCode !== 201) return finish(failure('status', res.statusCode));
      var parts = [], size = 0;
      res.on('data', function (d) {
        size += d.length;
        if (size > o.max) return finish(failure('big'));
        parts.push(d);
      });
      res.on('end', function () { finish(null, Buffer.concat(parts)); });
      res.on('aborted', function () { finish(failure('network')); });
      res.on('error', function () { finish(failure('network')); });
    });
  } catch (e) { return finish(failure('network')); }
  req.on('error', function (/** @type {any} */ e) {
    finish(failure(certificateRefused(e) ? 'certificate' : 'network'));
  });
  req.setTimeout(o.ms, function () { finish(failure('network')); });
  deadline = setTimeout(function () { finish(failure('network')); }, o.ms * 3);
  req.end(o.body);
}

module.exports = { request: request, bundledRoots: bundledRoots, certificateRefused: certificateRefused };
