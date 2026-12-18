#!/bin/sh
# Put the server this app carries in place, or bring it up to date, and make
# sure it is running. Run as root by the app's own launch page, through the
# Homebrew Channel's exec service, whenever the server does not answer with the
# version the app was built with, and by the server's updater once it has
# installed a newer package. Safe to run any number of times, and at once: a
# run waits for one already under way.
#
# Does what deploy.sh does on the TV, from files that arrived inside the app
# rather than over SSH. Installs made either way share /var/lib/tvweb, so one
# made with deploy.sh is upgraded in place, config and all.
#
# Prints one JSON line last, which the launch page reads.

HERE=$(cd "$(dirname "$0")" && pwd)
SRC="$HERE/server"
D=${TVWEB_DIR:-/var/lib/tvweb}
HOOKDIR=${TVWEB_HOOKDIR:-/var/lib/webosbrew/init.d}
# In /tmp, which is emptied at boot: a lock on /var outlived a power cut, and
# its pid could by then belong to some other process. A symlink, not the folder
# earlier versions made, so it has a name of its own: ln makes its link inside
# a folder that is in the way rather than failing.
LOCK=${TVWEB_LOCK:-/tmp/tvweb-hbc-install.owner}

version_of() { sed -n "s/^var TVWEB_VERSION = '\([^']*\)';.*/\1/p" "$1" 2>/dev/null; }
# Whether dotted version $1 is newer than $2. BusyBox sort has no -V.
newer() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    n = split(a, x, "."); m = split(b, y, "."); if (m > n) n = m
    for (i = 1; i <= n; i++) { if (x[i] + 0 > y[i] + 0) exit 0; if (x[i] + 0 < y[i] + 0) exit 1 }
    exit 1 }'
}
running() { [ -x "$D/tvwebctl" ] && "$D/tvwebctl" status 2>/dev/null | grep -q '^running'; }
web_off() {
  [ -f "$D/config.json" ] && tr -d ' \t\r\n' < "$D/config.json" | grep -q '"web":{[^}]*"enabled":false'
}
result() {   # action; also whether the dashboard is off, and the old tile's fate
  off=false; web_off && off=true
  printf '{"ok":true,"action":"%s","version":"%s","webOff":%s,"oldTile":%s}\n' \
    "$1" "$(version_of "$D/tvweb.js")" "$off" "${OLD_TILE:-null}"
}

# This app is the tile from now on: say so, which also stops the server's own
# installer offering or refreshing the one deploy.sh added, then retire that
# one if it is not open. Its answer is passed back for the launch page.
adopt() {
  # Records where the app lives, so the server can tell when it is uninstalled.
  dirname "$HERE" > "$D/.from-homebrew-channel"
  OLD_TILE=$(sh "$D/assets/dashboard-app/install-app.sh" retire 2>/dev/null | tail -1)
  case "$OLD_TILE" in "{"*) ;; *) OLD_TILE=null ;; esac
}
# A link into this app rather than a copy, as the Homebrew Channel asks: once
# the app is removed the link leads nowhere and nothing runs at boot. Replaces
# the copy an earlier build or deploy.sh left there.
link_hook() {
  # The same for the app itself, whose page has the Homebrew Channel run this
  # as root, and whose hook runs at boot.
  chmod -R go-w "$(dirname "$HERE")" 2>/dev/null
  chmod +x "$SRC/50-tvweb.sh" 2>/dev/null
  mkdir -p "$HOOKDIR" && ln -sf "$SRC/50-tvweb.sh" "$HOOKDIR/50-tvweb"
}
fail() { printf '{"ok":false,"error":"%s"}\n' "$1"; exit 0; }

