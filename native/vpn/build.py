#!/usr/bin/env python3
"""Builds the VPN controller for the TV: bin/vpn, 32-bit ARM, and bin/vpn64,
which it goes on as on a 64-bit kernel. Both are static.

Needs Go 1.21 or later, which fetches the version named below by itself:

    native/vpn/build.py [folder]     (default: dist)
    native/vpn/build.py --test       the tests that need no TV or Linux
"""
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
GO = 'go1.25.4'
ENGINE = 'github.com/amnezia-vpn/amneziawg-go/v3'
# The engine's one change: it keeps packets without a limit, for which a TV has
# too little memory. Each version of it has to have the line as it is here.
LIMIT = ('device/queueconstants_default.go',
         'PreallocatedBuffersPerPool = 0 ', 'PreallocatedBuffersPerPool = 1024 ')


def run(args, cwd, **env):
    env = dict(os.environ, GOTOOLCHAIN=GO, CGO_ENABLED='0', GOFLAGS='-modcacherw', GOWORK='off', **env)
    try:
        return subprocess.run(['go'] + args, cwd=cwd, env=env, check=True, stdout=subprocess.PIPE,
                              universal_newlines=True).stdout
    except OSError:
        sys.exit('The VPN needs Go to build: https://go.dev/dl/')


def changed_engine(work):
    run(['mod', 'download'], work)
    source = run(['list', '-m', '-f', '{{.Dir}}', ENGINE], work).strip()
    engine = os.path.join(work, 'engine')
    shutil.copytree(source, engine)
    name, before, after = LIMIT
    path = os.path.join(engine, name)
    with open(path) as f:
        text = f.read()
    if text.count(before) != 1:
        sys.exit('%s has changed: look at LIMIT in native/vpn/build.py' % name)
    os.chmod(path, 0o644)
    with open(path, 'w') as f:
        f.write(text.replace(before, after))
    run(['mod', 'edit', '-replace', ENGINE + '=./engine'], work)


def go(*commands):
    """Runs each command, (arguments, environment), in a copy with the changed engine."""
    with tempfile.TemporaryDirectory() as tmp:
        work = os.path.join(tmp, 'vpn')
        shutil.copytree(HERE, work, ignore=shutil.ignore_patterns('__pycache__'))
        changed_engine(work)
        for args, env in commands:
            sys.stdout.write(run(args, work, **env))


def build(folder):
    folder = os.path.abspath(folder)
    os.makedirs(folder, exist_ok=True)
    out = [os.path.join(folder, name) for name in ('vpn', 'vpn64')]
    flags = ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w -buildid=', '-o']
    go((flags + [out[0], '.'], {'GOOS': 'linux', 'GOARCH': 'arm', 'GOARM': '7'}),
       (flags + [out[1], '.'], {'GOOS': 'linux', 'GOARCH': 'arm64'}))
    return out


def build_for_linux_test(folder, arch):
    """For test.sh: the controller and its test, for Docker's processor."""
    env = {'GOOS': 'linux', 'GOARCH': arch}
    go((['build', '-o', os.path.join(folder, 'vpn'), '.'], env),
       (['test', '-tags', 'integration', '-c', '-o', os.path.join(folder, 'test'), '.'], env))


if __name__ == '__main__':
    if sys.argv[1:] == ['--test']:
        go((['vet', '.', './profile'], {'GOOS': 'linux'}), (['test', './profile'], {}))
    elif sys.argv[1:2] == ['--for-linux-test']:
        build_for_linux_test(*sys.argv[2:])
    else:
        print('\n'.join(build(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', '..', 'dist'))))
