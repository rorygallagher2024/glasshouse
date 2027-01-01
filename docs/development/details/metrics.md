---
search:
  exclude: true
---

# Metrics in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Metrics](../../dashboard/metrics.md).

## Overview

The **Metrics** tab (`/?tab=metrics`) exposes live hardware and software telemetry from the TV, most of which is absent from LG's own settings menus. Its views are split into **Overview** (live telemetry), **[Performance](#performance)** (the processor, memory, network and temperature over time, with the process lists), **[Storage](#storage)** (what fills the TV's storage, and which apps take the most), **[Watch time](#watch-time)** (when enabled), and **[System info](#system-info)** (what the TV is, what it runs, how it has been switched on, and its network addresses).

*System, processor, memory, swap and network readouts on the Metrics tab.*

-   **System & processor**

    ---

    SoC temperature, overall and per-core CPU load, GPU clock, memory, and swap. A mostly full swap is normal on these TVs. The [Performance](#performance) view charts them over time, beside a breakdown of resident memory (with RAM percentage) and the top CPU processes with their PIDs, both colour-coded by usage level.

-   **Network & storage**

    ---

    Wi-Fi signal strength (RSSI), live network throughput, eMMC flash wear (JEDEC health), and free app-partition storage.

-   **Active picture & sound**

    ---

    Source HDR format (SDR, HDR10, HLG, Dolby Vision, or player-led low-latency Dolby Vision), picture preset, OLED light level, raw HDMI signal (`3840x2160 @ 120Hz`), audio output routing, and the active app or friendly input name (`Apple TV (HDMI2)`).

-   **Magic Remote**

    ---

    Battery level (from LG's remote service where it reports a percentage or step, and over Bluetooth on webOS 9, 10 and 11), live Bluetooth status (`Connected` / `Standby`) and signal strength, retained across server restarts. The drawing is the paired remote's body, or a plain one where the model is not known; hover over it for the model. [System info](#system-info) has its firmware and when the battery was last read.

-   **Hardware & firmware**

    ---

    webOS and firmware versions, SoC architecture, OLED cell ID, and TCON firmware where the platform exposes them.

## Room light

How bright the room is, from the light sensor in the TV's bezel: the level in lux, and Dark (under 10), Dim (under 50), Moderate (under 200) or Bright. The TV gives the figure and does not say how it is calibrated, so take it as approximate: good for telling a dark room from a lit one, not for measuring light.

It is shown only while the TV is reading its sensor, and is hidden the rest of the time:

* **Energy saving has to be on Auto.** That is the step that adjusts the picture to the room, and on an OLED65B8SLC (webOS 4.4) the sensor is read on no other. On any other step the TV keeps repeating its last reading, which Glasshouse leaves out. Auto also lets the TV change the screen's brightness, and Glasshouse has found no way to read the sensor without it.
* It appears within about half a minute of choosing Auto, with no restart needed. The TV can take longer after waking from standby.
* Some TVs give no reading at all. An OLED42C24LA (webOS 9.2) gave none with Energy saving on Auto, tried in Game mode.

Home Assistant gets the same figure as [Ambient Light](../../HOME-ASSISTANT-ENTITIES.md), which is `unknown` while the TV is not reading its sensor.

## Refresh rate

How often the screen is being refreshed now, whatever is on it: a channel, an app, an HDMI input, or Glasshouse's own pages. It follows what plays. An OLED42C24LA and an OLED65B8SLC, both 120 Hz TVs, show 100 on a 50 Hz channel and 120 on most other things, and the TV stays at the last rate until something else plays.

The drawing has one screen for every 10 Hz, always over the same depth. Hovering over the box says what the rate means.

It is not the frame rate of a game or the rate an HDMI device sends, which are on [Game](../../dashboard/game.md) and [Inputs → Connections](inputs.md#connections). It is hidden while the screen is off, and on a TV that does not count its refreshes.

## Performance

The **Performance** view (`/?tab=metrics&open=performance`) charts the TV over the last **5 minutes**, **hour** or **24 hours**:

* **Processor:** time spent in apps and in the system, stacked, with time waiting on storage above them in grey. Beside the chart, a bar for each core shows its load now. webOS parks cores it does not need, and a parked core shows as an empty outline rather than a bar at zero.
* **Memory:** memory in use by programs, with the cache the system can give back above it.
* **Network:** download above the middle line and upload below it, on the same scale.
* **Temperature:** the SoC temperature, where the TV has a sensor.
* **What was on screen:** each change of app or input is marked along the processor chart and drawn as a faint line down every chart, so a spike can be matched to what caused it. Time with the TV or its screen off is shaded. The foreground app is also recorded for the TV activity view while Glasshouse runs.
* **Readings:** point at any chart to read the values and the app in front at that moment.

Glasshouse takes a reading every 5 seconds from the start of the server, whether or not a dashboard is open, so the charts are already filled when you open them. The last hour is kept at 5 seconds and the last day at one reading a minute (the average of that minute). Each reading only reads a few system files and asks the TV nothing. The history is kept in memory, never written to the TV's storage, so it begins again when the server restarts.

The process memory and CPU lists below the charts refresh while Performance is open.
When the TV identifies a single app for a **WebAppMgr (renderer)** process,
its name or app ID appears above the process name and number (PID).
Use the PID to match a row to the TV's logs.

*Example readings. The browser engine and the display manager work for multiple apps. Adding their CPU usage to the app on screen would overstate its share.*

If the TV cannot identify the app, the row keeps its process name and PID.
[Download diagnostics](../../dashboard/tools.md) takes a fresh sample, so start the download while the issue is happening.

## Storage

The **Storage** view (`/?tab=metrics&open=storage`) shows what is using the TV's storage:

* **Partitions:** a card for each part of the storage the TV can write to (apps, system data, the settings database, and a USB drive when one is plugged in), with how much is used and free. The bar splits what is used between your apps, what LG puts on every TV, and the system.
* **What is using it:** a map of the selected partition, each block sized by the space it takes and coloured by who put it there. Select a block to look inside it and the path above the map to come back out. Point at a block (or move to it with the keyboard) to see its size, its share of the partition and where it is. LG's own content, such as the store demo videos most TVs carry, is marked as something that cannot be removed.
* **Apps by space used:** every app with its files totalled wherever they are kept: the app itself, its artwork, its sandbox and its saved state. Built-in apps and the ones you installed are marked, and Glasshouse is listed too.

Glasshouse looks through the storage when you open the view, at most every ten minutes, or when you select **Look again**. On a C2 this takes under a second. The view only shows: apps you installed can be removed from the [Apps](../../dashboard/apps.md) tab.

## System info

The **System info** view (`/?tab=metrics&open=info`) shows the TV's details in seven groups. A row appears only when the TV reports its value, so an older TV shows fewer rows, and a group with none is left out.

* **This TV:** model, main board, serial number, built-in storage, how much has been written to it, and memory (with the compressed swap). The serial number stays hidden until you select **Show**.
    * **Written to flash** adds up the count that each of the TV's own partitions keeps. It leaves out LG's firmware updates and any USB drive. The count belongs to the partition's file system, so it would start again if that were made anew. Sizes are counted as in the **Storage** view, 1,024 MB to a GB.
    * **Written a day, on average** divides that by the days since the month the storage chip was made. It is left out where the chip gives no believable date.
    * How worn the flash is, by the chip's own estimate, is **Flash wear** on the **Overview**.
* **Software:** webOS, firmware, Glasshouse, the Homebrew Channel, the Linux kernel, and the Node.js version Glasshouse runs on.
* **Hardware:** processor (with its cores and top clock speed), panel refresh rate, OLED cell, TCON firmware, and panel hours. [OLED Care](../../dashboard/oled-care.md) has the panel's upkeep.
* **Power:** when the TV last started (standby counts as running), what last switched it on and when, and whether Quick Boot, Stay connected when off, Always Ready and Wake-on-LAN are on.
* **Switched on by:** how many times the TV has been switched on each way, such as the remote, HDMI-CEC from another device, the button on the TV, or Wake-on-LAN. Glasshouse counts each power-on once, and keeps the counts on the TV in `/var/lib/tvweb/power-ons.json`. The first counts come from Glasshouse's own log, so they start a few days back.
* **Network:** hostname, IPv4 and IPv6 addresses, the Wi-Fi network and signal, and both MAC addresses, with the one in use marked. A [Wake-on-LAN](../../dashboard/advanced.md#wake-on-lan) packet has to go to the MAC address in use.
* **Magic Remote:** the paired remote's model, firmware, signal strength and battery level, with when the battery was last read.

## TV activity

Open **Metrics → TV activity** to see recent input changes, foreground apps, screensaver starts and ends, and changes to TV power. Timestamps use the browser’s local time. Glasshouse keeps up to 400 recent events from the last 24 hours in the TV’s memory. Restarting Glasshouse clears the timeline.

## Watch time

The **Watch time** view (`/?tab=metrics&open=watch`) shows how long the TV is watched, and on what.

> [!NOTE]
> **Opt-in by default:** Watch time is off until enabled under **Watch time** in the [Server tab](../../dashboard/server.md#glasshouse), as it records which apps and inputs are used.

When enabled, the server tracks how long the screen is on with each app or input in the foreground:

* **What is counted:** Active viewing time per app and input. Time spent with the TV on but the panel blanked (such as listening to music) is recorded separately as **Screen off**, and time spent on LG's screen saver is recorded as **Screen saver**, neither is added to the viewing totals or daily bars.
* **What the view shows:** selecting today, 7 days or 30 days updates the chart and app totals together. Each bar covers one hour today or one day in the longer views. Select a bar to see its breakdown. The chart groups sources outside the top five as **Other**. The previous period appears when the history reaches its first day. An input goes by its name on the [Inputs tab](../../dashboard/inputs.md), with its port, such as **PC (HDMI2)**; renamed, time already counted takes the new name. **Screen off** and **Screen saver** come below. Totals use the viewing browser's local timezone and refresh every 30 seconds while the tab is open.
* **Storage & retention:** History is stored locally on the TV in `/var/lib/tvweb/history` for 13 months. Turning Watch time off keeps existing history without recording new activity; **Clear history** in the Server tab deletes it. Because time is counted while the server runs, an unpowered TV is not counted and a sudden power cut can lose up to the last 10 minutes.
* **Smart home & metrics:** While enabled, Home Assistant receives [three watch-time sensors](../../HOME-ASSISTANT-ENTITIES.md#hardware-remote-system-diagnostics) and Prometheus exposes `glasshouse_watch_seconds_total`.
