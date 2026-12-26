# Inputs

Change what the remote's **Input** button opens, how your inputs look, and what shows when nothing is connected.

## Glasshouse Input bar

A row of your inputs over the picture. Under **When you press Input on the remote**, choose **Glasshouse Input bar** in place of LG's list.

![Glasshouse Input bar along the bottom of the picture: Live TV, Apple TV in focus with a green dot under it, PlayStation 5, Laptop and AirPlay](../screenshots/inputs-bar.jpg)

Press **Input** again to step along, or use **Left** and **Right**. The TV switches a second after your last press, or at once with **OK**.

| Setting | What it does |
| :-- | :-- |
| **Switch only on OK** | Moving along the bar never switches by itself |
| **Press again to close** | A second press of **Input** closes the bar |
| **Back to previous app or input** | Adds a shortcut to what you were watching before |

All three are off to begin with. The bar's colours are on the [Appearance tab](appearance.md), and you can open it with [any other button](remote.md#remote-keys).

![The Input bar with Back to YouTube selected and Apple TV on HDMI 2 marked as the current input](../screenshots/inputs-bar-previous.png)

With six inputs or more, the bar uses two rows.

??? note "Which TVs have it"

    It works on webOS 4 to 10. On webOS 11 it is offered on an OLED48C31LA with firmware 44.00.92, an OLED65C35LA with 43.21.71, an OLED65G33LA with 43.21.71 and an OLED65C45LA with 43.21.96. Choosing it there restarts the TV's screen, which takes about 35 seconds, and this happens again each time the TV starts.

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

## No Signal screen

Choose what shows on an input with nothing playing. Tried on a B8 (webOS 4.4.3) and a C2 (webOS 9.2.2), and offered only on TVs where it can work.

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

* **Hide the input launch banner** stops it from showing. For TVs such as those on webOS 9.
* **Close the input banner at once** closes it after two seconds. Tried on a C6 with webOS 11.1.

You see this section only where one of them works.

## If this tab is empty

On webOS 11, or on TVs without the Input bar, there may be nothing to change here while **LG Home** is in use. Choosing a [Glasshouse launcher](launchers.md) brings back **Your inputs**.
