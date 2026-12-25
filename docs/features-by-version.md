# Features by webOS version

What works on which TV. The dashboard already leaves out what a TV cannot do, so use this to see what to expect before installing, or why something is missing.

The version is the one the TV reports, shown on the dashboard's Metrics tab. LG sells some of the same versions under a year: webOS 7 to 11 are webOS 22 to 26. [The full list](tested-tvs.md#webos-version-numbers) has the model years.

| | Meaning |
| :-: | :-- |
| ✅ | Works |
| ⚠️ | Works with a limit, or is experimental: see the notes under the table |
| ❔ | Offered, but nobody has confirmed it yet |
| ➖ | Not available |

## Home screens and bars

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Glasshouse Home](dashboard/home.md) | ⚠️ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ |
| [Glasshouse Minimal and other launchers](dashboard/launchers.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ |
| [Glasshouse Bar](dashboard/launchers.md#glasshouse-bar) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ |
| [Input bar](dashboard/inputs.md#glasshouse-input-bar) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ⚠️ |
| [Glasshouse Settings](dashboard/settings-panel.md) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ⚠️ |
| [Hide apps from LG's Home](dashboard/home.md#hide-home-screen-system-apps) | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ⚠️ |
| [Switch off parts of LG's Home](dashboard/home.md#home-screen-layout) | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | ⚠️ | ➖ |

* **Glasshouse Home on webOS 2** can be slow. Glasshouse Bar and Glasshouse Minimal are quicker.
* **Glasshouse Home and other launchers on webOS 8** did not take the Home button on the TV they were tried on, an OLED77G3PUA (8.4.0). Glasshouse Bar works there.
* **The bars on webOS 2** open from the Magic Remote only: Glasshouse Bar from Home, and the others from a [button you choose](dashboard/remote.md#webos-2). A standard remote's buttons stay as LG has them.
* **The bars on webOS 11** need one of the [firmware versions Glasshouse knows](tested-tvs.md#why-some-versions-are-not-offered).
* **Hiding apps from LG's Home** is [experimental](experimental.md#hiding-home-screen-system-apps) from webOS 3. On webOS 2 it needs no switch, but only store apps such as Netflix can be hidden.
* **Switching off parts of LG's Home** is [experimental](experimental.md#home-screen-layout-on-webos-10) on webOS 10.

## Remote

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Control from a phone or computer](dashboard/control.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Change what buttons do](dashboard/remote.md#remote-keys) | ⚠️ | ➖ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ⚠️ |
| [A second action on a held button](dashboard/remote.md#hold) | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ⚠️ |
| [App switcher on a button](dashboard/remote.md#app-switcher) | ➖ | ➖ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ➖ |

* **webOS 2:** the Magic Remote's buttons only, and [some of them](dashboard/remote.md#webos-2).
* **webOS 11:** fewer buttons can be changed, and which ones depends on the TV. Only the number keys and the **?** button can have a second action.

## TV and radio

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [IPTV and internet radio](dashboard/iptv.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ✅ |
| [The TV's own channels in the guide](dashboard/iptv.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ➖ |

* **IPTV on webOS 2** does not work properly yet. On a 55EG910V, channels were stopped after a few seconds and radio stations did not play.

## Picture and screen

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [Screen savers](dashboard/screen-savers.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ✅ |
| [3D screen savers](dashboard/screen-savers.md) (Pelagia, Fireworks, Tesseract) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ✅ |
| [Refresh rate over games](dashboard/game.md) | ➖ | ➖ | ➖ | ✅ | ✅ | ✅ | ❔ | ✅ | ✅ | ➖ |
| [Ambient Light with PicCap](piccap.md) | ➖ | ✅ | ✅ | ✅ | ✅ | ✅ | ❔ | ❔ | ❔ | ❔ |

* Screen savers are [experimental](experimental.md#custom-screen-savers-on-webos-12-and-later) from webOS 12, where nobody has tried them.

## Smart home, privacy and power

| Feature | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |
| :-- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| [The TV in Home Assistant](HOME-ASSISTANT.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Tracking and ads switched off](dashboard/privacy.md) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [Stay connected when off](dashboard/advanced.md) | ➖ | ➖ | ➖ | ➖ | ➖ | ✅ | ❔ | ✅ | ✅ | ✅ |

* **Stay connected when off** needs a TV with LG's Always-on setting.
* **webOS 2 and 3** show still pictures from a Home Assistant camera instead of video.

## The model matters too

Some things depend on the TV's hardware or firmware more than its webOS version, so they have no row here:

* **Readings on the Metrics and Audio tabs.** Older TVs report less. The chip's temperature, for example, is missing on several webOS 2 and 3 TVs.
* **OLED Care, HDMI and VRR settings.** They appear where the panel and the inputs have them.
* **[No Signal screens](dashboard/inputs.md#no-signal-screen), Home Assistant voice and USB power.** They are offered where Glasshouse finds the parts of the TV they need.

[Tested TVs](tested-tvs.md) lists the models people have confirmed, with notes for each.
