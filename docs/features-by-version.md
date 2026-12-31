# Features by webOS version

What works on which TV. The dashboard already leaves out what a TV cannot do, so use this to see what to expect before installing, or why something is missing.

The version is the one the TV reports, shown on the dashboard's Metrics tab. LG sells some of the same versions under a year: webOS 7 to 11 are webOS 22 to 26. [The full list](tested-tvs.md#webos-version-numbers) has the model years.

| | Meaning |
| :-: | :-- |
| ✅ | Works |
| ⚠️ | Works with a limit, or is experimental: see the notes under the table |
| **?** | Offered, but nobody has confirmed it yet |
| ➖ | Not available |

## Home screens and bars

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Glasshouse Home](dashboard/home/index.md) | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ |
| [Glasshouse Minimal and other launchers](dashboard/launchers.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ |
| [Glasshouse Bar](dashboard/launchers.md#glasshouse-bar) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ |
| [Input bar](dashboard/inputs.md#glasshouse-input-bar) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ⚠️ |
| [Glasshouse Settings](dashboard/settings-panel.md) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ⚠️ |
| [Animations](dashboard/appearance.md) for the bars and Glasshouse Settings | ➖ | ➖ | ✅ | ✅ | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ |
| [LG's notifications](dashboard/appearance.md) in Glasshouse's look | ➖ | ➖ | ➖ | **?** | **?** | **?** | **?** | ✅ | **?** | ➖ |
| [Hide apps from LG's Home](dashboard/home/lg-home.md#hide-home-screen-system-apps) | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ➖ | ✅ |
| [Switch off parts of LG's Home](dashboard/home/lg-home.md#home-screen-layout) | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | ⚠️ | ⚠️ |

* **Glasshouse Home on webOS 2** can be slow. Glasshouse Bar and Glasshouse Minimal are quicker.
* **On webOS 8**, Glasshouse Home and other full-screen launchers open as a separate app from version 8.4. This behaviour is still unconfirmed on a TV running 8.4.
* **The bars on webOS 2** open from the Magic Remote only: Glasshouse Bar from Home, and the others from a [button you choose](dashboard/remote.md#webos-2). A standard remote's buttons stay as LG has them.
* **On webOS 11**, replacing the Home, Input or Settings button depends on the [TV and firmware](#why-some-versions-are-not-offered).
* **Hiding apps from LG's Home** is [experimental](experimental.md#hiding-home-screen-system-apps) on webOS 3 to 9 and isn't offered on webOS 10. On webOS 2 it needs no switch, but only store apps such as Netflix can be hidden. On webOS 11 it updates each launch point's hidden flag directly without the experimental switch or restarting the app manager.
* **Switching off parts of LG's Home** is [experimental](experimental.md#home-screen-layout-on-webos-10) on webOS 10 and 11.

## Remote

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Control from a phone or computer](dashboard/control.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Change what buttons do](dashboard/remote.md#remote-keys) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ⚠️ |
| [A second action on a held button](dashboard/remote.md#hold) | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ⚠️ |
| [App switcher on a button](dashboard/remote.md#app-switcher) | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ➖ |

* **webOS 2:** the Magic Remote's buttons only, and [some of them](dashboard/remote.md#webos-2).
* **webOS 11:** fewer buttons can be changed, and which ones depends on the TV. Only the number keys and the **?** button can have a second action.

## TV and radio

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [IPTV and internet radio](dashboard/iptv/index.md) | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [The TV's own channels in the guide](dashboard/iptv/index.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ➖ |

* **IPTV on webOS 2:** most channels and stations play. A radio station that isn't an HLS stream may not, where its server refuses the TV's old encryption.

## Picture and screen

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Screen savers](dashboard/screen-savers.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [3D screen savers](dashboard/screen-savers.md) (Pelagia, Fireworks, Tesseract) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [Refresh rate over games](dashboard/game.md) | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ➖ |
| [Ambient Light with PicCap](piccap.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | **?** | **?** | **?** |

* Screen savers are [experimental](experimental.md#custom-screen-savers-on-webos-12-and-later) from webOS 12, where nobody has tried them.

## Smart home, privacy and power

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [The TV in Home Assistant](HOME-ASSISTANT.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Tracking and ads switched off](dashboard/privacy.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Stay connected when off](dashboard/advanced.md) | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | **?** | ✅ | ✅ | ✅ |

* **Stay connected when off** needs a TV with LG's Always-on setting.
* **webOS 2 and 3** show still pictures from a Home Assistant camera instead of video.

## The model matters too

Some things depend on the TV's hardware or firmware more than its webOS version, so they have no row here:

* **Readings on the Metrics and Audio tabs.** Older TVs report less. The chip's temperature, for example, is missing on several webOS 2 and 3 TVs.
* **OLED Care, HDMI and VRR settings.** They appear where the panel and the inputs have them.
* **[No Signal screens](dashboard/inputs.md#no-signal-screen), Home Assistant voice and USB power.** They are offered where Glasshouse finds the parts of the TV they need.

[Tested TVs](tested-tvs.md) lists the models people have tried.

## Why some versions are not offered

The bars open from the remote's Home, Input or Settings button, and LG handles those buttons differently from version to version.

* **webOS 2 and 3** have no setting for which app a button opens. Glasshouse reads the Home button itself there, which is enough for Glasshouse Home, and for Glasshouse Bar on webOS 2. On webOS 2 it can [take other Magic Remote buttons](dashboard/remote.md#webos-2) the same way, for the other bars. The Bar may work on webOS 3 too, but nobody has tried it.
* **webOS 4 to 10** have that setting, so all the bars are offered.
* **webOS 11** handles these buttons in LG’s own programs. The table shows which buttons Glasshouse can replace on each known build. Even where **Input** opens LG’s list, [other buttons can open the Input bar](dashboard/inputs.md#glasshouse-input-bar).

| TV | Firmware | Glasshouse Bar | Input bar | Glasshouse Settings | IPTV guide on the Guide button |
| :-- | :-- | :-: | :-: | :-: | :-: |
| OLED48C31LA | 44.00.92 | ✅ | ✅ | ✅ | ✅ |
| OLED65C35LA | 43.21.71 | ➖ | ✅ | ✅ | ✅ |
| OLED65G33LA | 43.21.71 | ✅ | ✅ | ➖ | ✅ |
| OLED65C45LA | 43.21.96 | ✅ | ✅ | ✅ | ✅ |
| LG C2 | 11.2.0-3704 | ➖ | ✅ | ➖ | ✅ |

Want to try one of these on your TV? [Open an issue](https://github.com/rorygallagher2024/glasshouse/issues/new), or see [how to test on a real TV](CONTRIBUTING.md#testing-on-a-real-tv).

??? note "Default support by webOS version"

    These are the defaults before Glasshouse checks the firmware. On webOS 11, the table above lists exceptions for the **Home**, **Input** and **Settings** buttons.

    Where nobody has reported a feature working, the dashboard still offers it with a warning and a link to report how it went.

    | Feature | Reported working | Offered, with a warning | Not offered |
    | :------ | :--------------- | :---------------------- | :---------- |
    | Glasshouse Home, Minimal and custom launchers | 2, 3, 4, 5, 6, 7, 9, 10, 11 | 1 and earlier, 8, 12 and later | None |
    | Glasshouse Bar | 2, 4, 5, 6, 7, 9, 10 | 8 | 1, 3, 11 and later (except listed Home buttons) |
    | The input bar and Glasshouse Settings | 4, 5, 6, 7, 9, 10 | 8 | 3 and earlier (except [Magic Remote buttons](dashboard/remote.md#webos-2) on webOS 2), 11 and later (except listed Input and Settings buttons) |
    | Faster communication with the TV (palmbus) | 2, 4, 5, 6, 7, 9, 10, 11 | 1 and earlier, 3, 8, 12 and later | None |
    | Closing LG's input apps when not in use | 4 | 3 and earlier, 5 and later | None |

    [Faster communication with the TV](experimental.md#faster-communication-with-the-tv-palmbus) is switched on by itself where it is reported working. [Closing LG's input apps](dashboard/apps.md#close-lgs-input-apps-when-not-in-use) is only offered where the TV does not load them again by itself.

??? note "How the Home button is read on webOS 2 and 3"

    * A small program holds the remote's input device and passes every other button on to LG, so Home opens Glasshouse straight away. It covers the Magic Remote, and the standard remote where the TV has a device called `LGE Simple Premium`. Without one, LG's Home shows for about a second first.
    * Holding Home still opens LG's Home. Three quick presses give the remotes back to LG for a while.
    * It was tried on a 60UJ6519-ZA (webOS 3.9.3, [#1222](https://github.com/rorygallagher2024/glasshouse/issues/1222)) and a 55EG910V (webOS 2.2.3). The program is adapted from [Home Helper](https://github.com/TheoGal/lg-homehelper).

    More in TV research: [webOS 3](development/tv-research/remote-and-keys.md#no-remote-key-filters-on-webos-3-60uj6519-za-webos-393) and [webOS 2](development/tv-research/platform-and-webos.md#what-works-on-webos-223-55eg910v-zb-firmware-040675).

??? note "How the buttons are changed on webOS 11"

    * LG's handling of the buttons is compiled into two of its libraries. Glasshouse changes a few bytes in a copy and mounts it over the original, only where it recognises the exact file.
    * Glasshouse Home needs none of this, because it takes the place of LG's Home app itself.

    More in TV research: [what a C5 showed](development/tv-research/remote-and-keys.md#native-key-filters-c5-webos-1120) and [how the buttons were changed](development/tv-research/remote-and-keys.md#the-input-keys-launch-native-key-filters-oled48c31la-webos-1120-firmware-440092).
