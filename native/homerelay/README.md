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
Glasshouse Home is on, on webOS 2 and 3, where the package has the relay and
the TV has both devices; there is nothing to switch on.

webOS 11 has no JavaScript key filters either. There it takes Volume Up and Down
instead, and leaves Home alone, while a paired Sonos soundbar over ARC is
stepped by `server/lib/sonosvolume.js`: over CEC, one press moves it by two. Each
press and repeat is printed as `VOL 1` or `VOL -1`.

What it takes can be changed as it runs, by a byte on stdin: `H` and `h` for Home
taken or not, `V` and `v` for the volume keys. It prints `MODES home volume`
before `READY`. A relay from before the volume keys prints no `MODES` and takes
Home whatever it is asked, so the server does not run one for the volume keys.
Only the package brings a new relay: `server/deploy.sh` does not copy it.

It lets go of the remote:

- when it hears nothing on stdin for 2 seconds (the server sends `P` every
  half second, so a stopped or hung server gives the remote back; after waking
  from Quick Start+ suspend, a jump of more than 1 s in `CLOCK_BOOTTIME` gives
  the server 10 seconds to resume keepalives),
- on `Q`, `SIGTERM` or `SIGINT`,
- on three quick Home presses within 2 seconds, so the remote can always be
  given back to LG from the remote itself,
- when the kernel reports lost events, or the remote goes away (standby).

Before letting go it lifts any key still down in each sibling. Whatever way it
ends, the kernel drops the grab when the process exits. Before the grab it
checks that both Magic Remote devices have the same capabilities and pointer
axes, and waits until no key is down on either.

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
every webOS version. `scripts/build-ipk.py` builds it into the package as
`bin/homerelay`:

```
pip install ziglang==0.14.1
native/homerelay/build.py [output]    # default dist/homerelay
native/homerelay/build.py --test      # the filter test, with the host's cc
```

## Credit

Adapted from the relay of [Home Helper](https://github.com/TheoGal/lg-homehelper)
(MIT, see `LICENSE-HomeHelper`), which a 60UJ6519-ZA on webOS 3.9.3 ran with
Glasshouse first. Home Helper's state files, start tokens and button learning
are left out.
