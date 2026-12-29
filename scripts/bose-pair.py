"""Check Bose renewal on a TV over SSH, optionally saving a pairing after a successful read."""
import argparse
import getpass
import io
import ipaddress
import json
import logging
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import time

LIB = Path(__file__).resolve().parents[1] / "server" / "lib"
REMOTE = r"""
set -eu
umask 077
dir=$(mktemp -d /tmp/bose-test.XXXXXX)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
tar -xf -
/usr/bin/node check.js
"""
INSTALL = r"""
cd /var/lib/tvweb
test -f lib/boseauth.js || { echo "Deploy the branch before saving the pairing."; exit 1; }
file=$(mktemp /var/lib/tvweb/.bose.XXXXXX)
trap 'rm -f "$file"; rm -rf "$dir"' EXIT
cat "$dir/bose.json" > "$file"
chmod 600 "$file"
mv "$file" bose.json
./tvwebctl restart
"""
# No access token is transferred. A volume reading proves the TV completed both exchanges.
CHECK = """
var driver = require('./bose');
var bar = driver.load('bose.json');
if (!bar) throw new Error('Invalid Bose configuration');
var deadline = Date.now() + 25000;
function check() {
  if (Date.now() > deadline) {
    console.error('No new Bose access token. Check TV time, Internet access and TLS.');
    process.exit(1);
  }
  if (!bar.accessToken()) return setTimeout(check, 100);
  console.log('Token renewed on the TV (Node ' + process.version + ').');
  // Give the speaker clock a moment to reach the new token's not-before time.
  setTimeout(function () {
    driver.volume(bar, function (err, state) {
      if (err) { console.error('Bose volume unavailable'); process.exit(1); }
      console.log(JSON.stringify(state));
    });
  }, 3000);
}
check();
"""


def bundle(config):
    stream = io.BytesIO()
    timestamp = int(time.time())
    with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        files = {name: (LIB / name).read_bytes() for name in ("bose.js", "boseauth.js", "util.js")}
        files["bose.json"] = json.dumps(config).encode()
        files["check.js"] = CHECK.encode()
        for name, data in files.items():
            entry = tarfile.TarInfo(name)
            entry.mtime = timestamp
            entry.mode = 0o600
            entry.size = len(data)
            archive.addfile(entry, io.BytesIO(data))
    return stream.getvalue()


def private_ip(value):
    ip = ipaddress.IPv4Address(value)
    if not any(ip in ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise argparse.ArgumentTypeError("Use a private IPv4 address")
    return str(ip)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tv", type=private_ip)
    parser.add_argument("speaker", type=private_ip)
    parser.add_argument("fingerprint", help="Verified SHA-256 fingerprint of the soundbar certificate")
    parser.add_argument("--install", action="store_true", help="Replace bose.json and restart Glasshouse")
    args = parser.parse_args()
    pin = args.fingerprint.replace(":", "").lower()
    if not re.fullmatch("[a-f0-9]{64}", pin):
        parser.error("Expected a SHA-256 fingerprint")
    if not sys.stdin.isatty():
        parser.error("Sign in from an interactive terminal")
    logging.disable(logging.CRITICAL)
    from pybose import BoseAuth

    ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
           "-o", "ConnectTimeout=6", "root@" + args.tv]
    subprocess.run(ssh + ["/usr/bin/node --version"], check=True)
    guid = input("Bose GUID: ").strip()
    if not re.fullmatch(r"[\w-]{1,128}", guid, re.ASCII):
        parser.error("Invalid GUID")
    auth = BoseAuth()
    auth.getControlToken(input("Bose email: ").strip(), getpass.getpass("Bose password: "))
    refresh = auth.get_azure_refresh_token()
    if not refresh:
        raise SystemExit("No Azure refresh token received.")
    config = dict(host=args.speaker, id=guid, sha256=pin,
                  azureRefreshToken=refresh, apiKey=auth.BOSE_API_KEY)
    result = subprocess.run(ssh + [REMOTE + (INSTALL if args.install else "")], input=bundle(config))
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        raise SystemExit("Pairing failed: " + type(exc).__name__) from None
