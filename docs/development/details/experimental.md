---
search:
  exclude: true
---

# Experimental features in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Experimental features](../../experimental.md).

## Overview

Five features are experimental and off by default, turned on under **Server** → **Advanced** → **Experimental features**: each can leave a TV needing a restart when it goes wrong. Another, [60 frames a second behind the radio](#60-frames-a-second-behind-the-radio), is set in a file. [Faster communication with the TV](#faster-communication-with-the-tv-palmbus) is on by default on the webOS versions it has been tried on. Glasshouse Home, its launchers and the overlay bars are not among them: they are offered on every webOS version they can work on, with a warning where no one has reported them working yet; see [Features by webOS version](../../features-by-version.md).

## Hiding home screen system apps

Hides built-in LG apps, such as Gallery, Music and Sports, from the Home screen ribbon. Once it is turned on, the apps to hide are chosen on the **Home** tab. It is experimental on webOS 2 to 9; webOS 11 hides launch points directly without the experimental switch.

## Custom screen savers on webOS 12 and later

Replaces LG's screen saver with one of the dashboard's own, chosen on the **Screensaver** tab. It is experimental only on webOS 12 and later, where it has not been tried, and where the Screensaver tab itself also has the switch, above the list. On webOS 11 and earlier (including webOS 2, tried on a 49UF850V on webOS 2.2.3), custom screen savers work without turning anything on.

On webOS 10 and 11 they were experimental too, until TVs had run them. Switching to one there no longer restarts the app manager: since 0.98.1 it rereads the screen saver app alone, which held through switching, standby and restarts on a C5 (webOS 10.3.1), a C2 (webOS 10.3) and, from 0.102.2, a G3 (webOS 11.2) ([#768](https://github.com/rorygallagher2024/glasshouse/issues/768)). If the app manager does not take the switch that way, the switch is undone and LG's screen saver kept, rather than the app manager restarted; at start-up, likewise. Glasshouse never restarts the app manager for a screen saver.

## Home screen layout on webOS 10 and 11

Switches off parts of LG's Home screen, chosen on the **Home** tab under **Home screen layout**, which also has the switch, with its warning. On webOS 9 it works without turning anything on. It is not offered on other versions.

The Flutter home app keeps its layout on the TV's read-only system and looks nowhere else for it, so Glasshouse lays its own over LG's with an overlay mount and restarts the home app to read it. The mount does not survive a restart of the TV, so it is put back when Glasshouse starts, and LG's Home screen can show for a moment before that. It has been tried through Glasshouse on a C2 with webOS 10.3.1, on an OLED65C45LA with webOS 11.2.0, and on a few other webOS 10 TVs outside it. **Put back LG's Home screen**, or switching it off, takes the overlay away and brings LG's Home screen back. It does not restart the app manager, so the problem below does not apply to it.

## Full remote keys on webOS 11

Off by default (`allowNativeKeyFilter: false` in `config.json`), offered when `libglasshouse-keys.so` is installed on a webOS 11 TV that uses native key filters (and neither the webOS 2 relay nor JavaScript filters are in use). It is not carried in backups.

When enabled, Glasshouse stages a content-hashed copy of `libglasshouse-keys.so` at index 0 of `com.webos.surfacemanager.keyFiltersCpp` and stores its binary key list and `AF_UNIX` socket inside `/run/tvweb/keyfilter` (directory mode `0700`, `config.bin` and `keys-<pid>.sock` mode `0600`). The plugin opens `config.bin` with `O_NOFOLLOW | O_CLOEXEC`, validates that `sock_path` stays directly inside `/run/tvweb/keyfilter/`, sends each matched 16-byte event, and waits up to 100 ms (`SYS_poll`) for a 1-byte acknowledgement (`'A'` for normal events, `'H'` for release-tracked presses so the socket stays open for the matching release). Orphan releases for release-tracked keys receive `'N'` and are ignored. If a held socket closes before a valid release arrives, pending hold timers are cancelled (and `hold_stop` is emitted if a Home Assistant hold already started); hold callbacks defer one loop turn (`setImmediate`) so queued EOF/`EPIPE` cancels the hold before it fires. After a `SYS_poll` timeout, the plugin skips the server for 3 s (`CLOCK_MONOTONIC`) and closes held sockets so a stuck server does not stall the compositor on every event. A timeout, `'N'`, EOF, error, or closed listener fails open (`NextPolicy`) so LG handles the press, and a stale write that fails with `EPIPE` is not dispatched.

If `lib/guidepatch.js` bind-mounts or its channel override file are still active when the native key filter is enabled, Glasshouse removes them after installing the plugin so fail-open presses (including Home) go straight to LG's handlers. Unmounting waits while Live TV is in front or an app holds the `VDEC` video decoder (`#2422`), and runs once playback stops or the app is left. On a TV without `guidepatch` mounted, no compositor restart happens.

Switching it off calls `nativeKeyFilter.restore()`, removes the chain entry and runtime files (including any legacy `/tmp/glasshouse-keyfilter.bin`), and falls back to the standard webOS 11 path (re-applying `guidepatch` if any key needs it). `SIGTERM`/`SIGINT` and `tvwebctl stop` also remove `/run/tvweb/keyfilter` and `/tmp/glasshouse-keyfilter.bin`.

## 120 frames a second

Draws pages, menus and screen savers at up to 120 frames a second on a TV that allows it, by changing the memory of the TV's running system. See [120 frames a second](../../120hz.md) for how it works, what was measured, and how to undo it.

## 60 frames a second behind the radio

This has no switch: it is a line in the settings file. Add `"radio60Hz": true` to `/var/lib/tvweb/config.json` and start Glasshouse again.

A TV that last played a 50 Hz channel keeps drawing pages at 50 frames a second, so the wireframe picture behind a radio station can move unevenly. With this on, Glasshouse checks the rate as a station starts. If it is 50, a silent, black clip of under a second plays first, which moves the TV to 60, and the station starts one to two seconds later than it would. At 60 already, nothing is played.

It changes nothing on the TV itself, and does nothing on a TV that doesn't keep the count it reads. The TV stayed at 60 after the clip, through standby too.

Measured with a station's wireframe picture on, on 24 December 2026:

| TV | | At 50 | Moved to 60 |
| :--- | :--- | ---: | ---: |
| OLED65B8SLC (webOS 4.4.3) | Frames a second | 49 | **60** |
| | Processor, whole TV | 35% | 41% |
| | Memory left | 240 MB | 240 MB |
| OLED42C24LA (webOS 9.2.2), with [120 frames a second](../../120hz.md) on | Screen refreshes a second | 100 | **120** |

## Faster communication with the TV (palmbus)

Glasshouse talks to the TV's own services many times a minute, and each time it has started a separate `luna-send` process. With this on, it talks to them through palmbus, the connection LG's own apps use, which starts no process. The server starts faster, uses less CPU and memory, and Home Assistant gets the TV's state sooner.

On an OLED65B8SLC (webOS 4.4.3):
* **Processes:** 5 started in 2 minutes instead of 87, while idle.
* **CPU:** the server's own use fell from 1.65% to 1.1% of a core.
* **Home Assistant:** the full set of entities arrived 6 s after a start instead of 15 s.

Ongoing updates the TV sends still use `luna-send`.

It is on automatically on webOS 2, 4, 5, 6, 7, 9, 10 and 11, where it has been tried, and off by default elsewhere. Where LG's binding is missing or cannot be opened, as on a 55QNED72B6B (webOS 11), Glasshouse uses `luna-send` whatever the switch says. On untried versions (or on a TV where it switched itself off or was disabled in `config.json`), its switch, **Faster, lighter communication with the TV**, appears under **Server** → **Advanced** → **Experimental features**, with **Use the default** to go back to what the TV's webOS version gets, and links to report that it works or that something went wrong. It can also be set as `"lunaViaPalmbus": true` or `false` in `/var/lib/tvweb/config.json`.

LG refuses some calls to palmbus that it answers for `luna-send`, and leaves others unanswered. Glasshouse sends these through `luna-send` from then on:
* **Refused:** checked once with `luna-send`, however LG words the refusal.
* **Answered differently:** a read whose first answer differs in shape from `luna-send`'s.
* **Unanswered:** a read that goes unanswered three times in a row, or anything else that goes unanswered once.

A busy TV can miss a read it normally answers. After one miss, that read goes through `luna-send` for ten minutes and is then tried through palmbus again. Up to 0.188.2 one miss was enough to move it for good; those reads are tried again after updating.

Each call moved for good is logged (`luna: ... goes through luna-send`) and kept in `/var/lib/tvweb/palmbus.json`, so the next start does the same; deleting that file has them tried again. Only a read is ever made a second time: a key press or a launch that goes unanswered may still have been carried out, so it is not sent again.

It switches itself off for the TV, until the next Glasshouse version or until it is switched on again, when:
* five calls in a row go unanswered;
* the server stops without exiting twice while palmbus is on. Unplugging or restarting the TV is not counted.

LG's binding is native code, and one that crashed or hung the server would otherwise do so at every start.

## Why tile hiding is experimental

To hide an app, the TV's app manager has to read its apps again. At first that always meant restarting it, and on some TVs the restart was followed by a black picture or lost sound that only a full reboot cleared ([#366](https://github.com/rorygallagher2024/glasshouse/issues/366)):

* On a B8 (webOS 4), live TV and HDMI went black. The TV's kernel log showed its video pipeline crashing and locking up during start-up, at the same moment as the restart, while a source on HDMI was changing its picture mode.
* On webOS 10 and 11, picture, sound to a soundbar over ARC, and HDMI-CEC have been lost, alongside reports of a black screen and stuck picture settings.

It didn't happen on every start-up, or on every TV. What Glasshouse does now depends on the webOS version:

* **webOS 11:** hides and restores built-in tiles directly through `updateLaunchPoint` (`hidden: true`/`false`), with no bind mounts, no app manager restart and no experimental switch.
* **webOS 10:** it isn't offered. The app manager there won't take the change for any app with a tile.
* **webOS 7 to 9:** the app manager rereads the apps without being restarted. If it doesn't take a change, the change is undone. A few webOS 7 TVs, such as an A2 on webOS 7.3.0, have no way to do this: hiding or showing an app there still restarts it, and hidden apps come back at the next full start.
* **webOS 3 to 6:** there is no other way to have it reread them, so it is still restarted when an app is hidden or shown, and once at each full start.

Where it is still restarted, the fault can still happen.

Tile hiding stays experimental until TVs that have shown the fault confirm it is gone. A TV that already hid apps before it became experimental keeps doing so after updating. Glasshouse Home on webOS 7 can restart the app manager when it is switched on or off, where nothing else works. Custom screen savers restart it only on webOS 2; they stay experimental on webOS 12 and later because they have not been tried there.

On webOS 2 hiding needs no restart: the app manager deletes a removable preinstalled app's tile itself, and keeps it deleted across reboots, so hiding is offered there without the switch. Showing an app again restarts the app manager only with the switch on; without it, the app comes back after the TV next restarts. LG's built-in apps can't be hidden on webOS 2; the TV refuses, and the dashboard shows its reason.

If it happens, please add to [#366](https://github.com/rorygallagher2024/glasshouse/issues/366) rather than opening a new issue, with the output of these, run before restarting the TV:

```sh
dmesg | grep -i -E "Unhandled fault|blocked!!|kadp"
luna-send -n 1 -f luna://com.webos.service.videooutput/getStatus '{}'
cat /var/lib/webosbrew/tvweb-boot.log
```
