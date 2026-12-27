#!/usr/bin/env python3
"""Build the CEC monitor for a source deployment (default: dist/cecvolume)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import tvbuild

if __name__ == '__main__':
    print(tvbuild.build('cecvolume', sys.argv[1] if len(sys.argv) > 1 else None))
