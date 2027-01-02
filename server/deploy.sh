#!/usr/bin/env bash
#
# Install tvweb on the TV, or update it, and start it.
#
# The files go over as one bundle and are unpacked on the TV by the same few
# lines whichever way they get there:
#
#   SSH     when key-based login works - the recommended setup, see "Moving
#           from telnet to SSH" in docs/SECURITY.md.
#   telnet  otherwise, through the Homebrew Channel's root shell. Telnet has no
#           file transfer, so the bundle is sent down the connection as text
#           and decoded on the TV.
#
# Neither needs anything on this computer beyond bash and its standard tools,
# which Git Bash on Windows has, and neither needs the TV to reach the internet.
#
# Usage: ./deploy.sh <tv-ip> [--no-persist] [--telnet] [--app|--no-app] [--compact]
#   --no-persist  skip the boot hook, so the server does not come back after
#                 the TV restarts
#   --telnet      use telnet even when SSH works
#   --app         add the dashboard app to the TV's home screen
#   --no-app      leave the home screen alone
#   --compact     compact tvweb.js, lib/*.js and i18n JSONs with Terser (needs npm ci)
# By default a first install adds the app and an update leaves the home screen
# as it is, so re-deploying never puts back an app removed from the Server tab.

set -e

TV=""
PERSIST=1
# The telnet fallback opens its socket through nc, or bash's /dev/tcp where nc
# can't reach the TV, so another shell cannot run this script. Checked before
# the first bash-only line, which a POSIX shell would otherwise report as a
# syntax error.
if [ -z "$BASH_VERSION" ]; then
  echo "deploy.sh needs bash: run it as 'bash deploy.sh <tv-ip>'" >&2
  exit 2
fi

FORCE_TELNET=""
APP_MODE=auto     # auto: add on a first install, leave an update alone
for a in "$@"; do
  case "$a" in
    --persist)    PERSIST=1 ;;          # the default; still accepted
    --no-persist) PERSIST="" ;;
    --telnet)     FORCE_TELNET=1 ;;
    --app)        APP_MODE=yes ;;
    --no-app)     APP_MODE=no ;;
    --compact)    GLASSHOUSE_COMPACT=1 ;;
    -*)           echo "unknown option: $a" >&2; exit 2 ;;
    *)            TV="$a" ;;
  esac
done
if [ -z "$TV" ]; then
  echo "usage: $0 <tv-ip> [--no-persist] [--telnet] [--app|--no-app]" >&2
  echo "  <tv-ip> is the TV's address, from Settings > Network on the TV." >&2
  exit 2
fi

DIR="$(cd "$(dirname "$0")" && pwd)"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=6 -o StrictHostKeyChecking=accept-new)
STAGE=/var/lib/tvweb/.deploy     # on the TV; beside the install so moves are renames

