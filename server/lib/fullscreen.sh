#!/bin/sh
# The only persistent state is the opt-in beside the server. The mount and
# its ownership record live in RAM. Never detach another tool's override.
set -eu
dir=$(cd "$(dirname "$0")/.." && pwd)
flag=$dir/fullscreen.enabled
tmp=/run/tvweb-fullscreen
target=/usr/lib/qml/WebOSCompositor/settings.json
aliaspath=/usr/lib/qt5/qml/WebOSCompositor/settings.json
unit=surface-manager-daemon.service
stock=10533ad4d5f1fa2fa65bc4c942beea792f021da96c18a4286507815a122fd971

verify() { echo "$1  $2" | sha256sum -c - >/dev/null; }
pidoflsm() { systemctl show -p MainPID "$unit" | cut -d= -f2; }
ready() {
    [ "$pid" -gt 1 ] && [ "$(pidoflsm)" = "$pid" ] &&
        [ "$(readlink "/proc/$pid/exe")" = /usr/bin/surface-manager ] &&
        grep -q '^SigCgt:.*[13579bdf]$' "/proc/$pid/status" &&
        systemctl is-active --quiet "$unit"
}
responds() {
    luna-send -n 1 -w 2000 luna://com.webos.surfacemanager/getFocusedWindowInfo '{}' </dev/null |
        grep -q '"returnValue"[[:space:]]*:[[:space:]]*true'
}
compatible() {
    grep -qx 'VERSION_ID="5.6.2"' /etc/os-release || return 1
    info=$(luna-send -n 1 -w 2000 luna://com.webos.service.tv.systemproperty/getSystemProperties \
        '{"keys":["modelName","firmwareVersion","boardType","sdkVersion"]}' </dev/null) || return 1
    node -e '
        var tv = JSON.parse(process.argv[1]);
        process.exit(tv.returnValue === true && tv.modelName === "OLED55CX6LA" &&
            tv.boardType === "O20_DVB_EU" && tv.firmwareVersion === "04.64.00" &&
            tv.sdkVersion === "5.6.2" ? 0 : 1);
    ' "$info"
}
owned() {
    [ -f "$tmp/setting" ] && [ -f "$1" ] || return 1
    expected=$(stat -c %d:%i "$tmp/setting") || return 1
    actual=$(stat -c %d:%i "$1") || return 1
    [ -n "$expected" ] && [ "$actual" = "$expected" ]
}
verified() {
    compatible &&
    verify 59f60768500a50f3513a98de8ca0283e0399c1108228c841ee196d0185cba859 /usr/bin/surface-manager &&
    verify 7ef53da56e199731e3eaa779e8ea1c4542582778abe085e9553c925f2b1b97cd /usr/lib/qml/WebOSCompositor/StarfishDefaultSettings.qml &&
    verify 4dafd9444ebb4e4e1a666b2a71a8e48b02b690de2e08df013bca5dc6ffb1fb78 /usr/lib/qml/WebOSCompositorBase/global/Settings.qml
}
stock_files() {
    mounts=$(cat /proc/self/mountinfo) || return 1
    case "$mounts" in *'/WebOSCompositor/settings.json '*) return 1 ;; esac
    verify "$stock" "$target" && verify "$stock" "$aliaspath"
}
restore() {
    [ -f "$tmp/pid" ] || return 0
    pid=$(cat "$tmp/pid") || return 1
    if owned "$target"; then
        umount "$target" || return 1
    fi
    stock_files || return 1
    # Never signal a replacement process or an unknown build. A failed
    # reload leaves the record for a retry or a reboot with the flag clear.
    if [ -f "$tmp/reload" ]; then
        verified && ready && kill -HUP "$pid" && responds || return 1
    fi
    rm -f "$tmp/setting" "$tmp/pid" "$tmp/reload"
}
apply() {
    printf '%s\n' "$pid" > "$tmp/pid" || return 1
    printf '%s\n' '{"com.webos.surfacemanager":{"fullscreen":{"wiperTime":25}}}' > "$tmp/setting" || return 1
    chmod 644 "$tmp/setting" &&
        mount --bind "$tmp/setting" "$target" &&
        owned "$target" && owned "$aliaspath" && ready &&
        touch "$tmp/reload" && kill -HUP "$pid" || return 1
    for _ in 1 2 3; do
        sleep 3
        ready && responds || return 1
    done
}

# Serialize tvwebctl stop with an in-flight change even if Node has exited.
mkdir -p "$tmp"
chmod 700 "$tmp"
tries=0
until mkdir "$tmp/lock" 2>/dev/null; do
    tries=$((tries + 1))
    [ "$tries" -lt 30 ] || exit 1
    sleep 1
done
trap 'rmdir "$tmp/lock"' EXIT
case "$1" in
    stop) restore; exit 0 ;;
    remove|off) rm -f "$flag"; restore; echo off; exit ;;
    boot|on) ;;
    *) exit 1 ;;
esac

pid=$(pidoflsm)
if [ -e /var/lib/webosbrew/init.d/75-gh-wipe ] || ! verified || ! ready || ! responds; then
    rm -f "$flag"
    restore
    exit 1
fi
# A server restart can leave the live mount in place.
if [ -f "$flag" ] && owned "$target" && owned "$aliaspath" &&
    [ "$(cat "$tmp/pid")" = "$pid" ] && [ -f "$tmp/reload" ]; then
    echo on
    exit 0
fi
# Clear the opt-in before a trial so an interrupted change cannot loop at boot.
want=no
if [ "$1" = on ] || [ -f "$flag" ]; then want=yes; fi
rm -f "$flag"
restore
stock_files
if [ "$want" = no ]; then echo off; exit 0; fi
pid=$(pidoflsm)
# The parent can time out while the three post-reload checks are running.
trap 'trap - TERM INT; rm -f "$flag"; restore; exit 1' TERM INT
if ready && apply && touch "$flag"; then echo on; exit 0; fi
restore
exit 1
