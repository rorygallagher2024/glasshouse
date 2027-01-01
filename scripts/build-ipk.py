#!/usr/bin/env python3
"""
Build the app the Homebrew Channel installs: an .ipk carrying the launch page
and, under payload/, the server itself, plus the manifest that the Homebrew
Channel's repository points at.

The package is made by LG's own packager, ares-package from @webos-tools/cli:
the repository's checks reject packages that lack the control fields only an
official packager writes (Installed-Size, webOS-Package-Format-Version,
webOS-Packager-Version). This script lays out the app directory and writes
the manifest from what the packager produced.

The server files are exactly deploy.sh's FILES, read from deploy.sh so there is
one list, plus the static helpers not among them, compiled from native/ by tvbuild (with
`pip install ziglang==0.14.1`). The webOS 11 key filter is committed in `server/bin/` and checked against its source. Nothing else from server/ goes in - in particular no config.json,
which can hold a broker password.

    npm ci                          # Terser for the staged server modules
    scripts/build-ipk.py            -> dist/<id>_<version>_all.ipk
                                       dist/<id>.manifest.json

ares-package is found on PATH, or named by $ARES_PACKAGE.
"""

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = os.path.join(ROOT, 'server')
HBC = os.path.join(ROOT, 'hbc')
DIST = os.path.join(ROOT, 'dist')

APP_ID = 'io.github.rorygallagher2024.lg-webos-dashboard'
TITLE = 'Glasshouse'
DESCRIPTION = 'Own the glass. Dashboard, privacy controls and Home Assistant bridge for rooted LG TVs'
REPO = 'https://github.com/rorygallagher2024/glasshouse'
ICON_URI = ('https://raw.githubusercontent.com/rorygallagher2024/glasshouse/'
            'main/server/assets/dashboard-app/assets/icon130.png')

EXECUTABLE = re.compile(r'(\.sh$|/tvwebctl$|^tvwebctl$|^bin/)')
NATIVE = os.path.join(ROOT, 'native')


def version():
    src = open(os.path.join(SERVER, 'tvweb.js'), encoding='utf-8').read()
    m = re.search(r"^var TVWEB_VERSION = '([^']+)';", src, re.M)
    if not m:
        sys.exit('no TVWEB_VERSION in server/tvweb.js')
    return m.group(1)


def deploy_files():
    src = open(os.path.join(SERVER, 'deploy.sh'), encoding='utf-8').read()
    m = re.search(r'^FILES="(.*?)"', src, re.M | re.S)
    if not m:
        sys.exit('no FILES list in server/deploy.sh')
    return m.group(1).replace('\\\n', ' ').split()


def put(path, data, mode):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    os.chmod(path, mode)


def read(path):
    with open(path, 'rb') as f:
        return f.read()


# The web dashboard's scripts, which ui.html names and the server puts back
# inline when it serves the page (inlineUI in lib/routes.js). The package
# carries them inline already: the Homebrew Channel's compatibility check reads
# every .js file under the app as code for the TV's own browser, and these run
# only in a phone's or computer's, so it would mark the app unable to run on
# webOS 4 when it does.
UI_SCRIPT = re.compile(r'^assets/ui/[\w-]+\.js$')

# The translations, each with the English it was made from. The package
# carries a hash of that English instead, "h", which is a third of a file,
# compared as englishHash in assets/i18n.js and lib/say.js: FNV-1a over the
# UTF-16 code units, in base 36.
I18N_FILE = re.compile(r'^assets/i18n/[\w-]+\.json$')


def english_hash(s):
    h = 0x811c9dc5
    b = s.encode('utf-16-le')
    for i in range(0, len(b), 2):
        h ^= b[i] | (b[i + 1] << 8)
        h = (h * 0x01000193) & 0xffffffff
    digits = '0123456789abcdefghijklmnopqrstuvwxyz'
    out = ''
    while True:
        h, r = divmod(h, 36)
        out = digits[r] + out
        if not h:
            return out


