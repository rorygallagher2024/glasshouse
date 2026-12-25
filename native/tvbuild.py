"""Cross-compile the static ARM helpers shipped in the Homebrew Channel IPK."""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCES = {'homerelay': ['relay.c', 'filter.c'], 'cecvolume': ['cecvolume.c']}
FLAGS = ['-target', 'arm-linux-musleabi', '-std=c99', '-Os', '-static', '-s',
         '-Wall', '-Wextra', '-Werror']


def zig():
    try:
        import ziglang
    except ImportError:
        sys.exit('TV helpers need Zig to build: pip install ziglang==0.14.1')
    return os.path.join(os.path.dirname(ziglang.__file__), 'zig')


def build(name, out=None):
    if out is None:
        out = os.path.join(os.path.dirname(HERE), 'dist', name)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    sources = [os.path.join(HERE, name, source) for source in SOURCES[name]]
    with tempfile.TemporaryDirectory() as cache:
        env = dict(os.environ, ZIG_GLOBAL_CACHE_DIR=os.path.join(cache, 'global'),
                   ZIG_LOCAL_CACHE_DIR=os.path.join(cache, 'local'))
        subprocess.run([zig(), 'cc'] + FLAGS + ['-o', out] + sources, check=True, env=env)
    os.chmod(out, 0o755)
    return out
