"""Cross-compile the ARM helpers Glasshouse ships for the TV."""
import filecmp
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCES = {'homerelay': ['relay.c', 'filter.c'], 'cecvolume': ['cecvolume.c'], 'standin': ['standin.c']}
FLAGS = ['-target', 'arm-linux-musleabi', '-std=c99', '-Os', '-static', '-s',
         '-Wall', '-Wextra', '-Werror']
# standin opens the TV's own Luna library, so it runs with the TV's C library:
# the oldest these TVs have had, which every later one still runs.
OWN_FLAGS = {'standin': ['-target', 'arm-linux-gnueabi.2.12', '-mcpu=generic+v7a', '-std=gnu99', '-Os', '-s',
                         '-Wall', '-Wextra', '-Werror']}
# Committed in server/bin, for installs and updates made from the source.
COMMITTED = ('homerelay', 'standin')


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
        subprocess.run([zig(), 'cc'] + OWN_FLAGS.get(name, FLAGS) + ['-o', out] + sources + (['-ldl'] if name in OWN_FLAGS else []), check=True, env=env)
    os.chmod(out, 0o755)
    return out


def committed(name):
    return os.path.join(os.path.dirname(HERE), 'server', 'bin', name)


def check():
    """Fails unless each committed helper is what its source builds."""
    with tempfile.TemporaryDirectory() as tmp:
        for name in COMMITTED:
            if not filecmp.cmp(build(name, os.path.join(tmp, name)), committed(name), shallow=False):
                sys.exit('server/bin/%s is not what its source builds: run native/%s/build.py and commit it' % (name, name))
            print('server/bin/%s is what its source builds' % name)
