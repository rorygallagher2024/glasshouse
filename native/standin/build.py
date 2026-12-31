#!/usr/bin/env python3
"""Builds the stand-in that answers for a service Glasshouse holds down.

    pip install ziglang==0.14.1
    native/standin/build.py [output]     (default: server/bin/standin)

The result is committed; native/homerelay/build.py --check, which CI runs,
checks it too.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import tvbuild

if __name__ == '__main__':
    print(tvbuild.build('standin', sys.argv[1] if len(sys.argv) > 1 else tvbuild.committed('standin')))