FILES="tvweb.js tvwebctl assets/ui.html assets/dashboard.html assets/favicon.svg \
assets/ui/ui.css assets/ui/core.js assets/ui/theme.js assets/ui/timebox.js assets/ui/format.js assets/ui/readouts.js \
assets/ui/about.js assets/ui/update.js assets/ui/motion.js assets/ui/controls.js assets/ui/privacy.js assets/ui/lgsettings.js assets/ui/game.js \
assets/ui/system.js assets/ui/history.js assets/ui/ssh.js assets/ui/screentime.js assets/ui/apps.js assets/ui/appvpn.js assets/ui/inputs.js assets/ui/appearance.js assets/ui/install.js assets/ui/ha-picker.js assets/ui/home.js assets/ui/iptv.js assets/ui/tvchannels.js assets/ui/tvguide.js assets/ui/tabs.js assets/ui/servicemenu.js assets/ui/perf.js assets/ui/storage.js assets/ui/hdmi.js assets/ui/sysinfo.js assets/ui/glow.js assets/ui/dragorder.js \
assets/ui/oled.js assets/ui/screensavers.js assets/ui/settingfields.js assets/ui/saversettings.js assets/ui/community.js assets/ui/addons.js assets/ui/mqtt.js assets/ui/habar.js assets/ui/havoice.js assets/ui/tools.js assets/ui/search-aliases.js assets/ui/search.js assets/ui/main.js assets/ui/audio.js assets/ui/soundbar.js assets/ui/sonos.js assets/ui/bose.js assets/ui/bluetooth.js assets/ui/network.js assets/ui/picture.js \
assets/qr.js assets/i18n.js assets/video-order.js assets/media-events.js assets/screensaver-fallback-webos2.qml assets/i18n/es.json assets/i18n/de.json assets/i18n/ru.json assets/i18n/hu.json assets/i18n/it.json assets/i18n/ar.json assets/i18n/pt.json assets/i18n/pt-br.json assets/i18n/pl.json assets/i18n/fr.json assets/i18n/sv.json assets/i18n/vi.json assets/i18n/fi.json assets/i18n/tr.json assets/i18n/cs.json assets/i18n/lt.json assets/i18n/sr.json assets/i18n/nl.json assets/setup.html assets/setup-phone.html \
assets/dashboard-app/appinfo.json assets/dashboard-app/index.html \
assets/dashboard-app/packageinfo.json assets/dashboard-app/install-app.sh \
assets/dashboard-app/assets/icon80.png assets/dashboard-app/assets/icon130.png assets/dashboard-app/assets/splash.png \
assets/home.html assets/home-iptv-dash.js assets/home-iptv.js assets/home-iptv-ui.js assets/radio-scene.js assets/home-iptv.css assets/iptv-names.js assets/iptv-logo-copies.js assets/iptv-finder.js assets/iptv-finder.css assets/dashboard-iptv.js assets/ha-card.js assets/ha-card.css assets/home-kit.js assets/home-web.html assets/home-minimal.html assets/devicons.js \
assets/vendor/mpegts.js assets/vendor/mpegts-LICENSE.txt assets/vendor/mpegts-TiviBro-LICENSE.txt \
assets/vendor/shaka-player.dash.js assets/vendor/shaka-player-LICENSE.txt assets/vendor/shaka-player-cml-cmcd-LICENSE.txt \
assets/inputbar-app/appinfo.json assets/inputbar-app/index.html assets/inputbar-app/switcher.js assets/inputbar-app/switcher.css assets/inputbar-app/packageinfo.json \
assets/homebar-app/appinfo.json assets/homebar-app/index.html assets/homebar-app/packageinfo.json \
assets/homebar-app/assets/icon80.png assets/homebar-app/assets/icon130.png \
lib/appsize.js lib/overlaystay.js lib/saverhold.js \
assets/inputbar-app/assets/icon80.png assets/inputbar-app/assets/icon130.png \
assets/ask-app/appinfo.json assets/ask-app/index.html assets/ask-app/packageinfo.json assets/ask.html \
assets/hacamera-app/appinfo.json assets/hacamera-app/index.html assets/hacamera-app/packageinfo.json assets/hacamera.html assets/hacamera-live.js assets/hacamera-webrtc.js \
assets/habar-app/appinfo.json assets/habar-app/index.html assets/habar-app/packageinfo.json assets/habar.html \
assets/settingsbar-app/appinfo.json assets/settingsbar-app/index.html assets/settingsbar-app/packageinfo.json assets/settingsbar.html \
assets/saver-preview-qml-app/appinfo.json assets/saver-preview-qml-app/main.qml assets/saver-preview-qml-app/packageinfo.json \
assets/saver-preview-web-app/appinfo.json assets/saver-preview-web-app/index.html assets/saver-preview-web-app/packageinfo.json \
assets/testcard-app/appinfo.json assets/testcard-app/index.html assets/testcard-app/packageinfo.json assets/testcard.html \
assets/testcards/black.mp4 assets/testcards/white.mp4 assets/testcards/colour.mp4 assets/testcards/grey.mp4 assets/testcards/sharpness.mp4 assets/testcards/hdr-steps.mp4 assets/testcards/hdr-1.mp4 assets/testcards/hdr-2.mp4 assets/testcards/hdr-5.mp4 assets/testcards/hdr-10.mp4 assets/testcards/hdr-25.mp4 assets/testcards/hdr-50.mp4 assets/testcards/hdr-100.mp4 \
assets/wakefocus-app/appinfo.json assets/wakefocus-app/index.html assets/wakefocus-app/packageinfo.json \
assets/nowplaying/GlasshouseNowPlaying.qml assets/nowplaying/nowplaying-web.js lib/nowplaying.js \
assets/habar-app/assets/icon80.png assets/habar-app/assets/icon130.png \
assets/settingsbar-app/assets/icon80.png assets/settingsbar-app/assets/icon130.png \
assets/home-early.js lib/boothook.js assets/home-app/appinfo.json assets/home-app/index.html assets/home-app/packageinfo.json \
assets/home-app/assets/icon80.png assets/home-app/assets/icon130.png \
assets/home-input-app/appinfo.json assets/home-input-app/index.html assets/home-input-app/packageinfo.json \
assets/iptv-app/appinfo.json assets/iptv-app/index.html assets/iptv-app/packageinfo.json \
assets/iptv-app/assets/icon80.png assets/iptv-app/assets/icon130.png \
lib/hahumidity.js \
assets/fonts/Outfit.ttf assets/fonts/Onest.ttf assets/fonts/Manrope.ttf \
assets/fonts/Outfit-Light.ttf assets/fonts/Outfit-Regular.ttf \
assets/fonts/Manrope-Regular.ttf assets/fonts/Manrope-SemiBold.ttf \
assets/fonts/OFL-Outfit.txt assets/fonts/OFL-Onest.txt assets/fonts/OFL-Manrope.txt \
lib/addon-events.js \
assets/sounds/chime.mp3 assets/sounds/chime.flac assets/sounds/doorbell.mp3 assets/sounds/doorbell.flac assets/sounds/alert.mp3 assets/sounds/alert.flac assets/sounds/ping.mp3 assets/sounds/ping.flac assets/sounds/click.wav assets/sounds/rollover.wav assets/sounds/LICENSE-Kenney.txt assets/THIRD-PARTY.txt \
assets/screensaver-previews/ambient.webp assets/screensaver-previews/art.webp assets/screensaver-previews/bokeh.webp \
assets/screensaver-previews/clock.webp assets/screensaver-previews/currents.webp assets/screensaver-previews/filament.webp \
assets/screensaver-previews/fireworks.webp assets/screensaver-previews/ha-display.webp assets/screensaver-previews/harmonograph.webp \
assets/screensaver-previews/incense.webp assets/screensaver-previews/murmuration.webp assets/screensaver-previews/neo.webp \
assets/screensaver-previews/news.webp assets/screensaver-previews/pelagia.webp assets/screensaver-previews/random.webp assets/screensaver-previews/starfield.webp \
assets/screensaver-previews/stock.webp assets/screensaver-previews/tesseract.webp assets/screensaver-previews/veils.webp \
assets/screensaver-previews/video.webp assets/screensaver-previews/vitals.webp assets/screensaver-previews/vitals-tiles.webp assets/screensaver-previews/vortex.webp \
assets/launcher-previews/prism-3d.webp assets/launcher-previews/solstice.webp assets/launcher-previews/meridian.webp \
assets/nosignal-previews/lg.jpg assets/nosignal-previews/plain.jpg assets/nosignal-previews/icon.jpg \
assets/sign-in.html assets/ui/signin.js assets/ui/readtoken.js lib/signin.js \
assets/screensavers/ambient/main.qml assets/screensavers/ambient/saver.json \
lib/iptvreturn.js \
bin/homerelay bin/libglasshouse-keys.so bin/standin \
assets/screensavers/art/main.qml assets/screensavers/art/Frame.qml assets/screensavers/art/saver.json \
assets/screensavers/bokeh/bokeh.png assets/screensavers/bokeh/main.qml \
assets/screensavers/bokeh/saver.json assets/screensavers/clock/main.qml \
assets/screensavers/clock/saver.json assets/screensavers/currents/main.qml \
assets/screensavers/currents/saver.json assets/screensavers/filament/main.qml \
lib/iptv-hls.js \
assets/screensavers/filament/saver.json assets/screensavers/fireworks/main.qml \
assets/screensavers/fireworks/saver.json \
assets/screensavers/ha-display/main.qml assets/screensavers/ha-display/saver.json \
assets/screensavers/harmonograph/main.qml assets/screensavers/harmonograph/saver.json \
assets/screensavers/incense/main.qml assets/screensavers/incense/saver.json \
assets/screensavers/murmuration/main.qml assets/screensavers/murmuration/saver.json \
assets/screensavers/neo/main.qml assets/screensavers/neo/saver.json \
assets/screensavers/news/main.qml assets/screensavers/news/saver.json \
assets/screensavers/pelagia/main.qml assets/screensavers/pelagia/saver.json \
assets/screensavers/starfield/dust.jpg assets/screensavers/starfield/glint.png \
assets/screensavers/starfield/main.qml assets/screensavers/starfield/saver.json \
assets/screensavers/starfield/star.png assets/screensavers/tesseract/main.qml \
assets/screensavers/tesseract/saver.json \
assets/screensavers/video/saver.json assets/screensavers/video/web/index.html \
assets/screensavers/veils/main.qml \
assets/screensavers/veils/saver.json assets/screensavers/vitals/main.qml \
assets/screensavers/vitals/saver.json assets/screensavers/vitals-tiles/main.qml \
assets/screensavers/vitals-tiles/saver.json assets/screensavers/vortex/main.qml \
lib/preview-mute.js \
assets/screensavers/vortex/saver.json \
assets/ui/screenshots.js lib/screenshots.js lib/shotaccess.js \
lib/iptv-logos.js \
lib/iptv-timeshift-sound.js \
lib/iptv-timeshift-text.js \
lib/mqtt.js lib/trusted-ca.js lib/tvchannels.js lib/ha.js lib/updater.js lib/updateask.js lib/autoupdate.js lib/sideload.js lib/keyguard.js lib/inputbanner.js lib/switchoff.js lib/fetch.js lib/repo.js lib/catalog.js lib/installer.js lib/privacy.js lib/devtools.js lib/oled.js lib/screensavers.js lib/saversettings.js lib/qmlcheck.js lib/haentity.js lib/havoice.js lib/tvspeaker.js lib/chime.js lib/voicecard.js lib/framecounter.js lib/saverpoweroff.js lib/idlepoweroff.js lib/mutedim.js lib/idlesaver.js lib/nosignal.js lib/typing.js lib/pointer.js lib/telemetry.js \
lib/apps.js lib/pushedapps.js lib/btstandby.js lib/usbpower.js early-home.sh lib/fastscreen.js lib/fullscreen.js lib/fullscreen.sh lib/fastscreen.py lib/evenrate.js assets/sixty.mp4 lib/inputtype.js lib/home-early.js lib/ca-roots.pem lib/samrescan.js lib/children.js lib/audiolevels.js lib/beattrack.js lib/luna.js lib/palmbus.js lib/piccap.js lib/huesync.js lib/sonos.js lib/networkvolume.js lib/bose.js lib/boseauth.js lib/boselogin.js lib/bosefind.js lib/sonosfind.js lib/bosesetup.js lib/bosenotice.js lib/soundsystem.js assets/ui/soundsystem.js lib/sonosevents.js lib/state.js lib/mqtt-state.js lib/mqtt-bridge.js lib/reconnect-status.js lib/notifications.js lib/screentime.js lib/services.js lib/preload.js lib/appdns.js lib/appvpn.js lib/network.js lib/local-connectivity.js lib/apphosts.js lib/doh.js lib/quickaccess.js lib/remotekeys.js lib/remotedetect.js lib/remotes.js lib/remotes.json assets/remotes/generic.png lib/nativekeyfilter.js lib/homescreen.js lib/homescreen-flutter.js lib/homescreen-webos9.js lib/homescreen-webos10.js lib/homescreen-webos11.js lib/say.js lib/controls.js lib/routes.js lib/routes-home.js lib/routes-media.js lib/routes-ha.js lib/routes-apps.js lib/routes-system.js lib/lgsettings.js lib/saved-pictures.js lib/testcards.js lib/picture-times.js lib/game.js lib/topics.js lib/timers.js lib/util.js lib/names.js lib/browsers.js lib/prometheus.js lib/remotebuttons.js lib/remotebuttons.py lib/soundcapture.py lib/homerelay.js lib/playercheck.js lib/logs.js lib/syslog.js lib/ntp.js lib/power.js lib/resettime.js lib/history.js lib/perfhistory.js lib/storagescan.js lib/hdmilink.js lib/sysinfo.js lib/screencolour.js lib/signal.js lib/scopes.js lib/art.js lib/immich.js lib/keyedrequest.js lib/dlna.js lib/sshkeys.js lib/remotebattery.js lib/backup.js lib/backup-parts.js lib/iconserver.js lib/lutslots.js lib/home.js lib/weather.js lib/home-picture.js lib/home-launcher.js lib/settingfields.js lib/addons.js lib/home-takeover.js lib/homeinput.js lib/iptvstart.js lib/bootwake.js lib/home-wallpapers.js lib/home-recent.js lib/clock.js lib/inputbar.js lib/inputapps.js lib/ask.js lib/hacamera.js lib/news.js lib/levelbar.js lib/cecvolume.js lib/cecdevice.js lib/receiverlevel.js lib/ceclevel.js lib/speakerbar.js lib/volumeoverlay.js lib/homebar.js lib/habar.js lib/settingsbar.js lib/barspinner.js lib/overlayring.js lib/overlay-retire.js lib/recommended.js lib/running.js lib/barpress.js lib/compat.js lib/app-switcher.js lib/home-recent-apps.js lib/home-recommended.js lib/home-search.js lib/home-search-jellyfin.js lib/audio.js lib/soundkey.js lib/soundbar.js lib/btaudio.js lib/iptv.js lib/iptv-idle.js lib/iptv-lineup.js lib/iptv-guides.js lib/iptv-tuner.js lib/tuner-subtitles.js lib/layerfocus.js lib/iptv-memory.js lib/iptv-pack.js lib/iptv-worker.js lib/iptv-dmm.js lib/iptv-parse.js lib/iptv-catchup.js lib/iptv-drm.js lib/iptv-timeshift.js lib/iptv-timeshift-worker.js lib/iptv-splice.js lib/iptv-tsaudio.js lib/iptv-teletext.js lib/iptv-dvbsub.js lib/iptv-reminders.js lib/iptv-radiosound.js lib/iptv-icy.js lib/iptv-recordings.js lib/iptv-record-worker.js"

