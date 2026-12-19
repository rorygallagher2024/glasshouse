#!/bin/sh
# LG ConnMan 1.35 on some TVs considers DNS resolution alone an online
# check. Switch only that option, using a volatile bind mount. The setting is
# read at daemon startup, so a change requires one ConnMan service restart.
set -eu
conf=/etc/connman/main.conf
dir=/run/glasshouse-connman-http
overlay=$dir/main.conf
restart=$dir/restart
die() { echo "connman-http: $*" >&2; exit 1; }

# Accept the discovered path from Node; tvwebctl can also call us directly.
pidof_cmd=${2:-}
if [ -z "$pidof_cmd" ]; then
    for p in /usr/bin/pidof /bin/pidof /usr/sbin/pidof /sbin/pidof; do
        if [ -x "$p" ]; then pidof_cmd=$p; break; fi
    done
fi
connman_pid() {
    [ -n "$pidof_cmd" ] || return 1
    pid=$("$pidof_cmd" connmand 2>/dev/null) || return 1
    case "$pid" in ''|*[!0-9]*) return 1;; esac
}
same_file() {
    [ -f "$1" ] && [ -f "$2" ] &&
        [ "$(stat -c '%d:%i' "$1")" = "$(stat -c '%d:%i' "$2")" ]
}
find_unit() {
    connman_pid || die 'ConnMan not running'
    unit=
    for candidate in connman.service connmand.service; do
        mainpid=$(systemctl show -p MainPID --value "$candidate" 2>/dev/null || :)
        if [ "$mainpid" = "$pid" ]; then unit=$candidate; break; fi
    done
    [ -n "$unit" ] || die 'Could not identify ConnMan service'
    actual_conf=$(tr '\000' '\n' < "/proc/$pid/cmdline" | awk '
        need { value=$0; need=0; next }
        $0=="-c" || $0=="--config" {need=1; next}
        /^--config=/ {value=substr($0,10); next}
        /^-c./ {value=substr($0,3); next}
        END {if(need) exit 2; print value}
    ') || die 'Could not parse ConnMan configuration path'
    [ -z "$actual_conf" ] || [ "$actual_conf" = "$conf" ] ||
        die 'ConnMan uses another configuration path'
    same_file "$conf" "/proc/$pid/root$conf" ||
        die 'ConnMan sees a different configuration file'
}
mounted() {
    awk -v file="$conf" '$5==file {found=1} END{exit !found}' /proc/self/mountinfo
}
ours() {
    mounted && same_file "$conf" "$overlay"
}
uptime_seconds() {
    awk '{split($1,a,"."); print a[1]}' /proc/uptime
}
remove_files() {
    rm -f "$restart" "$overlay"
    rmdir "$dir"
}
rewrite() {
    awk '
      /^[[:space:]]*\[/ {general=($0 ~ /^[[:space:]]*\[General\][[:space:]]*$/)}
      general && /^[[:space:]]*TakeDnsIpResolutionAsOnline[[:space:]]*=/ {
        n++; if ($0 ~ /^[[:space:]]*TakeDnsIpResolutionAsOnline[[:space:]]*=[[:space:]]*true[[:space:]]*$/) {
          sub(/true[[:space:]]*$/, "false"); changed++
        }
      }
      {print}
      END {if(n!=1 || changed!=1) exit 2}
    ' "$conf"
}
read_restart() {
    read -r previous_pid previous_unit restart_at < "$restart" || die 'Invalid restart record'
    case "$previous_unit" in connman.service|connmand.service) ;; *) die 'Invalid ConnMan unit';; esac
    case "$previous_pid" in ''|*[!0-9]*) die 'Invalid restart PID';; esac
    case "$restart_at" in ''|*[!0-9]*) die 'Invalid restart time';; esac
}
ready_after_restart() {
    # The standalone compatibility script used this same mount path before
    # the integrated helper existed. Adopt it without another restart.
    if [ ! -f "$restart" ]; then echo ready; return; fi
    read_restart
    if connman_pid && [ "$pid" != "$previous_pid" ]; then
        find_unit
        [ "$unit" = "$previous_unit" ] || die 'ConnMan service changed'
        rm -f "$restart"
        echo ready
        return
    fi
    now=$(uptime_seconds)
    [ "$((now - restart_at))" -lt 45 ] || die 'ConnMan restart did not complete'
    echo restarting
}
[ "$(id -u)" = 0 ] || die 'Root required'
case "${1:-}" in
  enable)
    if ours; then ready_after_restart; exit 0; fi
    if mounted; then die 'Refusing to replace another configuration mount'; fi
    [ -f "$conf" ] && [ ! -L "$conf" ] || die 'Expected a regular config file'
    find_unit
    umask 077
    mkdir "$dir" || die 'Temporary configuration directory already exists'
    trap 'remove_files' EXIT
    rewrite > "$overlay" || die 'Expected one active TakeDnsIpResolutionAsOnline=true under [General]'
    chmod 644 "$overlay"
    printf '%s %s %s\n' "$pid" "$unit" "$(uptime_seconds)" > "$restart"
    mount --bind "$overlay" "$conf" || die 'Bind mount failed'
    trap - EXIT
    if ! ours || ! same_file "$conf" "/proc/$pid/root$conf"; then
        umount "$conf" || die 'Failed to remove temporary mount; reboot to restore'
        remove_files
        die 'ConnMan does not see the new configuration'
    fi
    if ! systemctl --no-block restart "$unit"; then
        umount "$conf" || die 'Restart failed; reboot to restore'
        remove_files
        die 'Restart could not be queued'
    fi
    echo restarting
    ;;
  restore)
    [ -d "$dir" ] || exit 0
    if ! ours; then
        if mounted; then die 'Refusing to unmount a foreign configuration'; fi
        remove_files
        exit 0
    fi
    # Mode can be switched while the first restart is still running.
    if [ -f "$restart" ] && ! connman_pid; then
        read_restart
        unit=$previous_unit
    else
        find_unit
    fi
    umount "$conf" || die 'Unmount failed; no restart attempted'
    # Keep the backing file until systemd has accepted the restart. If it
    # refuses, put the overlay back so the file agrees with the running daemon.
    if ! systemctl --no-block restart "$unit"; then
        mount --bind "$overlay" "$conf" || die 'Could not restore mount; reboot to restore'
        die 'Could not restart ConnMan with original configuration'
    fi
    remove_files
    echo restored
    ;;
  *) die "Usage: $0 enable|restore";;
esac
