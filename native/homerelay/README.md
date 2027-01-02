# homerelay: the remote's Home before LG's ribbon, and its volume keys

webOS 2 and 3 have no remote key filters, so every Home press opens LG's
ribbon before Glasshouse Home, which reads the press from the remote alongside
LG's compositor (#1222, #1522). This takes the Magic Remote's and standard IR
remote's Home button before the compositor sees it.

The Magic Remote shows up as two input devices with the same capabilities:

```
LGE M-RCU - Builtin [0]   the remote's events arrive here
LGE M-RCU - Builtin [1]   its sibling, which the compositor also reads
```

`homerelay` holds `[0]` exclusively (`EVIOCGRAB`) and writes every event
except Home into `[1]`, so the pointer, keys and wheel work as before. Home
going down and coming up is printed on stdout, and `server/lib/homerelay.js`
hands it to Glasshouse Home, which opens on a short press and opens LG's ribbon
on a held one, as it does for the presses it only reads. It runs whenever
Glasshouse Home is on, on webOS 2 and 3, where the TV has both
devices; there is nothing to switch on.

On webOS 2 it also holds back other buttons, for the ones changed on the Remote
tab. `K`, their Linux codes with commas between and a newline on stdin replaces
the list, and `KEY <code> 1` and `KEY <code> 0` on stdout say when one goes down
and up. A button's release goes where its press went, whatever the list says by
then. `filter_hold` refuses OK, the arrows, Back, Exit, volume, mute, power and
the pointer's codes. `h` lets Home go on to LG, for when only other buttons are
wanted, and `H` takes it again.

In receiver mode the relay checks device names in sysfs before opening the
input devices. On a CX this avoided opening unrelated devices and brought
startup from over 600 ms to under 10 ms. The opened devices still have to
match by name and capabilities. The dashboard waits up to 1.5 seconds for
`READY` when enabling control on ARC. Until the relay takes the keys, LG
handles them. Replaying an earlier Mute press could toggle mute twice.

On webOS 5 and later it is started as `homerelay volume` while a paired Sonos or Bose soundbar
over ARC is stepped by `server/lib/networkvolume.js`. webOS 11 has no
JavaScript key filters, and before it the TV takes the volume keys ahead of them. It then takes
Volume Up and Down instead, and Home goes on like any other key. Each press and
repeat is printed as `VOL 1` or `VOL -1`.

For an enabled receiver profile, `homerelay volume mute` also prints `VOL mute`
once per press. It drops mute repeats and the release. After the first volume
repeat it passes at most one repeat in the same direction every 160 ms.
A change of direction passes immediately. This gives the receiver time to apply the
commands without a backlog after release. A new press goes through immediately.
In ordinary volume mode
Mute still goes to LG.

Started this way it prints `MODE volume` before `READY`. A relay from before the
volume keys does not, and takes Home whatever it is asked, so the server stops
it.

It lets go of the remote:

- when it hears nothing on stdin for 2 seconds (the server sends `P` every
  half second, so a stopped or hung server gives the remote back; after waking
  from Quick Start+ suspend, a jump of more than 1 s in `CLOCK_BOOTTIME` gives
  the server 10 seconds to resume keepalives),
- on `Q`, `SIGTERM` or `SIGINT`,
- on three quick Home presses within 2 seconds, where it takes Home, so the remote can always be
  given back to LG from the remote itself,
- when the kernel reports lost events, or the remote goes away (standby).

Before letting go it lifts any key still down in each sibling. Whatever way it
ends, the kernel drops the grab when the process exits. Before the grab it
checks that both Magic Remote devices have the same capabilities and pointer
axes, and waits until no key is down on either. The IR receiver leaves Power down
after it wakes the TV (a C3, webOS 11.2.0), so after 5 seconds Power alone on
`LGE RCU` no longer holds it back.

Where the standard IR remote (`LGE RCU`) and `LGE Simple Premium` are also
present, `homerelay` holds `LGE RCU` the same way and writes every event except
Home into `LGE Simple Premium`, which the compositor reads from boot. For the
few IR keys `LGE Simple Premium` lacks (mostly teletext, service keys, `QMENU`,
`FLASHBACK` and `PIP`), `homerelay` drops the grab on `LGE RCU` and writes the
press back into it so the compositor receives it directly, then takes the grab
back on key-up (or after 5 seconds). If either IR device is missing or busy,
only the Magic Remote is relayed.

## Building

A static 32-bit ARM binary with no TV library to match, so one build runs on
every webOS version. It is committed as `server/bin/homerelay`, so that the package,
`server/deploy.sh` and updates from the dashboard all include it. Build and commit it
again after a change here:

```
pip install ziglang==0.14.1
native/homerelay/build.py [output]    # default server/bin/homerelay
native/homerelay/build.py --check     # this and native/standin are what their sources build; run by CI
native/homerelay/build.py --test      # the filter test, with the host's cc
```

## Credit

Adapted from the relay of [Home Helper](https://github.com/TheoGal/lg-homehelper)
(MIT, see `LICENSE-HomeHelper`), which a 60UJ6519-ZA on webOS 3.9.3 ran with
Glasshouse first. Home Helper's state files, start tokens and button learning
are left out.