for t in tar base64 fold; do
  command -v "$t" >/dev/null 2>&1 && continue
  echo "Can't install: this computer has no '$t' command. Every Mac, Linux machine" >&2
  echo "and Git Bash window on Windows has one, so try one of those." >&2
  exit 1
done

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------- the bundle
mkdir -p "$WORK/b"
for f in $FILES; do
  mkdir -p "$WORK/b/$(dirname "$f")"
  cp "$DIR/$f" "$WORK/b/$f"
done
cp "$DIR/50-tvweb.sh" "$WORK/b/50-tvweb.sh"
chmod +x "$WORK/b/bin/homerelay" "$WORK/b/bin/libglasshouse-keys.so" "$WORK/b/bin/standin"
if [ "${GLASSHOUSE_COMPACT:-0}" = 1 ]; then
  node "$DIR/../scripts/compact-server.js" "$WORK/b"
fi
# From a git clone, the commit the server is built from, which it shows after
# its version as 0.80.1+55e51e5. Dirty means uncommitted changes under server/
# only: nothing outside it reaches the TV. With the version it was made for, so
# a release installed over this later shows as itself. The TV has no git, so
# this can only be worked out here.
if commit=$(git -C "$DIR" rev-parse --short HEAD 2>/dev/null); then
  dirty=false
  [ -n "$(git -C "$DIR" status --porcelain -- . 2>/dev/null)" ] && dirty=true
  version=$(sed -n "s/^var TVWEB_VERSION = '\([^']*\)';.*/\1/p" "$DIR/tvweb.js")
  printf '{"version":"%s","commit":"%s","dirty":%s}\n' "$version" "$commit" "$dirty" > "$WORK/b/build.json"
