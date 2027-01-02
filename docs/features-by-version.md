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
| [Glasshouse Bar](dashboard/launchers.md#glasshouse-bar) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Home button opens Glasshouse Bar](dashboard/home/startup.md), with Glasshouse Home on | ➖ | ➖ | ✅ | **?** | **?** | **?** | **?** | ✅ | ✅ | ✅ |
| [Start on Glasshouse Home](dashboard/home/startup.md) or [Glasshouse IPTV](dashboard/iptv/index.md) | ➖ | ➖ | ⚠️ | **?** | ⚠️ | **?** | **?** | ⚠️ | **?** | ⚠️ |
| [Hide LG's Home](dashboard/home/startup.md) | ➖ | ➖ | ➖ | ➖ | ➖ | **?** | **?** | ✅ | **?** | ✅ |
| [Input bar](dashboard/inputs.md#glasshouse-input-bar) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [Glasshouse Settings](dashboard/settings-panel.md) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [Animations](dashboard/appearance.md) for the bars and Glasshouse Settings | ➖ | ➖ | ✅ | ✅ | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ |
| [LG's notifications](dashboard/appearance.md) in Glasshouse's look | ➖ | ➖ | ➖ | **?** | **?** | **?** | **?** | ✅ | **?** | ➖ |
| [Hide apps from LG's Home](dashboard/home/lg-home.md#hide-home-screen-system-apps) | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ➖ | ✅ |
| [Switch off parts of LG's Home](dashboard/home/lg-home.md#home-screen-layout) | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | ⚠️ | ⚠️ |

* **Glasshouse Home on webOS 2** can be slow. Glasshouse Bar and Glasshouse Minimal are quicker.
* **On webOS 8**, Glasshouse Home and other full-screen launchers open as a separate app from version 8.4. This behaviour is still unconfirmed on a TV running 8.4.
* **Starting on Glasshouse Home or Glasshouse IPTV** is experimental. It uses an input of its own, which Glasshouse only adds from webOS 4.
* **Hiding LG's Home** needs Glasshouse Home to take its place. On webOS 2 to 6, on webOS 8 from 8.4, and on some lower-cost webOS 7 and 10 TVs, the two sit side by side instead.
* **Live preview** has sound from webOS 4. **Preview in the tile** and **Keep the preview on** need webOS 5.
* **The bars on webOS 2** open from the Magic Remote only: Glasshouse Bar from Home, and the others from a [button you choose](dashboard/remote.md#webos-2). A standard remote's buttons stay as LG has them.
* **Animations** are offered only where they ran smoothly. They were choppy on webOS 9.
* **LG's notifications** have no style to change on webOS 4, and on webOS 11 Glasshouse can't reach them.
* **Hiding apps from LG's Home** is [experimental](experimental.md#hiding-home-screen-system-apps) on webOS 3 to 9. webOS 10 refuses to hide them, so it isn't offered there. On webOS 2 it needs no switch, but only store apps such as Netflix can be hidden. On webOS 11 it updates each launch point's hidden flag directly without the experimental switch or restarting the app manager.
* **Switching off parts of LG's Home** is [experimental](experimental.md#home-screen-layout-on-webos-10) on webOS 10 and 11. Earlier versions of LG's Home are built differently.

## Remote

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Control from a phone or computer](dashboard/control.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Change what buttons do](dashboard/remote.md#remote-keys) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [A second action on a held button](dashboard/remote.md#hold) | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [App switcher on a button](dashboard/remote.md#app-switcher) | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |

* **webOS 2:** the Magic Remote's buttons only, and [some of them](dashboard/remote.md#webos-2).
* **webOS 3** has no way for Glasshouse to change the buttons.
* **Sending a button to Home Assistant**, and changing a USB keyboard's F1 to F12, need webOS 4 or later.
* **LG signal info** on a button works on webOS 4 to 10.

## TV and radio

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [IPTV and internet radio](dashboard/iptv/index.md) | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [The TV's own channels in the guide](dashboard/iptv/index.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ➖ |

* **IPTV on webOS 2:** most channels and stations play. A radio station that isn't an HLS stream may not, where its server refuses the TV's old encryption.
* **The TV's own channels** are the ones it has tuned from an aerial, cable or satellite dish. They aren't offered on webOS 2 or 11, where reading the TV's channel list hasn't been tried. Channels from a playlist, Xtream or HDHomeRun can still be added there.

## Picture and screen

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Screen savers](dashboard/screen-savers.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [3D screen savers](dashboard/screen-savers.md) (Pelagia, Fireworks, Tesseract) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ✅ |
| [Video screen saver](dashboard/screen-savers.md) | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | ✅ |
| [Refresh rate over games](dashboard/game.md) | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ➖ |
| [Ambient Light with PicCap](piccap.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | **?** | **?** | **?** | **?** |

* **3D screen savers** need graphics that webOS 2 doesn't have.
* **Refresh rate over games** is drawn with LG's volume bar, which Glasshouse can't change on webOS 4 or 11.
* **PicCap** made a webOS 2 TV restart, so Glasshouse doesn't start it there.
* Screen savers are [experimental](experimental.md#custom-screen-savers-on-webos-12-and-later) from webOS 12, where nobody has tried them.

## Sound

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Volume display](dashboard/appearance.md#volume): a dial, slim bar or pill | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ | **?** | ✅ | ✅ | ⚠️ |
| [Volume buttons on a receiver](dashboard/audio.md#show-the-sound-systems-volume), with its add-on | ➖ | ➖ | ➖ | ⚠️ | **?** | **?** | **?** | **?** | **?** | **?** |

* **Volume display on webOS 11** has its own set of looks, for the TV speakers and a sound system on HDMI ARC. LG's bar stays for Bluetooth, headphones and optical.
* **On webOS 4** LG's volume bar can't be changed, but the dashboard still shows a sound system's level.
* **The receiver add-on** is experimental, and its volume buttons have been tried on webOS 5.

## Smart home, privacy and power

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [The TV in Home Assistant](HOME-ASSISTANT.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Home Assistant voice](ha/voice.md) on the remote's microphone | ➖ | ➖ | ✅ | **?** | **?** | **?** | **?** | ✅ | **?** | ✅ |
| [Tracking and ads switched off](dashboard/privacy.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Stay connected when off](dashboard/advanced.md) | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | **?** | ✅ | ✅ | ✅ |

* **Stay connected when off** needs a TV with LG's Always-on setting, which came with webOS 7.
* **Home Assistant voice** is hidden where Glasshouse can't read the remote's microphone. On webOS 11 it works from the microphone button only.
* **Some Home Assistant sensors** depend on the version. **Sound Format** isn't available on webOS 4, and **Magic Remote Battery** is on webOS 4, 9, 10 and 11 only.
* **webOS 2 and 3** show still pictures from a Home Assistant camera instead of video.

## The model matters too

Some things depend on the TV's hardware or firmware more than its webOS version, so they have no row here:

* **Readings on the Metrics and Audio tabs.** Older TVs report less. The chip's temperature, for example, is missing on several webOS 2 and 3 TVs.
* **OLED Care, HDMI and VRR settings.** They appear where the panel and the inputs have them.
* **[No Signal screens](dashboard/inputs.md#no-signal-screen), the [switch-off picture](dashboard/appearance.md#switching-on-and-off) and USB power.** They are offered where Glasshouse finds the parts of the TV they need.

[Tested TVs](tested-tvs.md) lists the models people have tried.

## Why some versions are not offered

The bars open from the remote's Home, Input or Settings button, and LG handles those buttons differently from version to version.

* **webOS 2 and 3** have no setting for which app a button opens. Glasshouse reads the Home button itself there, which is enough for Glasshouse Home, and for Glasshouse Bar on webOS 2. On webOS 2 it can [take other Magic Remote buttons](dashboard/remote.md#webos-2) the same way, for the other bars. The Bar may work on webOS 3 too, but nobody has tried it.
* **webOS 4 to 11** support the bars directly. On webOS 11 Glasshouse uses its native key filter plugin (`libglasshouse-keys.so`).

Want to try one of these on your TV? [Open an issue](https://github.com/rorygallagher2024/glasshouse/issues/new), or see [how to test on a real TV](CONTRIBUTING.md#testing-on-a-real-tv).

??? note "Default support by webOS version"

    Where nobody has reported a feature working, the dashboard still offers it with a warning and a link to report how it went.

    | Feature | Reported working | Offered, with a warning | Not offered |
    | :------ | :--------------- | :---------------------- | :---------- |
    | Glasshouse Home, Minimal and custom launchers | 2, 3, 4, 5, 6, 7, 9, 10, 11 | 1 and earlier, 8, 12 and later | None |
    | Glasshouse Bar | 2, 4, 5, 6, 7, 9, 10, 11 | 8, 12 and later | 1, 3 |
    | The input bar and Glasshouse Settings | 4, 5, 6, 7, 9, 10, 11 | 8, 12 and later | 3 and earlier (except [Magic Remote buttons](dashboard/remote.md#webos-2) on webOS 2) |
    | Faster communication with the TV (palmbus) | 2, 4, 5, 6, 7, 9, 10, 11 | 1 and earlier, 3, 8, 12 and later | None |
    | Closing LG's input apps when not in use | 4 | 3 and earlier, 5 and later | None |

    [Faster communication with the TV](experimental.md#faster-communication-with-the-tv-palmbus) is switched on by itself where it is reported working. [Closing LG's input apps](dashboard/apps.md#close-lgs-input-apps-when-not-in-use) is only offered where the TV does not load them again by itself.

??? note "How the Home button is read on webOS 2 and 3"

    * A small program holds the remote's input device and passes every other button on to LG, so Home opens Glasshouse straight away. It covers the Magic Remote, and the standard remote where the TV has a device called `LGE Simple Premium`. Without one, LG's Home shows for about a second first.
    * Holding Home still opens LG's Home. Three quick presses give the remotes back to LG for a while.
    * It was tried on a 60UJ6519-ZA (webOS 3.9.3, [#1222](https://github.com/rorygallagher2024/glasshouse/issues/1222)) and a 55EG910V (webOS 2.2.3). The program is adapted from [Home Helper](https://github.com/TheoGal/lg-homehelper).

    More in TV research: [webOS 3](development/tv-research/remote-and-keys.md#no-remote-key-filters-on-webos-3-60uj6519-za-webos-393) and [webOS 2](development/tv-research/platform-and-webos.md#what-works-on-webos-223-55eg910v-zb-firmware-040675).

??? note "How the buttons are changed on webOS 11"

    * Glasshouse installs its native Weston key filter plugin (`libglasshouse-keys.so`) at the front of `com.webos.surfacemanager.keyFiltersCpp`. It runs without restarting the compositor, handles presses and holds across remote buttons, and fails open so LG handles any key Glasshouse does not claim or while Glasshouse is stopped.
    * Glasshouse Home needs none of this, because it takes the place of LG's Home app itself.

    More in TV research: [what a C5 showed](development/tv-research/remote-and-keys.md#native-key-filters-c5-webos-1120) and [how the buttons were changed](development/tv-research/remote-and-keys.md#the-input-keys-launch-native-key-filters-oled48c31la-webos-1120-firmware-440092).
