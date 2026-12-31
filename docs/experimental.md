# Experimental features

Most of these are off to begin with. If one goes wrong, the TV may need a restart. Switch them on under **Server → Advanced → Experimental features**.

| Feature | Which TVs |
| :-- | :-- |
| [Faster fullscreen switching](#faster-fullscreen-switching) | Verified O20_DVB_EU builds with firmware 04.64.00 |
| [Hide LG's apps from Home](#hiding-home-screen-system-apps) | webOS 2 to 9 |
| [Screen savers on webOS 12](#custom-screen-savers-on-webos-12-and-later) | webOS 12 and later |
| [Change LG's Home layout](#home-screen-layout-on-webos-10) | webOS 10 and 11 |
| [Full remote keys (webOS 11)](#full-remote-keys-webos-11) | webOS 11, on already |
| [120 frames a second](#120-frames-a-second) | Some 120 Hz TVs |
| [60 frames a second behind the radio](#60-frames-a-second-behind-the-radio) | Any, in the settings file |
| [Faster communication with the TV](#faster-communication-with-the-tv-palmbus) | On already for most |

## Faster fullscreen switching

![Faster fullscreen switching switched off in the web dashboard](screenshots/faster-fullscreen.png)

This shortens the transition for **all fullscreen apps**, including Home.
It starts off. Switching it on takes a few seconds while Glasshouse checks
that the TV is responding. Switch it off to restore LG's timing.

The option only appears on a [verified software build](development/details/tv-changes.md#faster-fullscreen-switching).
It has been tested on one OLED55CX6LA. If anything goes wrong, switch it off and restart the TV.

## Hide LG's apps from Home {#hiding-home-screen-system-apps}

Takes apps such as Gallery, Music and Sports off the Home screen. Choose them on the **Home** tab once it is on.

> [!WARNING]
> On webOS 3 to 6, this restarts part of the TV each time you hide or show an app, and each time the TV starts from cold. On some TVs that left a black picture or no sound until the TV was restarted.

webOS 7 to 9 don't need that restart, apart from a few on webOS 7. webOS 10 doesn't let these apps be hidden, so it isn't offered there. On webOS 2, apps LG lets you remove can be hidden without this switch, and on webOS 11 built-in apps are hidden directly on their launch points without this switch or restarting the app manager.

??? note "If you lose picture or sound"

    Before restarting the TV, run these on it and add what they say to [this issue](https://github.com/rorygallagher2024/glasshouse/issues/366):

    ```sh
    dmesg | grep -i -E "Unhandled fault|blocked!!|kadp"
    luna-send -n 1 -f luna://com.webos.service.videooutput/getStatus '{}'
    cat /var/lib/webosbrew/tvweb-boot.log
    ```

## Screen savers on webOS 12 {#custom-screen-savers-on-webos-12-and-later}

Glasshouse's [screen savers](dashboard/screen-savers.md) haven't been tried on webOS 12. On earlier versions they work without this.

## Change LG's Home layout {#home-screen-layout-on-webos-10}

Switches off parts of LG's Home screen on webOS 10 and 11. Choose them on the **Home** tab, under **Home screen layout**. LG's own layout can show for a moment when the TV starts.

**Put back LG's Home screen** undoes it. On webOS 9 this works without the switch.

## Full remote keys (webOS 11)

![Full remote keys switched on in the web dashboard](screenshots/full-remote-keys.png)

On webOS 11, this is what lets the **Remote** tab change every button. It is on to begin with.

If the remote misbehaves, switch it off. LG handles the buttons again straight away, with no restart:

* Streaming buttons set to open an app, or to do nothing, keep working.
* Your other choices are kept, and come back when you switch it on again. The **Remote** tab's button choices are hidden until then.
* If the Home button opens Glasshouse Bar, it opens LG's Home instead.

## 120 frames a second

Makes menus, pages and screen savers smoother on some 120 Hz TVs. [Read this first](120hz.md).

## 60 frames a second behind the radio

After a 50 Hz channel, a TV can stay at 50, which makes the moving picture behind a radio station uneven. This moves it back to 60 as a station starts. The station starts one or two seconds later.

Add this to `/var/lib/tvweb/config.json` and restart Glasshouse:

```json
"radio60Hz": true
```

??? note "What was measured"

    With the wireframe picture on, on 24 December 2026:

    | TV | | At 50 | Moved to 60 |
    | :--- | :--- | ---: | ---: |
    | OLED65B8SLC (webOS 4.4.3) | Frames a second | 49 | **60** |
    | | Processor, whole TV | 35% | 41% |
    | | Memory left | 240 MB | 240 MB |
    | OLED42C24LA (webOS 9.2.2), with 120 frames a second on | Screen refreshes a second | 100 | **120** |

## Faster communication with the TV {#faster-communication-with-the-tv-palmbus}

A quicker way for Glasshouse to talk to the TV, called palmbus. It is **on already** on webOS 2, 4, 5, 6, 7, 9, 10 and 11.

On a B8, Glasshouse's own processor use fell by a third, and Home Assistant got its readings 6 seconds after a start in place of 15.

You see the switch only on a version where it hasn't been tried, or if it switched itself off. It does that when it stops working, and Glasshouse carries on the old way.

[Experimental features in detail](development/details/experimental.md) covers how each one works.
