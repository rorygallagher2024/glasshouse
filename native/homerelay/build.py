#!/usr/bin/env python3
"""Builds homerelay for the TV: a static 32-bit ARM binary, with no library of
the TV's to match, so one build runs on every webOS version.

Needs the pinned Zig toolchain from PyPI, as Home Helper builds its relay:

    pip install ziglang==0.14.1
    native/homerelay/build.py [output]     (default: dist/homerelay)

--test compiles the filter test with the host's cc and runs it.
"""
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SOURCES = ['relay.c', 'filter.c']
FLAGS = ['-target', 'arm-linux-musleabi', '-std=c99', '-Os', '-static', '-s',
         '-Wall', '-Wextra', '-Werror']


def zig():
    try:
        import ziglang
    except ImportError:
        sys.exit('homerelay needs Zig to build: pip install ziglang==0.14.1')
    return os.path.join(os.path.dirname(ziglang.__file__), 'zig')


def build(out):
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    with tempfile.TemporaryDirectory() as cache:
        env = dict(os.environ, ZIG_GLOBAL_CACHE_DIR=os.path.join(cache, 'global'),
                   ZIG_LOCAL_CACHE_DIR=os.path.join(cache, 'local'))
        subprocess.run([zig(), 'cc'] + FLAGS + ['-o', out] + [os.path.join(HERE, s) for s in SOURCES],
                       check=True, env=env)
    os.chmod(out, 0o755)
    return out


def test():
    cc = os.environ.get('CC') or shutil.which('cc')
    if not cc:
        sys.exit('no cc for the filter test')
    with tempfile.TemporaryDirectory() as tmp:
        exe = os.path.join(tmp, 'test_filter')
        subprocess.run([cc, '-std=c99', '-Wall', '-Wextra', '-Werror', '-o', exe,
                        os.path.join(HERE, 'test_filter.c'), os.path.join(HERE, 'filter.c')], check=True)
        subprocess.run([exe], check=True)


if __name__ == '__main__':
    if sys.argv[1:] == ['--test']:
        test()
    else:
        out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist', 'homerelay')
        print(build(out))
