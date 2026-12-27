#!/bin/sh
# early-home.sh: the Magic Remote's Home on webOS 2, taken before the server is up.
#
# Glasshouse Bar, Glasshouse Home and the launchers in its place open from
# bin/homerelay there, which the server used to start:
# 55 to 82 s into a cold start of a 55EG910V (webOS 2.2.3), with Home opening
# LG's until then. The boot hook runs at 36 to 43 s and starts the relay with
#   early-home.sh run
# which notes a press and says on the TV that Glasshouse is on its way. The server
# starts its relay with
#   early-home.sh join
# which takes over the one running, never letting go of the remote in between,
# or starts one where none is. To the server it reads and answers as the relay
# does, with "PRESSED" first where Home was pressed meanwhile.
#
# The relay's own rule holds throughout: with nothing keeping it alive for 2 s,
# or its input closed, it gives the remote back to LG. "run" gives up after 3
# minutes without a server.

here=$(cd "$(dirname "$0")" && pwd)
relay=${GLASSHOUSE_RELAY:-$here/bin/homerelay}
dir=${GLASSHOUSE_EARLY_DIR:-/tmp/glasshouse-early-home}
# The notice as the server last wrote it, in the TV's language.
notice=$here/early-home.json

nap() { usleep 250000 2>/dev/null || sleep 1; }

# Ahead of everything else that wants the processor: the remote's keys go through it.
first() { if nice -n -10 true 2>/dev/null; then exec nice -n -10 "$relay"; else exec "$relay"; fi; }

say_starting() {
  [ -s "$notice" ] || return 0
  luna-send -w 3000 -n 1 palm://com.webos.notification/createToast "$(cat "$notice")" >/dev/null 2>&1 </dev/null &
}

run() {
  [ -x "$relay" ] || return 0
  # One is running already, or was cut short: the server sees to it.
  mkdir "$dir" 2>/dev/null || return 0
  mkfifo "$dir/in" "$dir/out" || { rm -rf "$dir"; return 0; }
  # Both ends held here, so that neither side ends while the server takes over.
  exec 3<>"$dir/in" 4<>"$dir/out"
  while read -r line; do
    case "$line" in
      READY) : > "$dir/ready" ;;
      # A key was down, the remote not there yet: tried again.
      EXIT*) rm -f "$dir/ready" ;;
      'HOME 1') : > "$dir/pressed"; say_starting ;;
      RELEASED) : > "$dir/released" ;;
    esac
  done < "$dir/out" 3>&- 4>&- &
  reader=$!
  pid=
  turn=0
  while [ "$turn" -lt 720 ] && [ ! -e "$dir/want" ] && [ ! -e "$dir/released" ]; do
    printf P >&3
    if [ $((turn % 4)) -eq 0 ] && { [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; }; then
      ( first ) < "$dir/in" > "$dir/out" 2>/dev/null 3>&- 4>&- &
      pid=$!
    fi
    nap
    turn=$((turn + 1))
  done
  kill "$reader" 2>/dev/null
  wait "$reader" 2>/dev/null
  if [ -e "$dir/want" ] && [ -e "$dir/ready" ] && [ ! -e "$dir/released" ]; then
    : > "$dir/free"
    turn=0
    while [ "$turn" -lt 12 ] && [ ! -e "$dir/joined" ]; do
      printf P >&3
      nap
      turn=$((turn + 1))
    done
  else
    printf Q >&3
  fi
  # With nobody joined, this ends the relay.
  exec 3>&- 4>&-
  [ -e "$dir/joined" ] || wait "$pid" 2>/dev/null
  rm -rf "$dir"
}

join() {
  if [ -d "$dir" ]; then
    : > "$dir/want"
    turn=0
    while [ "$turn" -lt 12 ] && [ -d "$dir" ] && [ ! -e "$dir/free" ]; do nap; turn=$((turn + 1)); done
    if [ -e "$dir/free" ]; then
      exec 5>"$dir/in" 6<"$dir/out" 7<&0
      pressed=
      [ -e "$dir/pressed" ] && pressed=1
      : > "$dir/joined"
      echo READY
      [ -z "$pressed" ] || echo PRESSED
      cat <&7 >&5 5>&- 6<&- &
      keep=$!
      # A server still starting can miss its turn for 2 s, and did 60 and 143 s
      # into a start: spoken for over its first two minutes, while it is there.
      ( turn=0
        while [ "$turn" -lt 120 ] && kill -0 "$keep" 2>/dev/null; do
          printf P
          sleep 1
          turn=$((turn + 1))
        done ) >&5 5>&- 6<&- 7<&- 2>/dev/null &
      busy=$!
      cat <&6 5>&- 7<&- &
      lines=$!
      exec 5>&- 6<&- 7<&-
      # The relay's lines end when it does; its last says why.
      wait "$lines"
      kill "$keep" "$busy" 2>/dev/null
      return 0
    fi
    pressed=
    [ -e "$dir/pressed" ] && pressed=1
    rm -rf "$dir"
    [ -z "$pressed" ] || echo PRESSED
  fi
  first
}

case "$1" in
  run) run ;;
  join) join ;;
  *) echo "usage: early-home.sh run|join" >&2; exit 2 ;;
esac