fi
# A config for this particular TV wins over the general one. Either is only
# used where the TV has none yet: its own holds its device id and topics.
if [ -f "$DIR/config.$TV.json" ]; then
  cp "$DIR/config.$TV.json" "$WORK/b/config.seed.json"
elif [ -f "$DIR/config.json" ]; then
  cp "$DIR/config.json" "$WORK/b/config.seed.json"
fi
# ustar is the plainest format, and both the GNU tar on webOS 4 and the BusyBox
# tar on webOS 9 read it. COPYFILE_DISABLE stops macOS adding its ._ files.
# ustar holds IDs up to 2097151, and a Mac account from a directory server can
# have a larger group ID (1149420193 seen), so every entry is written as root,
# which the TV ignores anyway. GNU tar and the tar on macOS 15.4 or later take
# --owner; the one on macOS 10.15 to 15.3 (libarchive before 3.7.3) takes --uid
# instead, and the one on macOS 10.14 or older neither, so there the IDs stay.
make_bundle() { ( cd "$WORK/b" && COPYFILE_DISABLE=1 tar --format=ustar "$@" -cf "$WORK/bundle.tar" . ); }
make_bundle --owner=0 --group=0 2>/dev/null || make_bundle --uid=0 --gid=0 2>/dev/null || make_bundle

