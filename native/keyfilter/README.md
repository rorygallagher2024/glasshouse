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
- `'N'` (`0x4E`), timeout, EOF, error, or any other byte: fail open — close
  the socket and return `2` (`NextPolicy`) so LG's filters handle the press.

If the listener finishes writing `'A'` after the client has already timed out
and closed the socket, `write` fails with `EPIPE` and the server drops the
stale event instead of firing it late. Missing or invalid config, protected
codes (`kf_code_protected` blocks OK, arrows, volume, mute, power, Back, and
cursor events `1198`/`1199`), and connect/send failures also return `2`
(`NextPolicy`).

## Build and test

Needs `ziglang==0.14.1` (used by `scripts/build-ipk.py`) or `clang` with the
ARM backend, plus Python 3:

```sh
python3 native/keyfilter/build.py          # writes dist/libglasshouse-keys.so
python3 native/keyfilter/build.py --test   # host C unit tests + ELF check
```
