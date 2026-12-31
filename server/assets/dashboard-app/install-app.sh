#!/bin/sh
# Package the tvweb dashboard as a webOS app and install it, so it appears on the
# home screen and launches from its own tile. Runs on the TV, from the tools
# already there, and is safe to re-run: it reinstalls in place.
#
# The dashboard UI, its data, fonts and icons are all served by the tvweb server
# on this TV; this app is a thin wrapper that opens that page, so the TV screen
# reaches the same controls as a browser on the network.
#
# Only the developer install service takes an unsigned app; the retail one
# rejects it. That service answers on webOS 9. Where it is absent or the install
# does not complete - as on older webOS - this exits without failing, and the
# served dashboard page stays reachable from a browser.

ACTION=${1:-install}
SRC=${2:-/var/lib/tvweb/assets/dashboard-app}
# Reuse shared files (such as splash.png) from dashboard-app when packaging home-app.
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
src_file() {
  if [ -f "$SRC/$1" ]; then
    printf '%s\n' "$SRC/$1"
  else
    # The dashboard app's own splash and icons, for an app that has none of
    # its own (the question app).
    case "$1" in
      assets/splash.png|assets/icon80.png|assets/icon130.png)
        [ -f "$SCRIPT_DIR/$1" ] && printf '%s\n' "$SCRIPT_DIR/$1" ;;
    esac
  fi
}
# The same script installs Glasshouse Home's app (assets/home-app), named by
# the app's own appinfo.json. Only the dashboard's app gives way to the
# Homebrew Channel's tile: Glasshouse Home has no other.
ID=$(sed -n 's/^ *"id": *"\([^"]*\)".*/\1/p' "$SRC/appinfo.json" 2>/dev/null | head -n 1)
[ -n "$ID" ] || ID=com.tvweb.dashboard
VER=1.0.0
WHAT="dashboard"
[ "$ID" = com.tvweb.dashboard ] || WHAT="$ID"
# Where the developer install service puts an app, and so how to tell whether
# this one is on the home screen without asking the bus.
APPDIR=/media/developer/apps/usr/palm/applications/$ID
PKGDIR=/media/developer/apps/usr/palm/packages/$ID

installed() { [ -d "$APPDIR" ]; }

# The app's page opens the dashboard at the port on its `var PORT = n; // tvweb:port`
# line, which the server keeps in step with config.json at every start. The copy
# installed here carries the same port, or a refresh would see the server's edit
# as a stale page and reinstall it, and a fresh install would open the wrong port.
#
# The server passes its port as TVWEB_PORT. Only a run from outside it, such as
# deploy.sh, starts Node to read config.json, and only where a page is compared
# or packaged: that start took 0.45 s of the 0.47 s a status took on a B8 (webOS
# 4), ahead of the first camera card or question, and once for every app
# refreshed as the server starts.
PORT=
read_port() {
  PORT=${TVWEB_PORT:-}
  [ -n "$PORT" ] || PORT=$(/usr/bin/node -e 'try{console.log(parseInt(require("/var/lib/tvweb/config.json").port,10)||8080)}catch(e){console.log(8080)}' 2>/dev/null)
  case "$PORT" in ''|*[!0-9]*) PORT=8080 ;; esac
}
# The size the TV draws apps at, where it is not the 1920x1080 their appinfo.json
# asks for: kept by the server (lib/appsize.js) on a TV that is not 4K.
SIZE=$(cat /var/lib/tvweb/app-size 2>/dev/null)
sized() {
  if [ "$SIZE" = 1280x720 ]; then sed 's/"resolution": *"1920x1080"/"resolution": "1280x720"/' "$1"
  else cat "$1"; fi
}

ported() { sed "s/\(var PORT = \)[0-9]*\(; *\/\/ tvweb:port\)/\1$PORT\2/" "$1"; }

# Set when the server was put in place by the app the Homebrew Channel installs.
# That app is then the tile, so this one is retired rather than offered.
HBC_MARK=/var/lib/tvweb/.from-homebrew-channel
from_hbc() { [ "$ID" = com.tvweb.dashboard ] && [ -f "$HBC_MARK" ]; }

