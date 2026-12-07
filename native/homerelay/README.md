# homerelay: the Magic Remote's Home before LG's ribbon

webOS 2 and 3 have no remote key filters, so every Home press opens LG's
ribbon before Glasshouse Home, which reads the press from the remote alongside
LG's compositor (#1222, #1522). This takes the Magic Remote's Home button
before the compositor sees it.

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

It lets go of the remote:

- when it hears nothing on stdin for 2 seconds (the server sends `P` every
  half second, so a stopped or hung server gives the remote back),
- on `Q`, `SIGTERM` or `SIGINT`,
- on three quick Home presses within 2 seconds, so the remote can always be
  given back to LG from the remote itself,
- when the kernel reports lost events, or the remote goes away (standby).

Before letting go it lifts any key still down in `[1]`. Whatever way it ends,
the kernel drops the grab when the process exits. Before the grab it checks
that both devices have the same capabilities and pointer axes, and waits until
no key is down on either.

The standard IR remote (`LGE RCU`) is not touched, so with it LG's ribbon
still opens first.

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
