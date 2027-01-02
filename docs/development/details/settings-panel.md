---
search:
  exclude: true
---

# Settings panel in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Settings panel](../../dashboard/settings-panel.md).

## Overview

The **Settings panel** tab, `/?tab=settingspanel`, chooses what the remote's Settings key opens: LG's quick settings, or **Glasshouse Settings**, a panel over the picture with the controls you choose.

On webOS 4 to 11 (where Glasshouse's remote key filter can intercept the Settings button) and on webOS 2 with a [Magic Remote](../../dashboard/remote.md#webos-2), **Glasshouse Settings** can replace LG's quick settings strip with a simple panel at the side of the picture. It comes with picture mode, panel brightness, energy saving, reduce blue light (eye comfort), more picture settings, sound out, sleep timer and screen off, plus a button at the bottom to open LG's full Settings app. Hold the remote's Settings button at any time to open LG's Settings directly. Glasshouse Settings can also be assigned to any other button on the [Remote](../../dashboard/remote.md) tab.

**Controls in the panel** sets which controls it shows and in what order. Drag a control by its grip, or use the arrow buttons. **Add a control** lists the others this TV offers for what is on screen now:

- **Picture:** contrast, black level, peak brightness, local dimming, HDR tone mapping, gamma, colour depth, colour temperature, sharpness, TruMotion, OLED Motion and aspect ratio.
- **Audio:** sound mode, Dolby Atmos, digital sound output, automatic volume and AV sync.
- **TV:** LG's signal information, where the TV has it.

A control that does not apply to what is on screen is left out of the panel, and of this list, until it does. It keeps its place. **Reset** goes back to the original controls. The choice is part of a [backup](../../dashboard/server.md).

Left and Right cycle through available choices for **Sound output**.

**More picture settings** opens a **Picture** page in the same panel: the rest of LG's picture settings for what is on screen, by group, changed while you watch. Its sliders move one step at a time, and faster while Left or Right is held. A setting LG does not allow in the current picture mode is dimmed. Back returns to the page before, and **LG Settings** at the end opens LG's own. White balance and colour management are on the dashboard's [Picture tab](../../dashboard/picture.md).

**Bluetooth audio** is under **Sound output** while that is **Bluetooth** or **TV Speaker + Bluetooth**, and only then, so it is not among the controls to choose. The TV is asked for its devices when the page opens, not when the panel does. **OK** connects a paired device or disconnects a connected one. **Find devices** searches for 20 seconds, and **OK** on a device it finds pairs and connects it. LG takes a request before it is done, and reports "connecting" for over 12 seconds of a device that is switched off, so the page reads the list every 2 seconds, for up to 40, until it settles or gives up. Removing a device is on the [Audio tab](../../dashboard/audio.md).

In a game picture mode the panel opens on a [Game page](../../dashboard/game.md#on-the-tv) with the frame rate, on TVs with LG's Game Optimizer.

A name or value too long for its place ends in dots. In the selected row it moves along to its end after a second, rests and comes back, for as long as the row is selected.

The panel's colour and transparency are on the [Appearance tab](../../dashboard/appearance.md).