SUM=""
if command -v md5sum >/dev/null 2>&1; then
  SUM=$(md5sum < "$WORK/bundle.tar" | cut -d' ' -f1)
elif command -v md5 >/dev/null 2>&1; then
  SUM=$(md5 -q "$WORK/bundle.tar")
fi

# What runs on the TV once the bundle is there, whichever way it arrived. It
# reports with TVWEB_ lines, which are how this script learns what happened.
install_script() {
  cat <<EOF
S=$STAGE
D=/var/lib/tvweb
fail() { echo "TVWEB_FAIL \$1"; cd /; rm -rf "\$S"; exit 1; }
cd "\$S" || fail "the files did not arrive"
# Before anything is unpacked, so it records whether tvweb was already here.
FRESH=""
[ -f "\$D/tvweb.js" ] || FRESH=1
if [ -n "$SUM" ] && [ "\$(md5sum < bundle.tar | cut -d' ' -f1)" != "$SUM" ]; then
  fail "the files arrived damaged"
fi
mkdir -p x && tar -xof bundle.tar -C x || fail "the TV could not unpack the files"
cd x
# A bundle with no build.json was made outside a git clone, and the one an
# earlier deploy left would name a commit this is not.
[ -f build.json ] || rm -f "\$D/build.json"
# Renamed into place, never written over: BusyBox's shell reads a script as it
# runs it, so overwriting tvwebctl would corrupt the watchdog running out of it.
for f in \$(find . -type f); do
  case "\$f" in ./config.seed.json|./50-tvweb.sh) continue ;; esac
  mkdir -p "\$D/\$(dirname "\$f")"
  mv -f "\$f" "\$D/\$f"
