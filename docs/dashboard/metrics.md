# Metrics

See how the TV is running: temperature, memory, network and how long you watch.

For HDMI and USB, see [Inputs → Connections](inputs.md#connections).

![Metrics Overview with example processor, memory, swap and network readings](../screenshots/metrics-system.png)

| View | What it shows |
| :-- | :-- |
| **Overview** | Live readings, including the picture, sound and remote's battery |
| **[Performance](#performance)** | Processor, memory, network and temperature over time |
| **[Storage](#storage)** | What is filling the TV |
| **[Watch time](#watch-time)** | How long each app and input is used |
| **[TV activity](#tv-activity)** | What happened recently |
| **[System info](#system-info)** | Model, software, hardware and network addresses |

The graphs in **Overview** fill as the dashboard collects readings. They show the last minute of processor, memory and swap usage, plus incoming network traffic. A gap means a reading was unavailable. For longer trends, open **Performance**.

A mostly full swap is normal on these TVs.

## Room light

How bright the room is, from the TV's own sensor. Treat it as a rough guide. The lamp in the drawing shines brighter as the room does.

![Room light: the level in lux, a bar, a word for it and a drawing of a lamp](../screenshots/metrics-room-light.png){ width="380" }

It shows only while **Energy saving** is on **Auto**, and some TVs never report it.

## Refresh rate

How often the screen is refreshing now. A 120 Hz TV often shows 100 on a 50 Hz channel, and 120 on most other things. The screens in the drawing stand closer together as the rate goes up.

![Refresh rate: 100 Hz while a 50 Hz channel plays](../screenshots/metrics-refresh-rate.png){ width="380" }

This isn't a game's frame rate, which is on the [Game tab](game.md).

## Performance

Charts for the last 5 minutes, hour or 24 hours. Point at one to see the readings and what was on screen at the time.

![Performance: the processor over the last five minutes with a bar for each core, then memory, network and temperature](../screenshots/metrics-performance.png)

* Lines down the charts mark a change of app or input.
* An empty outline beside the processor is a core the TV has switched off to save power.
* Below the charts are the programs using the most processor and memory.

The charts start again when Glasshouse restarts.

## Storage

See what is taking up space. Click a block to look inside it.

![Storage: the TV's three writable partitions, then a map of what fills the app partition, mostly LG's preinstalled content](../screenshots/metrics-storage.png)

Some of it is LG's own and can't be removed, such as the shop demo videos. You can remove your own apps on the [Apps tab](apps.md).

## System info

Look here for the model, firmware, panel hours, how much has been written to the TV's flash, network addresses, the Magic Remote's details, and what last switched the TV on.

![System info: this TV, its software and hardware, power, what has switched it on, the network and the Magic Remote](../screenshots/metrics-system-info.png)

[Wake-on-LAN](advanced.md#wake-on-lan) needs the MAC address marked as in use.

**Share compatibility report** previews the model and three versions. Copy them or open the [report form](../install.md#share-a-tv-compatibility-report) to send those details to GitHub and add what you tried. Only submitting the form makes the report public.

![Compatibility report preview with the model, webOS, firmware and Glasshouse versions](../screenshots/metrics-compatibility-report.png)

## TV activity

A list of recent app and input changes, screen savers, and the TV going on and off. It covers the last 24 hours and starts again when Glasshouse restarts.

## Watch time

Choose **Today**, **7 days** or **30 days** to see how long you watched each app and input. Select a bar to see that hour or day. Select it again or choose **All** to return to the whole period.

When there’s enough history, **Previous period** shows the total for the preceding day, week or 30 days.

![Seven days of viewing by app and input, with Screen off and Screen saver listed separately](../screenshots/metrics-watch-time.png)

It is off until you switch it on, on the [Server tab](server.md#viewing-and-privacy). The history stays on the TV for 13 months, and **Clear history** deletes it.

Music with the screen off, and LG's screen saver, are counted separately. Home Assistant gets [watch time sensors](../HOME-ASSISTANT-ENTITIES.md#hardware-remote-system-diagnostics) too.
