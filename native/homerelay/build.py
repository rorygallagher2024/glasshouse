#!/usr/bin/env python3
"""Builds homerelay for the TV: a static 32-bit ARM binary, with no library of
the TV's to match, so one build runs on every webOS version.

Needs the pinned Zig toolchain from PyPI, as Home Helper builds its relay:

    pip install ziglang==0.14.1
    native/homerelay/build.py [output]     (default: server/bin/homerelay)

The result is committed, for installs and updates made from the source. The
same source gives the same file on any computer, and --check, which CI runs,
fails if a committed helper (this or native/standin) is not what its source
builds.

--test compiles the filter test with the host's cc and runs it.
"""
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import tvbuild

COMMITTED = tvbuild.committed('homerelay')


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
    elif sys.argv[1:] == ['--check']:
        tvbuild.check()
    else:
        print(tvbuild.build('homerelay', sys.argv[1] if len(sys.argv) > 1 else COMMITTED))