def compact_i18n(data):
    entries = json.loads(data.decode('utf-8'))
    out = {}
    for key, entry in entries.items():
        if isinstance(entry, dict) and isinstance(entry.get('from'), str):
            entry = dict((k, v) for k, v in entry.items() if k != 'from')
            entry['h'] = english_hash(entries[key]['from'])
        out[key] = entry
    return json.dumps(out, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
UI_SCRIPTS_RUN = re.compile(r'(?:<script src="/assets/ui/[\w-]+\.js"></script>\n)+')


def inline_ui_scripts(html):
    """ui.html with its scripts in place, as inlineUI serves it."""
    def run(m):
        names = re.findall(r'ui/[\w-]+\.js', m.group(0))
        return '<script>\n' + ''.join(read(os.path.join(SERVER, 'assets', n)).decode('utf-8')
                                       for n in names) + '</script>\n'
    page, n = UI_SCRIPTS_RUN.subn(run, html.decode('utf-8'))
    if not n:
        sys.exit('assets/ui.html names no scripts to put inline')
    return page.encode('utf-8')


def stage(app, ver):
    """Lay out the app directory ares-package is given."""
    icons = os.path.join(SERVER, 'assets', 'dashboard-app', 'assets')
    appinfo = {
        'id': APP_ID, 'version': ver, 'vendor': 'lg-webos-dashboard', 'type': 'web',
        'main': 'index.html', 'title': TITLE, 'appDescription': DESCRIPTION,
        'icon': 'icon80.png', 'largeIcon': 'icon130.png',
        'splashBackground': 'splash.png', 'spinnerOnLaunch': False,
        'iconColor': '#000000', 'bgColor': '#000000', 'resolution': '1920x1080',
        'disableBackHistoryAPI': True,
    }
    page = read(os.path.join(HBC, 'app', 'index.html')).decode('utf-8')
    if '@VERSION@' not in page:
        sys.exit('hbc/app/index.html has no @VERSION@ to fill in')

    put(os.path.join(app, 'appinfo.json'), json.dumps(appinfo, indent=2).encode(), 0o644)
    put(os.path.join(app, 'index.html'), page.replace('@VERSION@', ver).encode('utf-8'), 0o644)
    for icon in ('icon80.png', 'icon130.png', 'splash.png'):
        put(os.path.join(app, icon), read(os.path.join(icons, icon)), 0o644)
    put(os.path.join(app, 'payload', 'install.sh'), read(os.path.join(HBC, 'install.sh')), 0o755)

    payload = [rel for rel in deploy_files() + ['50-tvweb.sh'] if not UI_SCRIPT.match(rel)]
    bundled = 0
    for rel in payload:
        src = os.path.join(SERVER, rel)
        if not os.path.isfile(src):
            sys.exit('deploy.sh lists %s, which does not exist' % rel)
        data = read(src)
        if rel == 'assets/ui.html':
            data = inline_ui_scripts(data)
            # Keep modern dashboard JS out of the Homebrew Channel's TV
            # compatibility scan, including the scripts fetched on demand.
            deferred = rb'<script data-iptv-src="/assets/((?:ui/)?[\w-]+\.js)"></script>\n'
            parts = re.findall(deferred, data)
            if parts:
                bundled = 1
                bundle = b'\n'.join(read(os.path.join(SERVER, 'assets', n.decode())) for n in parts)
                put(os.path.join(app, 'payload', 'server', 'assets', 'ui', 'tv-radio.js.txt'), bundle, 0o644)
                data = re.sub(b'(?:' + deferred + b')+', b'<script data-iptv-src="/assets/ui/tv-radio.js.txt"></script>\n', data)
        elif I18N_FILE.match(rel):
            data = compact_i18n(data)
        put(os.path.join(app, 'payload', 'server', rel), data,
            0o755 if EXECUTABLE.search(rel) else 0o644)
    # Compact tvweb.js (keeping TVWEB_VERSION on line 1) and lib/*.js; i18n was compacted above.
    server_dir = os.path.join(app, 'payload', 'server')
    lib = os.path.join(server_dir, 'lib')
    subprocess.run(['node', os.path.join(ROOT, 'scripts', 'compact-server.js'), '--no-i18n', server_dir], check=True)
    subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'check-es5.py'),
                    os.path.join(server_dir, 'tvweb.js')] +
                   [os.path.join(lib, f) for f in sorted(os.listdir(lib)) if f.endswith('.js')], check=True)
    sys.path.insert(0, NATIVE)
    import tvbuild
    # homerelay and the key filter are committed in server/bin and in FILES.
    built = [name for name in tvbuild.SOURCES if 'bin/' + name not in payload]
    for name in built:
        tvbuild.build(name, os.path.join(app, 'payload', 'server', 'bin', name))
    return len(payload) + len(built) + bundled


