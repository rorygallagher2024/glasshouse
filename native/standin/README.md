# standin

Answers a few calls in place of a service of LG's that Glasshouse holds down
(`server/lib/services.js`): LG's updater, `com.webos.service.update`, while
**Stop LG's updater** is on, and LG's voice services,
`com.webos.service.voiceconductor` and `com.webos.service.voiceinput`, while they
are switched off.

## LG's updater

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

## LG's voice services

LG's Settings opens again after its Network page, and then asks both. Left with
no answer to `voiceconductor/getSupportedLanguages` it fails, and stays in front
as an overlay nobody can see that takes every key of the remote. It also waits
up to 10 s for `voiceinput/setting/getActivation` (an OLED48C31LA, webOS 11.2.0).
The hub does not start these services for a call, so the server starts the
stand-ins itself, each with its answers file and the service's name, and they
stay until the service is switched back on:

```
/usr/sbin/voiceconductor /var/lib/tvweb/standin-voiceconductor.conf com.webos.service.voiceconductor
/usr/sbin/voiceinput /var/lib/tvweb/standin-voiceinput.conf com.webos.service.voiceinput
```

The second file is empty: a refusal is all LG's Settings needs there.

## Building

A 32-bit ARM program for the TV's own C library. It opens the TV's Luna and GLib
libraries as it runs, so one build suits every webOS version. It is committed as
`server/bin/standin`. Build and commit it again after a change here:

```
pip install ziglang==0.14.1
native/standin/build.py
```

`native/homerelay/build.py --check`, which CI runs, checks both programs.
