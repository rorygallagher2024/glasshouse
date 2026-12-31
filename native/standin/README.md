# standin

Answers a few calls in place of a service of LG's that Glasshouse holds down:
today only LG's updater, `com.webos.service.update`, while **Stop LG's updater**
is on (`server/lib/services.js`).

LG's service hub starts `/usr/sbin/update` whenever something calls it. With a
stub there that only exits, the caller waits and gets nothing: LG's Settings
then shows no Bluetooth devices, and Home Assistant doesn't connect
([#2982](https://github.com/rorygallagher2024/glasshouse/issues/2982)).
`standin` is mounted there instead. It answers the methods listed in
`/var/lib/tvweb/standin-update.conf`, one a line:

```
getExpertMode {"returnValue":true,"expertMode":false}
```

Any other method is refused at once. It does nothing else, and exits when it has
been quiet for up to a minute, unless a caller is subscribed. The hub starts it
again for the next call.

## Building

A 32-bit ARM program for the TV's own C library. It opens the TV's Luna and GLib
libraries as it runs, so one build suits every webOS version. It is committed as
`server/bin/standin`. Build and commit it again after a change here:

```
pip install ziglang==0.14.1
native/standin/build.py
```

`native/homerelay/build.py --check`, which CI runs, checks both programs.