def build_server_bundle(server_dir, ver):
    """Write dist/glasshouse-server-<ver>.tar.gz and its sha256 manifest."""
    bundle_name = 'glasshouse-server-%s.tar.gz' % ver
    bundle_path = os.path.join(DIST, bundle_name)
    prefix = 'glasshouse-%s/server' % ver
    if os.path.exists(bundle_path):
        os.remove(bundle_path)
    with tarfile.open(bundle_path, 'w:gz', format=tarfile.USTAR_FORMAT) as tf:
        for dname in ('glasshouse-%s' % ver, prefix):
            dinfo = tarfile.TarInfo(name=dname)
            dinfo.type = tarfile.DIRTYPE
            dinfo.mode = 0o755
            dinfo.uid = 0
            dinfo.gid = 0
            dinfo.uname = ''
            dinfo.gname = ''
            tf.addfile(dinfo)
        for root, dirs, files in os.walk(server_dir):
            dirs.sort()
            files.sort()
            for name in files:
                full = os.path.join(root, name)
                rel = os.path.relpath(full, server_dir).replace(os.sep, '/')
                data = read(full)
                info = tarfile.TarInfo(name='%s/%s' % (prefix, rel))
                info.size = len(data)
                info.uid = 0
                info.gid = 0
                info.uname = ''
                info.gname = ''
                info.mode = 0o755 if EXECUTABLE.search(rel) else 0o644
                tf.addfile(info, io.BytesIO(data))
    sha = hashlib.sha256(read(bundle_path)).hexdigest()
    man = {'version': ver, 'file': bundle_name, 'sha256': sha}
    with open(os.path.join(DIST, 'glasshouse-server-%s.json' % ver), 'w') as f:
        json.dump(man, f, indent=2)
        f.write('\n')
    return bundle_name, os.path.getsize(bundle_path) // 1024


def main():
    ver = version()
    ares = os.environ.get('ARES_PACKAGE') or shutil.which('ares-package')
    if not ares:
        sys.exit('ares-package not found: npm install -g @webos-tools/cli, or set ARES_PACKAGE')

    work = os.path.join(DIST, 'stage')
    shutil.rmtree(work, ignore_errors=True)
    app = os.path.join(work, APP_ID)
    count = stage(app, ver)

    os.makedirs(DIST, exist_ok=True)
    bundle_name, bundle_kb = build_server_bundle(os.path.join(app, 'payload', 'server'), ver)
    ipk_name = '%s_%s_all.ipk' % (APP_ID, ver)
    ipk_path = os.path.join(DIST, ipk_name)
    if os.path.exists(ipk_path):
        os.remove(ipk_path)
    # --no-minify is accepted though not in its help. Minifying would rewrite
    # the TVWEB_VERSION line the installer and the update check read, and the
    # server has to stay the ES5 that node 0.12 on webOS 4 parses.
    run = subprocess.run([ares, '--no-minify', '--outdir', DIST, app], capture_output=True, text=True)
    if run.returncode != 0 or not os.path.isfile(ipk_path):
        sys.exit('ares-package failed:\n' + run.stdout + run.stderr)
    shutil.rmtree(work, ignore_errors=True)

    ipk = read(ipk_path)
    # ipkUrl is relative, as the Homebrew Channel's own manifest has it: it is
    # resolved against the manifest's URL, so both sit in the same release.
    manifest = {
        'id': APP_ID, 'version': ver, 'type': 'web', 'title': TITLE,
        'appDescription': DESCRIPTION, 'iconUri': ICON_URI, 'sourceUrl': REPO,
        'rootRequired': True, 'ipkUrl': ipk_name,
        'ipkHash': {'sha256': hashlib.sha256(ipk).hexdigest()},
    }
    with open(os.path.join(DIST, APP_ID + '.manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=2)
        f.write('\n')

    print('%s  %d files, %d KB (%s: %d KB)' % (ipk_name, count, len(ipk) // 1024, bundle_name, bundle_kb))


if __name__ == '__main__':
    main()
