# Native Weston key filter (webOS 11)

Freestanding 32-bit ARM Thumb-2 shared library (`libglasshouse-keys.so`) loaded
live by `/usr/lib/weston/starfish-keyfilters.so` through the configd key
`com.webos.surfacemanager.keyFiltersCpp` without restarting the compositor or
patching LG's libraries.

## ABI (measured on OLED65C45LA, webOS 11.2.0, firmware 43.21.96)

`starfish-keyfilters.so` expects each entry in
`com.webos.surfacemanager.keyFiltersCpp` to name `{ "handler", "file" }`. It
caches `dlopen(file, RTLD_LAZY)` handles by path, calls optional
`void init(StarfishKeyFilterInterface *)`, and calls the handler for each key
event:

- `*(uint32_t *)((uint8_t *)keyEvent + 0x24)` is the Linux evdev key code.
- `*(uint32_t *)((uint8_t *)keyEvent + 0x28)` is the event state (`0` press,
  `1` release, `2` repeat).
- Return value: `0` = `NotAccepted` (skip remaining filters, send to app),
  `1` = `Accepted` (consume), `2` = `NextPolicy` (pass to next LG filter).

## Protocol and safety

`keyfilter.c` uses direct ARM EABI syscalls and has zero `DT_NEEDED` entries
or runtime relocations. On each non-protected key event it opens
`/run/tvweb/keyfilter/config.bin` (`O_RDONLY | O_NOFOLLOW | O_CLOEXEC`, where
`O_NOFOLLOW` is `0x8000` on ARM32 Linux):

- `0..3` `magic` (`0x464B4847`, ASCII `"GHKF"`)
- `4..7` `version` (`1`)
- `8..11` `nonce` (32-bit random per listener session)
- `12..15` `count` (0..64)
- `16..79` `sock_path` (NUL-terminated `AF_UNIX` path inside `/run/tvweb/keyfilter/` with no subdirectories or leading dot)
- `80..` `codes[count]` (`uint32_t` Linux evdev key codes)

Glasshouse keeps `/run/tvweb/keyfilter` mode `0700` (owned by `root`),
`config.bin` mode `0600`, and `keys-<pid>.sock` mode `0600`.

For a matched code, the filter connects non-blocking to `sock_path`
(`SOCK_STREAM`), sends a 16-byte `{ magic, nonce, code, ev }` packet, and
waits up to 100 ms (`SYS_poll`) for a 1-byte acknowledgement:

- `'A'` (`0x41`): accepted — close the socket and return `1` (`Accepted`).
- `'H'` (`0x48`): press accepted for a release-tracked key (hold actions,
  Home Bar hold, Home Assistant, Screen off, Power off) — keep the socket
  open in a small `.bss` table (`KF_MAX_HELD = 8`, evicting the oldest slot if
  full) and return `1` (`Accepted`). Repeats (`ev = 2`) for an active slot with
  the same session nonce return `1` (`Accepted`) directly without opening a new
  socket, and the matching release (`ev = 1`) is sent on that same socket. If a
  held key leaves `config.bin` before its release arrives, the slot is closed.
- `'N'` (`0x4E`), timeout, EOF, error, or any other byte: fail open — close
  the socket and return `2` (`NextPolicy`) so LG's filters handle the press.

The repeats and release of the last accepted press return `1` (`Accepted`)
whatever the answer to them, as LG never saw the press: given the release of
Guide alone, LG opens its own guide.

If a release (`ev = 1`) for a release-tracked key arrives on a fresh socket
(because its press never reached Glasshouse), the server replies `'N'` and
ignores it so LG handles the release for the press it took. When a held
socket closes before receiving a valid release (timeout, server restart,
cooldown, or `EPIPE`), the server cancels its pending hold timer instead of
running the hold action (and sends `hold_stop` if a Home Assistant hold had
already started). On hold timers backed by a held socket, execution is
deferred one event-loop turn (`setImmediate`) so a queued release or EOF
processed on wake cancels the hold before it fires.

After a `SYS_poll` timeout on a press or repeat, the plugin enters a 3 s
cooldown (`KF_COOLDOWN_MS = 3000`, `CLOCK_MONOTONIC`), closes all held sockets,
and returns `2` (`NextPolicy`) immediately on subsequent mapped events so a
stuck server does not stall the compositor for 100 ms on every press and
repeat. A release answered late starts none: the server is often busy just
then with what the press opened. Immediate connect failures (`ECONNREFUSED` /
`ENOENT`) and `'N'` replies do not start a cooldown.

If the listener finishes writing `'A'` or `'H'` after the client has already
timed out and closed the socket, `write` fails with `EPIPE` and the server
drops the stale event instead of firing it late. Missing or invalid config,
protected codes (`kf_code_protected` blocks OK, arrows, volume, mute, power,
Back, and cursor events `1198`/`1199`), and connect/send failures also return
`2` (`NextPolicy`).

## Build and test

Needs `ziglang==0.14.1` (used by `scripts/build-ipk.py`) or `clang` with the
ARM backend, plus Python 3:

```sh
python3 native/keyfilter/build.py          # writes server/bin/libglasshouse-keys.so
python3 native/keyfilter/build.py --check  # verify the committed library
python3 native/keyfilter/build.py --test   # host C unit tests + ELF check
```