done
if [ ! -f "\$D/config.json" ] && [ -f config.seed.json ]; then
  mv config.seed.json "\$D/config.json" && echo "config set up from this computer's copy"
fi
if [ ! -f "\$D/config.json" ]; then
  printf '{}\n' > "\$D/config.json"
  : > "\$D/.setup-pending"
fi
chmod 600 "\$D/config.json" 2>/dev/null
chmod +x "\$D/tvwebctl"
if [ -n "$PERSIST" ]; then
  mkdir -p /var/lib/webosbrew/init.d
  # run-parts skips names with a dot in them, so the copy in progress never runs.
  cp 50-tvweb.sh /var/lib/webosbrew/init.d/.50-tvweb.new &&
    chmod +x /var/lib/webosbrew/init.d/.50-tvweb.new &&
    mv -f /var/lib/webosbrew/init.d/.50-tvweb.new /var/lib/webosbrew/init.d/50-tvweb &&
    echo "boot hook installed"
fi
echo "TVWEB_INSTALLED \$(wc -c < "\$D/tvweb.js")"
cd / && rm -rf "\$S"
"\$D/tvwebctl" restart
sleep 4
"\$D/tvwebctl" status
tail -6 "\$D/tvweb.log"
# How this TV's own config exposes the dashboard, so the check at the end asks
# for it only where it can answer. The TV keeps its own config.json, which is
# the one that counts, not the copy on this computer.
if [ ! -f "\$D/config.json" ]; then
  :
elif tr -d ' \t\r\n' < "\$D/config.json" 2>/dev/null | grep -q '"web":{[^}]*"enabled":false'; then
  echo "TVWEB_WEB_OFF"
elif tr -d ' \t\r\n' < "\$D/config.json" 2>/dev/null | grep -qE '"host":"(127\.[0-9.]*|localhost|::1)"'; then
  echo "TVWEB_WEB_LOCAL"
