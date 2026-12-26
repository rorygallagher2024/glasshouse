# Metrics

See how the TV is running: temperature, memory, network, what is plugged in, and how long you watch.

![Metrics Overview with example processor, memory, swap and network readings](../screenshots/metrics-system.png)

| View | What it shows |
| :-- | :-- |
| **Overview** | Live readings, including the picture, sound and remote's battery |
| **[Performance](#performance)** | Processor, memory, network and temperature over time |
| **[Storage](#storage)** | What is filling the TV |
| **[Connections](#connections)** | HDMI and USB |
| **[Watch time](#watch-time)** | How long each app and input is used |
| **[TV activity](#tv-activity)** | What happened recently |
| **[System info](#system-info)** | Model, software, hardware and network addresses |

The graphs in **Overview** fill as the dashboard collects readings. They show the last minute of processor, memory and swap usage, plus incoming network traffic. A gap means a reading was unavailable. For longer trends, open **Performance**.

A mostly full swap is normal on these TVs.

## Room light

How bright the room is, from the TV's own sensor. Treat it as a rough guide.

![Room light: the level in lux, a bar and a word for it](../screenshots/metrics-room-light.png){ width="380" }

It shows only while **Energy saving** is on **Auto**, and some TVs never report it.

## Refresh rate

How often the screen is refreshing now. A 120 Hz TV often shows 100 on a 50 Hz channel, and 120 on most other things.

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

## Connections

See what each HDMI input is sending, and what is in the USB sockets.

![Connections: the HDMI ports, a Mac at 4K 120 Hz using 40.1 of the link's 48 Gbps, and the USB sockets with a phone in one and a drive in another](../screenshots/metrics-connections.png)

For each HDMI device you can see:

* **The mode:** resolution, refresh rate and colour.
* **Bandwidth:** how much of the cable's speed it uses.
* **Features in use:** VRR, ALLM, QMS, Dolby Vision and copy protection.
* **Link health:** errors on the cable, and how long it has been steady.

**Device seen, no signal** means something is plugged in but not sending a picture, such as a console in standby. Older TVs, such as a C9, show only the mode.

A light or charger on USB doesn't appear, as it only takes power.

## System info

Look here for the model, firmware, panel hours, network addresses, and what last switched the TV on.

![System info: this TV, its software and hardware, power, what has switched it on, and the network](../screenshots/metrics-system-info.png)

[Wake-on-LAN](advanced.md#wake-on-lan) needs the MAC address marked as in use.

## TV activity

A list of recent app and input changes, screen savers, and the TV going on and off. It covers the last 24 hours and starts again when Glasshouse restarts.

## Watch time

See how long you watch each app and input, by day and over 30 days.

![The Watch time view: today, 7 days and 30 days, a bar for each of the last 14 days coloured by input and app, and the time on each over 30 days, with Screen off and Screen saver apart](../screenshots/metrics-watch-time.png)

It is off until you switch it on, on the [Server tab](server.md#viewing-and-privacy). The history stays on the TV for 13 months, and **Clear history** deletes it.

Music with the screen off, and LG's screen saver, are counted separately. Home Assistant gets [watch time sensors](../HOME-ASSISTANT-ENTITIES.md#hardware-remote-system-diagnostics) too.