# One run at a time. An update from inside the app has two: the updater runs
# this once the package is in place, and installing the package closes the app,
# whose page opens again, finds the old server still answering and runs it too.
# Sharing the stage, one emptied it while the other was still moving files out,
# so a few never arrived and the new server stopped at a missing module. The
# second run waits here, then finds the new version in place and only makes sure
# it is up.
#
# The lock is a symlink whose target is its run's pid, made in one step: it is
# never there without its owner, as the folder earlier versions made was until
# the pid was written into it. Two runs at once both got past that lock on CI.
# A lock whose run was killed is taken over.
take_lock() {
  ln -sn "$$" "$LOCK" 2>/dev/null || return 1
  [ "$(readlink "$LOCK" 2>/dev/null)" = "$$" ] && return 0
  # Something that is not a link is in the way, and ln put ours inside it.
  rm -f "$LOCK/$$"
  return 1
}
lock() {
  waited=0
  until take_lock; do
    # Only runs of this script make the lock, and always as a link.
    if [ -e "$LOCK" ] && [ ! -L "$LOCK" ]; then
      rm -rf "$LOCK"; continue
    fi
    pid=$(readlink "$LOCK" 2>/dev/null)
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      # Renamed away rather than deleted, and what was moved is checked: a run
      # that found the same dead lock may have taken it over in between, and
      # its live lock goes back.
      if mv -f "$LOCK" "$LOCK.$$" 2>/dev/null; then
        moved=$(readlink "$LOCK.$$" 2>/dev/null)
        [ "$moved" = "$pid" ] || ln -sn "$moved" "$LOCK" 2>/dev/null
        rm -f "$LOCK.$$"
      fi
      continue
    fi
    # 90 s, under the launch page's two minutes, so it hears why. Whole seconds:
    # older BusyBox (webOS 4) has no fractional sleep and returns at once.
    waited=$((waited + 1))
    [ "$waited" -ge 90 ] && fail "another install is still running"
    sleep 1
  done
  # Only while it is still this run's: one taken over is another's now.
  trap '[ "$(readlink "$LOCK" 2>/dev/null)" = "$$" ] && rm -f "$LOCK"' EXIT
  trap 'exit 1' INT TERM HUP
}

[ -f "$SRC/tvweb.js" ] || fail "the app has no server files in it"
mkdir -p "$D" || fail "could not create $D"
lock
want=$(version_of "$SRC/tvweb.js")
have=$(version_of "$D/tvweb.js")

# Already this version, or newer - never downgrade: only make sure it is up. At
# a cold boot the launch page can get here before the boot hook has started it.
if [ -n "$have" ] && { [ "$have" = "$want" ] || newer "$have" "$want"; }; then
  running || "$D/tvwebctl" start >/dev/null 2>&1
  link_hook
  adopt
  result started
  exit 0
fi

# Copied beside the install and renamed into place, never written over: BusyBox's
# shell reads a script as it runs it, so overwriting tvwebctl would corrupt the
# watchdog running out of it.
# Each run its own, so even runs at once could not empty each other's. Any
# other is left by a run that was killed, as the lock is held.
S="$D/.hbc-stage.$$"
rm -rf "$D/.hbc-stage" "$D"/.hbc-stage.*
cp -r "$SRC" "$S" || fail "could not copy the server files"
# An older app can leave settings in the payload. Keep them out of both
# upgrades and first-time setup. Only discard the staged copy.
rm -f "$S/config.json" || fail "could not exclude settings from the stage"
# tvweb.js, which carries the version, goes last: a move cut short leaves the
# old version, so the next run does it again rather than starting what is there.
( cd "$S" && find . -type f ) | while read -r f; do
  case "$f" in ./50-tvweb.sh|./tvweb.js) continue ;; esac
  mkdir -p "$D/$(dirname "$f")"
  mv -f "$S/$f" "$D/$f"
done
# Every file moved, not only tvweb.js: the version alone passed an install that
# was missing modules.
[ -z "$(cd "$S" && find . -type f ! -name 50-tvweb.sh ! -path ./tvweb.js)" ] || fail "some server files did not move into place"
mv -f "$S/tvweb.js" "$D/tvweb.js" || fail "could not move tvweb.js into place"
chmod +x "$D/tvwebctl" 2>/dev/null
# ares-package stores plain files as 0666. The server runs as root, so nothing
# else on the TV may be able to change its code.
chmod -R go-w "$D" 2>/dev/null

# A first install starts closed - answering only on the TV itself - and asks
# the owner through the setup screens whether to open it to the network. One
# that already has a config, from deploy.sh or before, keeps it as it is.
if [ -z "$have" ] && [ ! -f "$D/config.json" ]; then
  printf '{\n  "host": "127.0.0.1"\n}\n' > "$D/config.json"
  : > "$D/.setup-pending"
fi
chmod 600 "$D/config.json" 2>/dev/null

rm -rf "$S"

[ "$(version_of "$D/tvweb.js")" = "$want" ] || fail "the new files did not take"
link_hook
# Before the restart, so the server starting up finds nothing left to retire.
adopt
"$D/tvwebctl" restart >/dev/null 2>&1
if [ -n "$have" ]; then result upgraded; else result installed; fi