# Take this tile away now the Homebrew Channel app replaces it - but never
# while it is running. Closing an open app from outside made a webOS 4 TV
# relaunch its last input in the background, after which that input would not
# open until a reboot. A running tile is left for a later start, and the
# server tries again at every boot, when nothing is open. Only the install
# service removes it: deleting the files behind the app manager's back leaves
# it confused until a reboot.
if [ "$ACTION" = retire ]; then
  installed || { echo '{"ok":true,"retired":false,"reason":"absent"}'; exit 0; }
  RUN=$(luna-send -n 1 -w 5000 luna://com.webos.applicationManager/running '{}' 2>/dev/null)
  # No answer means no way to know it is closed, so leave it alone.
  echo "$RUN" | grep -q '"returnValue":true' || { echo '{"ok":true,"retired":false,"reason":"unknown"}'; exit 0; }
  if echo "$RUN" | grep -q "\"id\":\"$ID\""; then
    echo '{"ok":true,"retired":false,"reason":"running"}'; exit 0
  fi
  RLOG=$(mktemp /tmp/tvweb-rt.XXXXXX) || exit 0
  luna-send -i -w 60000 luna://com.webos.appInstallService/dev/remove \
    "{\"id\":\"$ID\",\"subscribe\":true}" > "$RLOG" 2>&1 &
  rpid=$!
  n=0
  while [ "$n" -lt 30 ]; do
    installed || break
    grep -q 'errorText\|failed' "$RLOG" 2>/dev/null && break
    sleep 1; n=$((n + 1))
  done
  kill "$rpid" 2>/dev/null
  rm -f "$RLOG"
  if installed; then echo '{"ok":false,"retired":false,"reason":"service"}'
  else echo '{"ok":true,"retired":true}'; fi
  exit 0
fi

# Reported as one JSON line so the server can read it back. "supported" is
# whether this TV will take an unsigned app at all.
if [ "$ACTION" = status ]; then
  sup=false; [ -f "$SRC/appinfo.json" ] && command -v luna-send >/dev/null 2>&1 && sup=true
  from_hbc && sup=false        # the Homebrew Channel app is the tile
  ins=false; installed && ins=true
  printf '{"ok":true,"supported":%s,"installed":%s}\n' "$sup" "$ins"
  exit 0
fi

remove_app() {
  RLOG=$(mktemp /tmp/tvweb-rm.XXXXXX) || return 0
  luna-send -i -w 60000 luna://com.webos.appInstallService/dev/remove \
    "{\"id\":\"$ID\",\"subscribe\":true}" > "$RLOG" 2>&1 &
  rpid=$!
  n=0
  while [ "$n" -lt 20 ]; do
    installed || break
    grep -q 'errorText\|failed' "$RLOG" 2>/dev/null && break
    sleep 1; n=$((n + 1))
  done
  kill "$rpid" 2>/dev/null
  # The service is not always able to finish the job; clearing the directories
  # leaves no tile either way, and sam drops the registration at the next boot.
  rm -rf "$APPDIR" "$PKGDIR" 2>/dev/null
  rm -f "$RLOG"
}

if [ "$ACTION" = remove ]; then
  command -v luna-send >/dev/null 2>&1 || { echo '{"ok":false,"error":"not supported on this TV"}'; exit 0; }
  installed || { echo '{"ok":true,"installed":false}'; exit 0; }
  remove_app
  if installed; then echo '{"ok":false,"error":"the TV would not remove it"}'
  else echo '{"ok":true,"installed":false}'; fi
  exit 0
fi

# An installed app is a copy packaged when it was added, so later changes to its
# files never reach the home screen by themselves. Reinstall it in place when
# they differ. Only an app that is installed is touched, so a removed one stays
# removed.
if [ "$ACTION" = refresh ]; then
  installed || { echo '{"ok":true,"installed":false,"refreshed":false}'; exit 0; }
  # One an earlier release installed unreadable, put right where it is: it opens
  # as a blank page, though its contents match (#2456).
  find "$APPDIR" ! -perm -004 -exec chmod a+rX {} \; 2>/dev/null
  from_hbc && { echo '{"ok":true,"installed":true,"refreshed":false}'; exit 0; }
  read_port
  stale=""
  for f in appinfo.json index.html main.qml switcher.js switcher.css assets/icon80.png assets/icon130.png assets/splash.png; do
    src=$(src_file "$f")
    [ -n "$src" ] || continue
    if [ "$f" = index.html ]; then
      want=$(ported "$src" | md5sum)
    elif [ "$f" = appinfo.json ]; then
      want=$(sized "$src" | md5sum)
    else
      want=$(md5sum < "$src")
    fi
    if [ "$want" != "$(md5sum < "$APPDIR/$f" 2>/dev/null)" ]; then
      stale=1; break
    fi
  done
  [ -n "$stale" ] || { echo '{"ok":true,"installed":true,"refreshed":false}'; exit 0; }
  ACTION=install
fi

if from_hbc; then
  echo "$WHAT app not added: the Homebrew Channel app is on the home screen instead"
  exit 0
fi

# The app is a window onto the server's own dashboard, so with the dashboard
# switched off it would open to a blank page. Leave it off the home screen.
CONF=/var/lib/tvweb/config.json
if [ -f "$CONF" ] && tr -d ' \t\r\n' < "$CONF" | grep -q '"web":{[^}]*"enabled":false'; then
  echo "$WHAT app not added: the dashboard is switched off in config.json"
  exit 0
fi

[ -f "$SRC/appinfo.json" ] || { echo "$WHAT app files not found in $SRC"; exit 0; }
command -v luna-send >/dev/null 2>&1 || { echo "no luna-send; skipping the home-screen app"; exit 0; }

# An app changed from visible: false to visible keeps no launch point if
# upgraded in place (checked on a C2, webOS 9.2): remove it first so sam creates one.
if installed && grep -q '"visible"[[:space:]]*:[[:space:]]*false' "$APPDIR/appinfo.json" 2>/dev/null &&
   ! grep -q '"visible"[[:space:]]*:[[:space:]]*false' "$SRC/appinfo.json" 2>/dev/null; then
  remove_app
fi

[ -n "$PORT" ] || read_port
WORK=$(mktemp -d /tmp/tvweb-app.XXXXXX) || exit 0
trap 'rm -rf "$WORK"' EXIT

# The installer wants the app under usr/palm/applications and a matching package
# manifest under usr/palm/packages; without the package manifest it fails.
APP="$WORK/data/usr/palm/applications/$ID"
PKG="$WORK/data/usr/palm/packages/$ID"
mkdir -p "$APP/assets" "$PKG"
sized "$SRC/appinfo.json" > "$APP/appinfo.json" || exit 0
if [ -f "$SRC/main.qml" ]; then
  cp "$SRC/main.qml" "$APP/main.qml" || exit 0
else
  ported "$SRC/index.html" > "$APP/index.html" || exit 0
fi
for icon in assets/icon80.png assets/icon130.png switcher.js switcher.css; do
  src=$(src_file "$icon")
  if [ -n "$src" ]; then cp "$src" "$APP/$icon" 2>/dev/null; fi
done
splash=$(src_file assets/splash.png)
if [ -n "$splash" ]; then cp "$splash" "$APP/assets/splash.png" || exit 0; fi
cp "$SRC/packageinfo.json" "$PKG/" || exit 0

printf '2.0\n' > "$WORK/debian-binary"
cat > "$WORK/control" <<CTRL
Package: $ID
Version: $VER
Architecture: all
Maintainer: tvweb
Description: tvweb $WHAT
CTRL

# tar then gzip separately: the BusyBox tar on webOS 9 is built without gzip, so
# `tar -z` is unavailable there.
( cd "$WORK" && tar -cf control.tar ./control && gzip -nf control.tar )
( cd "$WORK/data" && tar -cf ../data.tar ./usr && gzip -nf ../data.tar )

# Assemble the ar archive by hand: BusyBox `ar` extracts but cannot create, and
# the ipk format is just an ar of three members with 60-byte headers.
IPK="$WORK/${ID}_${VER}_all.ipk"
printf '!<arch>\n' > "$IPK"
ar_add() {
  f="$WORK/$1"; sz=$(wc -c < "$f")
  printf '%-16s%-12d%-6d%-6d%-8s%-10d`\n' "$1" 0 0 0 100644 "$sz" >> "$IPK"
  cat "$f" >> "$IPK"
  [ $((sz % 2)) -eq 1 ] && printf '\n' >> "$IPK"   # members are padded to even
  return 0
}
ar_add debian-binary
ar_add control.tar.gz
ar_add data.tar.gz

LOG="$WORK/install.log"
luna-send -i -w 60000 luna://com.webos.appInstallService/dev/install \
  "{\"id\":\"$ID\",\"ipkUrl\":\"$IPK\",\"subscribe\":true}" > "$LOG" 2>&1 &
lpid=$!
n=0
while [ "$n" -lt 25 ]; do
  grep -q '"state":"installed"' "$LOG" 2>/dev/null && break
  grep -q 'errorText\|install failed' "$LOG" 2>/dev/null && break
  sleep 1; n=$((n + 1))
done
kill "$lpid" 2>/dev/null

if grep -q '"state":"installed"' "$LOG" 2>/dev/null; then
  # The page is read by the TV's web user, not root. Under a umask such as 077 the
  # package shuts it out, and webOS 9 keeps the modes of a folder already there.
  chmod -R a+rX "$APPDIR" 2>/dev/null
  echo "$WHAT added to the home screen"
else
  echo "$WHAT app not installed (the dashboard is still served to browsers)"
fi
