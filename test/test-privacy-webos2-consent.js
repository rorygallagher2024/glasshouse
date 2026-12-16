/**
 * test/test-privacy-webos2-consent.js - consent flags on a TV with no agreement documents
 *
 * webOS 2 (a 49UF850V on 2.2.3) keeps eulaStatus but has no eulaInfoNetwork:
 * getSystemSettings answers "There is no matched result from DB". The flag is
 * then written alone, and the others are left as they were.
 */
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var privacy = require('../server/lib/privacy');

console.log('Running test-privacy-webos2-consent.js ...');

var dir = fs.mkdtempSync ? fs.mkdtempSync(path.join(os.tmpdir(), 'glasshouse-w2c-')) : path.join(os.tmpdir(), 'glasshouse-w2c-' + process.pid);
if (!fs.existsSync(dir)) fs.mkdirSync(dir);

// The flags as a 49UF850V on webOS 2.2.3 reports them.
var tv = { eulaStatus: { acrAllowed: false, additionalDataAllowed: true, cookiesAllowed: false,
                         customAdAllowed: true, customadsAllowed: false, generalTermsAllowed: true,
                         networkAllowed: true, remoteDiagAllowed: false, voiceAllowed: true } };
var writes = [];
var docsReply = { returnValue: false, errorText: 'There is no matched result from DB' };
function luna(uri, payload, cb) {
  if (/getSystemSettings$/.test(uri)) {
    if ((payload.keys || []).indexOf('eulaInfoNetwork') !== -1) return cb(docsReply);
    return cb({ returnValue: true, settings: { eulaStatus: tv.eulaStatus } });
  }
  writes.push(payload);
  assert.ok(!payload.settings.eulaInfoNetwork, 'no agreement documents written');
  tv.eulaStatus = payload.settings.eulaStatus;
  cb({ returnValue: true });
}
privacy.init({ stateDir: dir, luna: luna });

privacy.setConsent('customAdAllowed', false, function (r) {
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.changed, true);
  assert.strictEqual(tv.eulaStatus.customAdAllowed, false);
  assert.strictEqual(tv.eulaStatus.voiceAllowed, true, 'other flags left alone');
  assert.strictEqual(tv.eulaStatus.generalTermsAllowed, true, 'terms left alone');
  console.log('  ✓ a flag is switched off without agreement documents');
  privacy.setConsent('customAdAllowed', false, function (r2) {
    assert.ok(r2.ok, JSON.stringify(r2));
    assert.strictEqual(r2.changed, false);
    assert.strictEqual(writes.length, 1, 'nothing written when already off');
    console.log('  ✓ a flag already off is not written again');
    privacy.setConsent('voiceAllowed', false, function (r3) {
      assert.ok(r3.ok, JSON.stringify(r3));
      assert.strictEqual(tv.eulaStatus.voiceAllowed, false);
      assert.strictEqual(tv.eulaStatus.customAdAllowed, false, 'earlier change kept');
      console.log('  ✓ a second flag is switched off and the first stays off');
      // A read that failed otherwise is not taken for a TV without the documents.
      docsReply = { returnValue: false, errorText: 'Message status unknown' };
      tv.eulaStatus.acrAllowed = true;
      privacy.setConsent('acrAllowed', false, function (r4) {
        assert.strictEqual(r4.ok, false);
        assert.ok(/agreement documents/.test(r4.error), r4.error);
        assert.strictEqual(writes.length, 2, 'nothing written after a failed read');
        console.log('  ✓ a failed read of the documents still refuses, without writing');
      var held = path.join(dir, 'privacy-held.json');
      if (fs.existsSync(held)) fs.unlinkSync(held);
      fs.rmdirSync(dir);
      });
    });
  });
});