fi
# The port the dashboard is on, which the Server tab can change.
echo "TVWEB_PORT \$(/usr/bin/node -e 'try{console.log(require("/var/lib/tvweb/config.json").port||8080)}catch(e){console.log(8080)}' 2>/dev/null)"
# Added on a first install, left alone on an update, so removing it from the
# Server tab sticks. Never fails the install: the dashboard is served to
# browsers whether or not the TV has a tile for it.
case "$APP_MODE" in
  yes) doapp=1 ;;
  no)  doapp="" ;;
  *)   doapp="\$FRESH" ;;
esac
[ -n "\$doapp" ] && { sh "\$D/assets/dashboard-app/install-app.sh" install 2>&1 || true; }
EOF
}

# ---------------------------------------------------------------- SSH
use_ssh() {
  [ -n "$FORCE_TELNET" ] && return 1
  command -v ssh >/dev/null 2>&1 || return 1
  ssh "${SSH_OPTS[@]}" "root@$TV" true >/dev/null 2>&1
}

deploy_ssh() {
  echo "installing on $TV over SSH ..."
  # shellcheck disable=SC2029  # $STAGE is a fixed path, meant to be filled in here
  ssh "${SSH_OPTS[@]}" "root@$TV" "mkdir -p $STAGE && cat > $STAGE/bundle.tar" < "$WORK/bundle.tar"
  install_script | ssh "${SSH_OPTS[@]}" "root@$TV" 'sh -s' > "$WORK/out" 2>&1 || true
}

# ---------------------------------------------------------------- telnet
# macOS lets only the programs it trusts reach the local network until the
# terminal is allowed to (Privacy & Security > Local Network): Apple's own nc
# connects while Homebrew's bash gets "No route to host" (#1227). So nc is
# asked first, and /dev/tcp is the fallback.
USE_NC=""
nc_answers() {
  command -v nc >/dev/null 2>&1 && nc -z -w 6 "$TV" "$1" >/dev/null 2>&1
}

# Does anything answer on this port within six seconds? A connection to an
# address nothing is using would otherwise hang for over a minute.
answers() {
  if nc_answers "$1"; then
    [ "$1" = 23 ] && USE_NC=1
    return 0
  fi
  ( exec 3<>"/dev/tcp/$TV/$1" ) 2>/dev/null &
  p=$!
  for _ in 1 2 3 4 5 6; do
    sleep 1
    if ! kill -0 "$p" 2>/dev/null; then
      wait "$p"
      return $?
    fi
  done
  kill "$p" 2>/dev/null
  return 1
}

# SSH that answers but would not log in: deploy.sh logs in with a key only.
ssh_needs_key() {
  [ -z "$FORCE_TELNET" ] && command -v ssh >/dev/null 2>&1 && answers 22
}

deploy_telnet() {
  if ! answers 23; then
    if ssh_needs_key; then
      cat >&2 <<EOF

The TV answers SSH, but wouldn't let this computer log in without a password,
which deploy.sh can't type. Add this computer's key to the TV: see "Moving
from telnet to SSH" in docs/SECURITY.md, or paste it under the Server tab's
SSH keys. Then run this again.
EOF
      exit 1
    fi
    cat >&2 <<EOF

Couldn't reach the TV. Check that it is on and that $TV is its address
(Settings > Network on the TV). If it is, telnet may be switched off in the
Homebrew Channel's settings: switch it on, or set up SSH - see "Moving from
telnet to SSH" in docs/SECURITY.md.
EOF
    if [ "$(uname -s)" = Darwin ]; then
      cat >&2 <<EOF
On a Mac, also check that the terminal app may reach devices on the network:
System Settings > Privacy & Security > Local Network.
EOF
    fi
    exit 1
  fi
  if [ -z "$FORCE_TELNET" ]; then
    if ssh_needs_key; then
      echo "The TV answers SSH, but not without a password, so installing over telnet instead."
      echo "(Add this computer's key to use SSH - see \"Moving from telnet to SSH\" in docs/SECURITY.md.)"
    else
      echo "SSH isn't set up on this TV, so installing over telnet instead."
      echo "(SSH is safer - see \"Moving from telnet to SSH\" in docs/SECURITY.md.)"
    fi
  fi
  echo "installing on $TV over telnet ..."

  # No telnet program is needed: nc, or bash's own /dev/tcp. Read while
  # writing, so neither side can stall. A fifo carries what is sent to nc, as
  # macOS's bash 3.2 has no coproc.
  if [ -n "$USE_NC" ]; then
    mkfifo "$WORK/send"
    nc "$TV" 23 < "$WORK/send" > "$WORK/raw" &
    reader=$!
    exec 3> "$WORK/send"
  else
    exec 3<>"/dev/tcp/$TV/23"
    cat <&3 > "$WORK/raw" &
    reader=$!
  fi
  sleep 1
  {
    # No prompts and no echo: otherwise every line sent comes straight back, and
    # the shell prints a continuation prompt for each line of the bundle.
    printf 'PS1=; PS2=; stty -echo; echo __TVWEB_START__\n'
    sleep 1
    printf "mkdir -p %s && base64 -d > %s/bundle.tar <<'__TVWEB_B64__'\n" "$STAGE" "$STAGE"
    base64 < "$WORK/bundle.tar" | fold -w 76
    printf '__TVWEB_B64__\n'
    printf "cat > %s/install.sh <<'__TVWEB_SH__'\n" "$STAGE"
    install_script
    printf '__TVWEB_SH__\n'
    printf 'sh %s/install.sh; echo __TVWEB_DONE__; exit\n' "$STAGE"
  } >&3

  for _ in $(seq 1 90); do
    grep -q '__TVWEB_DONE__' "$WORK/raw" 2>/dev/null && break
    sleep 1
  done
  exec 3>&-
  kill "$reader" 2>/dev/null || true
  wait "$reader" 2>/dev/null || true
  # Only what the TV printed once the install began: before that come telnet's
  # control bytes, the login banner and the first command echoed back.
  LC_ALL=C tr -cd '\11\12\40-\176' < "$WORK/raw" |
    sed -n '/__TVWEB_START__/,$p' | grep -Ev '__TVWEB_(START|DONE)__' > "$WORK/out" || true
}

