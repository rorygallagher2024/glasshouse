# Performance

How Glasshouse compares with LG's own software, measured on the same TV under the same conditions. Where LG's is quicker, this page says so.

Most figures come from three TVs: an **LG B8** from 2018 (OLED65B8SLC, webOS 4.4.3), an **LG C1** from 2021 (OLED48C14LB, webOS 6.5.3), and an **LG C2** from 2022 (OLED42C24LA, webOS 9.2.2). An **LG 55EG910V** (webOS 2.2.3) is used only to see [what Glasshouse costs an older TV](#on-webos-2).

## At a glance

| Metric | TV | LG | Glasshouse | Difference |
| --- | --- | ---: | ---: | --- |
| **TV guide: memory while open** | B8 | 69 MB | 23 MB | <span class="perf-win">67% less memory</span> |
| | C2 | 68 MB | 23 MB | <span class="perf-win">66% less memory</span> |
| **TV guide: processor time to open** | B8 | 5.5 s | 3.0 s | <span class="perf-win">45% less work</span> |
| | C2 | 3.2 s | 3.3 s | <span class="perf-even">About the same</span> |
| **TV guide: time until programmes show** | C2 | 0.4 to 0.5 s | 1.1 to 1.2 s | <span class="perf-loss">2.6x slower</span> |
| **Satellite: time to change channel** | B8 | 2.3 s | 2.4 s | <span class="perf-even">About the same</span> |
| **Home bar: time to appear** | C1 | 93 ms | 291 ms | <span class="perf-loss">3.1x slower</span> |
| | C2 | 98 ms | 27 ms | <span class="perf-win">3.6x faster</span> |
| **Home bar: memory** | C1 | 88.9 MB | 26.5 MB | <span class="perf-win">70% less memory</span> |
| | C2 | 54.8 MB | 32.4 MB | <span class="perf-win">41% less memory</span> |
| **Inputs: time to appear** | B8 | 3.11 s | 57 ms | <span class="perf-win">54x faster</span> |
| | C1 | 312 ms | 294 ms | <span class="perf-even">About the same</span> |
| | C2 | 1.07 s | 24 ms | <span class="perf-win">45x faster</span> |
| **Inputs: memory** | B8 | 48.3 MB | 31.3 MB | <span class="perf-win">35% less memory</span> |
| | C2 | 84.1 MB | 28.7 MB | <span class="perf-win">66% less memory</span> |
| **Settings: time to appear** | B8 | 1.48 s | 49 ms | <span class="perf-win">30x faster</span> |
| | C1 | 1.71 s | 463 ms | <span class="perf-win">3.7x faster</span> |
| | C2 | 1.41 s | 23 ms | <span class="perf-win">61x faster</span> |
| **Settings: memory** | B8 | 57.5 MB | 33.3 MB | <span class="perf-win">42% less memory</span> |
| | C1 | 47.2 MB | 26.5 MB | <span class="perf-win">44% less memory</span> |
| | C2 | 61.3 MB | 31.7 MB | <span class="perf-win">48% less memory</span> |

## Does Glasshouse slow the TV down?

Not noticeably while watching Live TV, on either of the two TVs where this was measured: the B8, and the older and slower 55EG910V. Each was measured with Glasshouse running, and again on LG's software alone.

### On the B8

| | LG's software alone | With Glasshouse |
| --- | ---: | ---: |
| Work in the background during Live TV, share of one of the TV's four processor cores | 22% (20 to 27%) | 24% (22 to 26%) |
| Memory left for apps after five minutes of Live TV | 405 MB (365 to 425 MB) | 417 MB (407 to 424 MB) |
| First opening of LG's own Inputs screen | 1.9 s | 1.9 s |
| First opening of LG's Content Store | 4.7 s | 4.7 s |
| First opening of LG's Settings | 1.9 s | 1.8 s |

The three screens are **LG's own in both columns**: this shows whether the rest of the TV is held up while Glasshouse runs. For Glasshouse's own Inputs and Settings beside LG's, see [Home, Inputs and Settings](#home-inputs-and-settings).

The other way round, LG's content recognition did not slow the B8 either: it took about 0.4% of one core while it ran. What it and LG's adverts do send, and to whom, is in [What LG's ACR does](ACR.md#what-one-tv-contacted).

### On webOS 2

The 55EG910V is the slowest TV on this page, with two processor cores and 914 MB of memory. With Live TV on, Glasshouse made no measurable difference to its speed. It was measured twice with Glasshouse running and twice with it stopped, in turn.

| | Glasshouse stopped | Glasshouse running |
| --- | ---: | ---: |
| How busy the whole TV was | 7.9 and 10.5% | 10.9 and 10.4% |
| Time for LG's software to answer a request | 36 and 36 ms | 37 and 34 ms |
| Time to finish a fixed piece of work | 524 and 515 ms | 533 and 514 ms |
| Memory left for apps | 315 and 314 MB | 261 and 280 MB |

* **Memory:** Glasshouse takes 35 to 55 MB.
* **Switching on:** Glasshouse needs about 6 seconds of processor time to start, while LG's software is busy starting too. Until it is ready, about a minute after switching on, Glasshouse Bar opens late.

Opening LG's apps, and the TV with Glasshouse Bar or IPTV open, have not been compared there.

## TV guide

LG's guide against the [Glasshouse guide](dashboard/iptv/sources.md#the-tvs-own-channels), each opened from Live TV.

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

## Changing channel

Satellite channels on the B8, in LG's Live TV and in Glasshouse with [Open TV channels in](dashboard/iptv/sources.md#the-tvs-own-channels) set to **Glasshouse**. The two are level: most of the time goes on the TV's tuner finding the channel, which is the same for both.

| From the change until | LG | Glasshouse |
| --- | ---: | ---: |
| Sound | 1.24 to 1.26 s | 1.12 to 1.26 s |
| Picture | 2.2 to 2.3 s | 2.3 to 2.5 s |

## Home, Inputs and Settings

* **On the B8 and C2**, the median time to show each Glasshouse bar was under 60 milliseconds. LG's Inputs and Settings take 1 to 3 seconds.
* **On the C1**, web pages take longer to appear. LG's Home is quicker there, Inputs is level, and Glasshouse Settings is still 3.7 times faster than LG's.
* **LG's Home on the B8** is part of the TV's own system software, so it can't be timed or measured by itself.

??? note "Time to appear, in full"

    | Surface | TV | LG | Glasshouse | Speed |
    | --- | --- | ---: | ---: | --- |
    | **Home** | B8 | built into compositor | 52 ms (49 to 73 ms) | <span class="perf-even">n/a</span> |
    | | C1 | 93 ms (72 to 102 ms) | 291 ms (256 to 690 ms) | <span class="perf-loss">3.1x slower</span> |
    | | C2 | 98 ms (94 to 179 ms) | 27 ms (25 to 32 ms) | <span class="perf-win">3.6x faster</span> |
    | **Inputs** | B8 | 3,107 ms (2,523 to 3,278 ms) | 57 ms (54 to 60 ms) | <span class="perf-win">54x faster</span> |
    | | C1 | 312 ms (295 to 328 ms) | 294 ms (256 to 300 ms) | <span class="perf-even">6% faster</span> |
    | | C2 | 1,074 ms (506 to 1,165 ms) | 24 ms (20 to 29 ms) | <span class="perf-win">45x faster</span> |
    | **Settings** | B8 | 1,475 ms (1,458 to 1,538 ms) | 49 ms (43 to 58 ms) | <span class="perf-win">30x faster</span> |
    | | C1 | 1,710 ms (1,641 to 1,899 ms) | 463 ms (387 to 570 ms) | <span class="perf-win">3.7x faster</span> |
    | | C2 | 1,412 ms (1,382 to 1,428 ms) | 23 ms (22 to 33 ms) | <span class="perf-win">61x faster</span> |

??? note "Memory, in full"

    | Surface | TV | LG | Glasshouse | Memory |
    | --- | --- | ---: | ---: | --- |
    | **Home** | B8 | built into compositor | 33.2 MB | <span class="perf-even">n/a</span> |
    | | C1 | 88.9 MB | 26.5 MB | <span class="perf-win">70% less</span> |
    | | C2 | 54.8 MB | 32.4 MB | <span class="perf-win">41% less</span> |
    | **Inputs** | B8 | 48.3 MB | 31.3 MB | <span class="perf-win">35% less</span> |
    | | C1 | system UI | 24.3 MB | <span class="perf-even">n/a</span> |
    | | C2 | 84.1 MB | 28.7 MB | <span class="perf-win">66% less</span> |
    | **Settings** | B8 | 57.5 MB | 33.3 MB | <span class="perf-win">42% less</span> |
    | | C1 | 47.2 MB | 26.5 MB | <span class="perf-win">44% less</span> |
    | | C2 | 61.3 MB | 31.7 MB | <span class="perf-win">48% less</span> |

## Glasshouse on its own

These have no figure for LG's software yet, so they are not a comparison.

| | B8 | C2 |
| --- | ---: | ---: |
| Going back to Glasshouse Home, while it is still loaded | 35 ms | 60 ms |
| Work in the background while you watch, share of one processor core | 2.0% | 0.8% |

The Home figure measures a return to the full [Glasshouse Home](dashboard/home/index.md) launcher until the TV reports its window on screen. It excludes the remote’s delay. The Home comparison above measures [Glasshouse Bar](dashboard/launchers.md#glasshouse-bar).

## How it was measured

??? note "TV guide"

    The guide was measured on 22 December 2026, before the release after 0.190.0. Each guide was opened three times, in turn, and the table at the top gives the middle result. Scrolling was measured twice.

    * **Processor time** adds up everything that takes part: the guide, the TV's window manager, its listings service, its web browser and Glasshouse's own server, over the 6.5 seconds after the guide is opened. It can be longer than the wait, as the TV has four cores.
    * **Memory** is the guide's own process, with its share of anything it shares with others.
    * **Time until programmes show** comes from pictures of the C2's screen taken about every 0.16 seconds for LG's guide, over two openings, and from the page itself for Glasshouse's.
    * On the B8 both guides listed its 146 satellite channels. On the C2, Glasshouse's opened on internet channels for the processor time, memory and scrolling, and on the TV's own five channels, which come over the internet, for the time until programmes show.

??? note "Changing channel"

    Changing channel was measured on the same day, over 18 changes in Glasshouse's way of playing them and 12 in LG's Live TV, through the same channels. The figures are the middle result of each round of six, from the moment the TV is told to change, without the remote's own delay.

??? note "Home, Inputs and Settings"

    Home compares LG’s Home with Glasshouse Bar. Inputs measures the time to see the picker, excluding the wait for the new picture.

    Measured on 22 December 2026, from the TV's launch request (or the button press, for LG's input picker on the C1) until the TV reported the window on screen. Glasshouse's bars were preloaded, as they normally are. Memory is each app's own process (VmRSS).

??? note "Whether Glasshouse slows the TV down"

    Whether Glasshouse slows the TV down was measured on 23 December 2026 with Glasshouse 0.191.0, over four runs with it and six on LG's software alone. Each run began with a restart, then measured five minutes of the same satellite channel, then opened each of LG's screens. The figures are averages, with the lowest and highest in brackets. In LG's runs its adverts and preloaded apps were on. The agreements were all accepted in four, with content recognition running in two of them, and the optional ones declined in two. Glasshouse's runs had its ad blocker on. TV updates stayed blocked throughout, and the TV was rooted in every run.

The settings and method behind the rest, and how to repeat them, are in the [performance baseline](development/performance.md) for developers.
