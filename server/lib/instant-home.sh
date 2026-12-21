#!/bin/sh
# One transient systemd job. After a successful trial only the running
# compositor retains the change. A new process always reads LG's file.
set -eu
umask 077
dir=/run/tvweb-instant
file=/usr/lib/qml/WebOSCompositor/views/fullscreen/StarfishFullscreenDelegate.qml
service=surface-manager-daemon.service
saved=/var/lib/tvweb/instant-home.enabled
cd "$dir"
sync

state() {
  printf '%s\n' "$1" >next
  mv next state
}
original() {
  echo "12daabfa2e0f36f0f478e340214fd79d6278cf2fcfe1aa905983fa0acbcd43eb  $file" | sha256sum -c -
}
mounted() { grep -Fq " $file " /proc/mounts; }
alive() { systemctl is-active -q "$service" && systemctl is-active -q webapp-mgr.service; }
open_home() {
  cd /var/lib/tvweb
  node -e 'setTimeout(function(){process.exit(1)},8000);require("./lib/luna").call("com.webos.applicationManager/launch",{id:"com.tvweb.home"},function(r){process.exit(r && r.returnValue ? 0 : 1)})'
  cd "$dir"
}
# On the CX, stopping the compositor before the web apps left WebAppMgr
# waiting through four 90 s shutdown stages. Stop the clients first.
restart() {
  systemctl restart "$service" || return 1
  sleep 8
  systemctl start webapp-mgr.service || return 1
  alive
}
rollback() {
  trap - EXIT HUP INT TERM
  set +e
  cd "$dir" || exit 1
  rm -f "$saved" "$saved.next"
  state restoring
  if mounted; then umount "$file" || umount "$file"; fi
  systemctl stop webapp-mgr.service
  if ! mounted && original && restart; then
    open_home
    state off
  else
    systemctl start "$service" webapp-mgr.service
    state failed
  fi
}
prepare() {
  ! mounted || return 1
  original || return 1
  test "$(grep -Fc 'if (compositor.supportWiper && wipeOpen) {' "$file")" = 1 || return 1
  sed 's/if (compositor.supportWiper \&\& wipeOpen) {/if (compositor.supportWiper \&\& wipeOpen \&\& surfaceItem.appId !== "com.tvweb.home") {/' "$file" >trial.qml || return 1
  chmod 644 trial.qml || return 1
  grep -Fq 'wipeOpen && surfaceItem.appId !== "com.tvweb.home"' trial.qml || return 1
  sed 's/ \&\& surfaceItem.appId !== "com.tvweb.home"//' trial.qml | cmp - "$file"
}
if [ "$1" = off ]; then
  rollback
  exit
fi
if ! prepare || ! alive; then state failed; exit 1; fi
old=$(pidof surface-manager)
trap rollback EXIT
trap 'exit 1' HUP INT TERM
systemctl stop webapp-mgr.service
mount -o bind "$dir/trial.qml" "$file"
cmp "$dir/trial.qml" "$file"
restart
pid=$(pidof surface-manager)
test "$old" != "$pid"
umount "$file"
original
rm -f trial.qml
echo "$pid" >pid
if [ "$1" = resume ]; then state checking; else state pending; fi
open_home
for _ in $(seq 1 90); do
  sleep 1
  if [ -f cancel ]; then exit 0; fi
  kill -0 "$pid"
  if [ -f keep ]; then
    alive
    test "$(pidof surface-manager)" = "$pid"
    printf '%s\n' '12daabfa2e0f36f0f478e340214fd79d6278cf2fcfe1aa905983fa0acbcd43eb' >"$saved.next"
    mv "$saved.next" "$saved"
    state on
    trap - EXIT HUP INT TERM
    exit 0
  fi
done
