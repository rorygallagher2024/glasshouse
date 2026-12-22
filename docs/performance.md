# Performance

How Glasshouse compares with LG's own software, measured on the same TV under the same conditions. Where LG's is quicker, this page says so.

Three TVs are used: an **LG B8** from 2018 (OLED65B8SLC, webOS 4.4.3), an **LG C1** from 2021 (OLED48C14LB, webOS 6.5.3), and an **LG C2** from 2022 (OLED42C24LA, webOS 9.2.2).

## At a glance

| | TV | LG | Glasshouse | |
| --- | --- | ---: | ---: | --- |
| **TV guide: memory while open** | B8 | 69 MB | 23 MB | **A third of the memory** |
| | C2 | 68 MB | 23 MB | **A third of the memory** |
| **TV guide: processor time to open** | B8 | 5.5 s | 3.0 s | **45% less work** |
| | C2 | 3.2 s | 3.3 s | About the same |
| **TV guide: time until programmes show** | C2 | 0.4 to 0.5 s | 1.1 to 1.2 s | LG's is quicker |
| **Home: time to appear / memory** | C1 | 93 ms / 89 MB | 291 ms / 26 MB | LG's is quicker; Glasshouse uses **70% less memory** |
| **Inputs: time to appear** | C1 | 295 to 328 ms | 294 ms | About the same |
| **Settings: time to appear / memory** | C1 | 1.71 s / 47 MB | 0.46 s / 26 MB | **3.7x quicker** (preloaded) and **44% less memory** |

More comparisons will be added here as they are measured on the other TVs.

## TV guide

LG's guide against the [Glasshouse guide](dashboard/iptv.md#the-tvs-own-channels), each opened from Live TV.

* **Memory:** Glasshouse's guide takes about a third of what LG's does. It also closes when you leave it and gives that memory back. LG's was still loaded after it was left.
* **Processor time:** Opening Glasshouse's guide takes the B8 a little over half the work of opening LG's. On the C2 the two are level.
* **Time to appear:** LG's is on screen sooner on the C2, as the TV keeps a started copy of it ready. Glasshouse's starts from nothing each time. On the B8, Glasshouse's shows its programmes in 1.7 s. That TV's screen cannot be captured, so there is no time for LG's to set beside it.
* **Scrolling:** Moving down the list costs about the same in both.

| | TV | LG | Glasshouse |
| --- | --- | ---: | ---: |
| Processor time to open, lowest to highest | B8 | 4.8 to 6.5 s | 2.9 to 3.6 s |
| | C2 | 2.4 to 4.2 s | 2.9 to 3.5 s |
| Processor time for 24 presses of Down | B8 | 5.2 to 5.6 s | 4.7 to 6.9 s |
| | C2 | 4.1 to 4.4 s | 4.3 to 4.4 s |

## Home, Inputs and Settings (C1)

Measured on 22 December 2026 on an LG C1 (OLED48C14LB, webOS 6.5.3, firmware 03.53.45), from the TV's launch request (or physical button click for LG's input picker) to the compositor reporting the window visible (`LSM NL_VSC visible:true`), with each bar in its normal preloaded state:

| Surface | LG (C1) | Glasshouse (C1) | Memory (VmRSS) |
| --- | ---: | ---: | --- |
| **Home** (`com.webos.app.home` vs Glasshouse Bar) | 93 ms (72 to 102 ms) | 291 ms (256 to 690 ms) | 88.9 MB vs 26.5 MB |
| **Inputs** (`com.webos.app.quickinputpicker` vs Input bar) | 295 to 328 ms | 294 ms (256 to 300 ms) | system UI vs 24.3 MB |
| **Settings** (`com.palm.app.settings` vs Glasshouse Settings) | 1,710 ms (1,641 to 1,899 ms) | 463 ms (387 to 570 ms) | 47.2 MB vs 26.5 MB |

* **Home:** LG's native Home app stays resident in memory (~89 MB) and appears in under 0.1 s. Glasshouse Bar runs as a lightweight web overlay (~26 MB), taking about 0.29 s on the C1's Cortex-A55 cores.
* **Inputs:** Glasshouse's Input bar matches LG's native quick input picker at ~0.29 s.
* **Settings:** Glasshouse's Settings panel opens roughly 3.7x faster than LG's Settings app when preloaded (~0.46 s vs 1.71 s) and uses almost half the memory (26.5 MB vs 47.2 MB). Unlike Home bar and Input bar, Settings currently redirects from `file://` to `http://localhost:8080`, which adds ~150 ms warm and 1.5 to 2.1 s if opened before preload settles.

## Glasshouse on its own

These have no figure for LG's software yet, so they are not a comparison.

| | B8 | C2 |
| --- | ---: | ---: |
| Going back to Glasshouse Home, while it is still loaded | 35 ms | 60 ms |
| Opening the settings panel | 47 ms | 31 ms |
| Work in the background while you watch, share of one processor core | 2.0% | 0.8% |

The first two are the time until the TV reports the window on screen, without the remote's own delay.

## Still to compare with LG's

* Home, Inputs and Settings on the B8 and C2
* Changing channel, once Glasshouse plays the TV's own channels itself

## How it was measured

The guide was measured on 22 December 2026, before the release after 0.190.0. Each guide was opened three times, in turn, and the table at the top gives the middle result. Scrolling was measured twice.

* **Processor time** adds up everything that takes part: the guide, the TV's window manager, its listings service, its web browser and Glasshouse's own server, over the 6.5 seconds after the guide is opened. It can be longer than the wait, as the TV has four cores.
* **Memory** is the guide's own process, with its share of anything it shares with others.
* **Time until programmes show** comes from pictures of the C2's screen taken about every 0.16 seconds for LG's guide, over two openings, and from the page itself for Glasshouse's.
* On the B8 both guides listed its 146 satellite channels. On the C2, Glasshouse's opened on internet channels for the processor time, memory and scrolling, and on the TV's five aerial channels for the time until programmes show.

The settings and method behind the rest, and how to repeat them, are in the [performance baseline](development/performance.md) for developers.
