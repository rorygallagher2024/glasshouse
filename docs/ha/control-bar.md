# Home Assistant control bar

Up to 16 of your devices in a row over what you are watching.

| Default | Transparency on |
| --- | --- |
| ![Floating Home Assistant bar with a lamp selected and its brightness at 70%](../screenshots/ha-bar-floating.jpg) | ![Home Assistant bar with the picture visible through the background](../screenshots/ha-bar-transparent.jpg) |

## Set it up

1. [Connect to Home Assistant](../HOME-ASSISTANT.md#configuring-the-home-assistant-api).
2. On the **Home Assistant** tab, press **Add an entity** and pick your devices. Drag them into order.
3. On the [Remote tab](../dashboard/remote.md), set a button to **Home Assistant bar**. **Open on TV** shows it straight away.

![Home Assistant control bar settings on the Home Assistant tab: adding an entity, Open on TV and Preview, and Button hints on the left, and the five entities on the bar, with their labels and order, on the right](../screenshots/ha-bar-settings.png)

It can show lights, switches, heating, fans, blinds, locks, media players, cameras, scenes, scripts, buttons and sensors. The same devices can be a row on [Glasshouse Home](../dashboard/home/rows.md#home-assistant).

> [!TIP]
> Clear **Control** beside a device to show it without letting anyone change it, such as on a child's TV.

## Use it

| Button | What it does |
| :-- | :-- |
| **Left** and **Right** | Move along the bar |
| **OK** | Switches a device on or off, runs a scene, or opens a camera or sensor |
| **Up** and **Down** | Change brightness, temperature, fan speed or blinds |
| Hold **OK** | Opens everything the device can do, and its last 24 hours |
| **Back** | Closes it |

To have it close by itself, choose a time under **Close automatically** on the Home Assistant tab.

Only devices on the bar can be controlled from it.

??? note "Good to know"

    * Devices are grouped by area only if the token belongs to an administrator.
    * A temperature sensor's card can show humidity too, when the two are named alike, such as `sensor.bedroom_temperature` and `sensor.bedroom_humidity`.
    * A camera opens in a corner, or full screen if you choose that for it. Cameras marked **Stills only** show pictures in place of video. It closes by itself after an hour.
    * **Button hints** shows which remote buttons do what.

The bar's colours are on the [Appearance tab](../dashboard/appearance.md).