# ---------------------------------------------------------------- go
if use_ssh; then
  deploy_ssh
else
  deploy_telnet
fi

grep -v '^TVWEB_' "$WORK/out" | grep -v '^$' || true

fail=$(sed -n 's/^TVWEB_FAIL //p' "$WORK/out" | head -1)
if [ -n "$fail" ] || ! grep -Eq '^TVWEB_INSTALLED [1-9][0-9]*' "$WORK/out"; then
  cat >&2 <<EOF

Nothing was installed: ${fail:-the TV did not confirm it received the files}.
Run this again; if it keeps happening, check the TV is still on and connected.
EOF
  exit 1
fi

echo
# Where the TV will not answer on the network by design, skip the check rather
# than report a false failure.
if grep -q '^TVWEB_WEB_OFF' "$WORK/out"; then
  echo "installed; the dashboard is switched off in the TV's config.json, so there is nothing to open."
  exit 0
fi
if grep -q '^TVWEB_WEB_LOCAL' "$WORK/out"; then
  echo "installed; the dashboard answers only on the TV itself (\"host\" is loopback in its config.json)."
  exit 0
fi

PORT=$(sed -n 's/^TVWEB_PORT //p' "$WORK/out" | head -1)
case "$PORT" in ''|*[!0-9]*) PORT=8080 ;; esac

echo "checking the dashboard answers ..."
# Apple's own curl on a Mac: a Homebrew one first on the PATH may not be let
# onto the local network (see nc_answers).
CURL=curl
[ "$(uname -s)" = Darwin ] && [ -x /usr/bin/curl ] && CURL=/usr/bin/curl
if ! command -v "$CURL" >/dev/null 2>&1; then
  echo "(skipped: this computer has no curl to ask it with)"
  echo "open  http://$TV:$PORT/"
  exit 0
fi
# A restart takes a few seconds, so try for up to a minute before calling it a
# failure. Any reply counts: with a token set, the 401 is the server answering.
# curl fails while the server is still starting, and under set -e a failed
# command substitution would end the script on the first try, hence || true.
answered=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  code=$("$CURL" -s -o /dev/null -w '%{http_code}' --max-time 4 "http://$TV:$PORT/api/caps") || true
  if [ -n "$code" ] && [ "$code" != 000 ]; then answered=1; break; fi
  sleep 2
done
if [ -z "$answered" ]; then
  cat >&2 <<EOF

The files were installed, but the dashboard at http://$TV:$PORT/ didn't answer
within a minute. Check that the TV is on, then run this again.
EOF
  exit 1
fi
echo "done - open http://$TV:$PORT/"
