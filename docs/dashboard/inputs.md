# Inputs

Change what the remote's **Input** button opens, how your inputs look, and what shows when nothing is connected.

The HDMI overview shows the TV’s sockets in number order, even if you move or hide tiles. A green dot marks the current input. Open **Connections** for signal details.

## Glasshouse Input bar

A row of your inputs over the picture. Under **The Input key opens**, choose **Glasshouse Input bar** in place of LG's list.

![Glasshouse Input bar along the bottom of the picture: Live TV, Apple TV in focus with a green dot under it, PlayStation 5, Laptop and AirPlay](../screenshots/inputs-bar.jpg)

Press **Input** again to step along, or use **Left** and **Right**. The TV switches a second after your last press, or at once with **OK**.

| Setting | What it does |
| :-- | :-- |
| **Switch only on OK** | Moving along the bar never switches by itself |
| **Press again to close** | A second press of **Input** closes the bar |
| **Back to previous app or input** | Adds a shortcut to what you were watching before |

All three are off to begin with. The bar's colours are on the [Appearance tab](appearance.md), and you can open it with [any other button](remote.md#remote-keys).

![The Input bar with Back to YouTube selected and Apple TV on HDMI 2 marked as the current input](../screenshots/inputs-bar-previous.png)

A USB drive has an **Eject** tile beside it. Press **OK** on it, and unplug the drive once it says **Safe to remove**.

![The Input bar with a USB drive called Holiday photos and its Eject tile highlighted](../screenshots/inputs-bar-eject.png)

With six inputs or more, the bar uses two rows.

??? note "Which TVs have it"

    It works on webOS 4 to 10. On webOS 2, it opens from a [Magic Remote button](remote.md#webos-2). On webOS 11, the Input button can open the bar on [specific TV and firmware combinations](../features-by-version.md#why-some-versions-are-not-offered). Choosing it there restarts the TV's screen, which takes about 35 seconds, and this happens again each time the TV starts.

    On any webOS 11 TV, the **AI**, **Alexa** and **Home Hub** buttons can [open the bar](remote.md#webos-11) without that.

## Your inputs

Changes here show on the Input bar, Glasshouse Home and Glasshouse Bar.

![Four input cards on the Inputs tab, each icon with a small pencil; Games console and PC have pictures of their own](../screenshots/inputs-pictures.png)

* **Rename** an input by clicking its name.
* **Change its picture** by clicking its icon.
* **Move** it by dragging, or choose **Last opened** to put what you used last first.
* **Hide** it with **Shown** / **Hidden**.

**Hide inputs with nothing connected** leaves out empty HDMI ports until you plug something in. **Show media servers** adds DLNA servers on your network.

You see this section while a Glasshouse launcher or the Input bar is in use.

## Connections

Choose an HDMI socket to inspect its signal without switching inputs. The green dot stays on the input showing on the TV.

![HDMI 2 selected with a 4K 120 Hz picture, and USB sockets with a drive and a wireless receiver](../screenshots/inputs-connections.png)

For each HDMI device you can see:

* **The mode:** resolution, refresh rate and colour.
* **Bandwidth:** how much of the cable's speed it uses.
* **Features in use:** VRR, ALLM, QMS, Dolby Vision and copy protection.
* **Link health:** errors on the cable, and how long it has been steady.

**Device seen, no signal** means something is plugged in but not sending a picture, such as a console in standby. Older TVs, such as a C9, show only the mode.

USB shows the devices the TV recognises, their speed and how much current they can draw. On supported TVs, **USB power** opens [System → Power](advanced.md#usb-power) to choose which sockets switch off. A light or charger on USB doesn't appear, as it only takes power.

Each USB drive is listed under the sockets with an **Eject** button. Unplug the drive once it says **Safe to remove**.

![A USB drive called Holiday photos under the sockets, with its Eject button](../screenshots/inputs-usb-eject.png)

## No Signal screen

Open **Inputs → No Signal screen** and choose a card. **In use** marks the screen shown when the input loses its signal.

![No Signal gallery with five choices and LG’s screen selected](../screenshots/no-signal-gallery.png)

This option appears on supported TVs, including the B8 (webOS 4.4.3) and C2 (webOS 9.2.2).

| Screen | What you see |
| :-- | :-- |
| **LG's screen** | LG's picture and help text |
| **Just “No Signal”** | The words alone, drifting on black |
| **Disconnected cable** | A small [outline of a socket](../screenshots/no-signal-disconnected.png) on black |
| **Picture frame** | Your pictures from the [Picture frame](screen-savers.md#picture-frame) |
| **A screen saver** | One of Glasshouse's own, such as Starfield or [Pelagia](screen-savers.md#pelagia) |
| **Community** | Screens made by others, on the **Community** sub-tab |

The first change after a restart may wait until no HDMI input is in use. The tab says which one it is waiting for. After that, changes show at once.

[Writing a No Signal screen](../development/WRITING-NOSIGNAL.md) explains how to make one.

## Input banner

When you switch to an HDMI input, LG shows a banner for five seconds. Until it goes, your remote may not control the device.

* **Hide the input launch banner** stops it from showing. For TVs such as those on webOS 9 and 11.
* **Close the input banner at once** closes it after two seconds. Tried on a C6 with webOS 11.1.

You see this section only where one of them works.

## If this tab is empty

On webOS 11, or on TVs without the Input bar, there may be nothing to change here while **LG Home** is in use. Choosing a [Glasshouse launcher](launchers.md) brings back **Your inputs**.
