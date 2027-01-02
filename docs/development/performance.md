# Home performance baseline

Use these measurements to check whether a change affects opening Home or
leaving it on screen. Compare the base commit and the PR on the **same TV**
with the same settings. The figures below are reference points.
Repeat an unexpected result before drawing conclusions. See [Home and the bars](home-design.md) for colour, focus and motion conventions.

## Results

### Glasshouse 0.201.0

Measured on 30 December 2026 with the [published server bundle](https://github.com/rorygallagher2024/glasshouse/releases/tag/v0.201.0)
(`73ef0edf`). The [B8](tv-specs/b8.md) ran webOS 4.4.3, firmware 05.50.70,
and the [C2](tv-specs/c2.md) ran webOS 9.2.2, firmware 23.25.55.
Both had MQTT, Home Assistant and the Home Assistant row enabled. Snow,
wallpaper animation, drift, app cards and frame tracing were off. The B8
used Standard View without live preview. The C2 used Alternative View with
live preview in the input tile.

#### Server startup

| TV | Median | Three restarts in order |
| --- | ---: | --- |
| B8 | 4.34 s | 4.34, 4.38, 4.21 s |
| C2 | 1.49 s | 1.45, 1.56, 1.49 s |

With the TV already on HDMI and Glasshouse Bar selected, restart the server
three times. From the TV, request `http://127.0.0.1:8080/api/update` until it
succeeds, waiting 150 ms between attempts. Subtract the Node process start
time (field 22 of `/proc/<pid>/stat` divided by `getconf CLK_TCK`) from
`/proc/uptime` at the first successful response. Allow 16 seconds before
the next restart. This includes the sampling delay and excludes TV boot time.

#### Launcher returns and idle use

The [computer benchmark](#measure-from-a-computer) opened the dashboard and
returned to each launcher seven times. Times end when webOS reports a visible
window, which can precede the first response to a key. The first return is
separate from the next six. Each launcher was already running when its test began.

| TV | Launcher | First return | Next six, median (range) |
| --- | --- | ---: | ---: |
| B8 | Home | 64 ms | 45 ms (26–55) |
| B8 | Minimal | 56 ms | 34 ms (28–56) |
| C2 | Home | 84 ms | 90 ms (60–149) |
| C2 | Minimal | 59 ms | 82 ms (62–103) |

Idle figures are medians (ranges) of three 10-second intervals after ten
seconds to settle. Both CPU columns use the capacity of all four cores.
Server RSS covers Node alone. Home ran first, then Minimal with the same
server process, so later readings include memory retained from earlier work.

| TV | Launcher | TV CPU | Server CPU | Server RSS (MiB) |
| --- | --- | ---: | ---: | ---: |
| B8 | Home | 11.0% (7.1–13.1) | 1.25% (1.00–1.65) | 87.8 (87.6–87.9) |
| B8 | Minimal | 3.3% (3.1–4.1) | 0.22% (0.20–0.32) | 74.3 (74.3–74.3) |
| B8 | Home again | 5.6% (4.3–7.7) | 0.77% (0.43–0.86) | 74.5 (74.2–74.5) |
| C2 | Home | 3.8% (3.6–3.8) | 0.30% (0.27–0.57) | 41.1 (41.1–42.4) |
| C2 | Minimal | 3.4% (3.2–3.6) | 0.30% (0.30–0.63) | 41.1 (40.8–42.6) |
| C2 | Home again | 6.4% (5.1–7.6) | 1.05% (0.45–1.35) | 41.6 (41.6–41.7) |

The second Home sample followed Minimal without another set of launches.
The B8 server went from 87.8 MiB on Home to 74.3 MiB on Minimal and
74.5 MiB back on Home. A single reading can overstate the difference
between launchers. Repeat both the launch sequence and the idle check
when investigating a change.

#### Overlay bars

Five warm openings per bar over HDMI, after one warm-up. Each trial
starts with a preloaded renderer. Send the bar’s usual launch parameters
through the app manager and pair its launch with the next visible event in
the TV log. Check that the renderer retains its process ID during each opening, read its `VmRSS`
about one second after opening, then toggle the bar closed. The figures
exclude remote input latency. The memory column is per renderer, separate
from the Node process above.

| Bar | B8 median (range), ms | C2 median (range), ms | B8 RSS, MiB | C2 RSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| Glasshouse Bar | 51 (44–61) | 29 (21–39) | 34.1 | 33.4 |
| Input Bar | 49 (43–51) | 85 (81–92) | 32.1 | 29.5 |
| Glasshouse Settings | 58 (47–65) | 24 (18–27) | 33.1 | 31.8 |
| Home Assistant Bar | 55 (42–58) | 27 (26–33) | 32.6 | 31.6 |

On the C2 the Input Bar took 85 ms (81–89) in a second set of five
after the HDMI measurement. The [earlier C2 trials](#lg-c2-webos-922)
recorded 24 ms. To isolate the cause, compare both builds on the same
input with identical settings.

#### Watching HDMI

After the bar tests, both TVs stayed on HDMI with Glasshouse Bar enabled
and no overlay open. The same [idle sampler](#idle-sampler) ran for six
10-second intervals. CPU is again a share of all four cores.

| TV | TV CPU | Server CPU | Server RSS (MiB) |
| --- | ---: | ---: | ---: |
| B8 | 4.2% (3.9–5.2) | 0.26% (0.17–0.35) | 85.4 (85.4–85.7) |
| C2 | 7.1% (6.9–8.3) | 0.20% (0.15–0.57) | 42.2 (42.2–42.7) |

### Glasshouse 0.177.0

Measured on 15 December 2026 with Glasshouse 0.177.0.

| TV | webOS | Firmware | Build |
| --- | --- | --- | --- |
| [C2](tv-specs/c2.md) OLED42C24LA | 9.2.2 | 23.25.55 | `629d583f` with local changes |
| [B8](tv-specs/b8.md) OLED65B8SLC | 4.4.3 | 05.50.70 | `2235e292` |

Both TVs had identical Home and Minimal pages, launcher kit, Home module,
server entry point, routes and telemetry code. MQTT and Home Assistant
were enabled. Glasshouse Home had the Home Assistant row enabled, with
snow, wallpaper animation and drift off. Live preview was enabled in the
tile on the C2 and off on the B8.

#### Opening Home

Times run from the TV's launch request to its report that the Home window
is visible. They exclude remote input latency and can end before the page
is ready for input. The first return is shown separately because the TV
may already have loaded Home. It is not a cold boot measurement.

| TV | Launcher | First return | Next six, median | Next six, range |
| --- | --- | ---: | ---: | ---: |
| C2 | Glasshouse Home | 132 ms | 60 ms | 57–138 ms |
| C2 | Minimal | 62 ms | 78 ms | 59–86 ms |
| B8 | Glasshouse Home | 1,166 ms | 35 ms | 23–64 ms |
| B8 | Minimal | 48 ms | 45 ms | 35–56 ms |

#### Idle CPU and memory

Medians of three consecutive 10-second intervals, with the observed range
in brackets. TV CPU includes all processes. Server CPU and resident memory
(RSS) cover only the Glasshouse Node process. The TV's browser and compositor
are separate processes. Home ran first, then Minimal in the same server
process. RSS can carry over between runs, so compare the same point in
the sequence across builds.

| TV | Launcher | TV CPU | Server CPU | Server RSS |
| --- | --- | ---: | ---: | ---: |
| C2 | Glasshouse Home | 3.1% (2.9–5.6) | 0.3% (0.2–0.6) | 50.1 MiB (49.7–50.1) |
| C2 | Minimal | 2.4% (2.1–4.0) | 0.2% (0.2–0.6) | 53.1 MiB (52.7–53.1) |
| B8 | Glasshouse Home | 7.3% (6.8–8.1) | 1.4% (1.3–1.9) | 52.6 MiB (52.3–53.0) |
| B8 | Minimal | 4.4% (4.1–5.2) | 0.6% (0.4–0.9) | 58.5 MiB (58.5–58.7) |

### CX on Glasshouse 0.188.0

Measured on 21 December 2026 on an OLED55CX6LA, webOS 5.6.2, firmware
04.64.00, with the upstream server and pages at `47c20937`. This run used
a different release from the B8 and C2 above. Compare builds on the same TV.

The [computer script](#measure-from-a-computer) opened `com.tvweb.home`
directly from the dashboard. Home ran first and Minimal second in the same
server process. MQTT, Home Assistant and the Home Assistant row were on.
Snow, wallpaper animation, drift, live preview and the frame trace were off.
The Home key was mapped to Home and no remote key was assigned to either bar.

| Launcher | First return (ms) | Next six (ms) | TV CPU | Server CPU | Server RSS (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Glasshouse Home | 31.6 | 30.5 (22.7–36.4) | 7.8% (7.5–8.2) | 1.0% (0.6–1.2) | 42.4 (41.6–42.4) |
| Minimal | 35.2 | 27.5 (17.2–37.2) | 6.9% (6.2–7.4) | 1.0% (0.4–1.1) | 41.9 (41.5–42.0) |

The first return was warm. The other columns show medians and ranges,
using the same three 10-second idle intervals as above for CPU and RSS.

## Repeat the comparison

1. Record the build, TV firmware, active launcher, bar settings, power
   state and input. Keep the same background services and Home layout for
   both builds. Leave the frame trace off.
2. Select Glasshouse Home. Open the Glasshouse TV app (`com.tvweb.dashboard`),
   wait three seconds, press Home briefly and wait three seconds. Repeat
   for seven returns. Record any timeout or fallback separately.
3. On the TV, match each launch to the next visible event for the same app
   in `/var/log/messages`. Use `com.webos.app.home` on the C2 with Glasshouse
   Home in place and `com.tvweb.home` on the B8. Subtract the bracketed
   uptime in seconds and multiply by 1,000. Keep the first result separate
   and take the median of the next six before rounding.

   ```sh
   grep -E 'NL_APP_LAUNCH_BEGIN|NL_VSC' /var/log/messages |
     grep -E '"com\.(webos\.app|tvweb)\.home"' |
     grep -E 'NL_APP_LAUNCH_BEGIN|"visible":[[:space:]]*true'
   ```

4. Leave Home idle for at least ten seconds, then run the sampler below.
   Repeat the sample if the screen saver starts, a notification appears,
   or the foreground app changes.
5. Switch to Minimal, let it load and repeat steps 2–4. Restore the original
   launcher, bar, input and power state after the comparison.

For first frame timing, scrolling and long tasks, see
[Measuring Glasshouse Home on a TV](testing.md#measuring-glasshouse-home-on-a-tv).

### Measure from a computer

With Python 3.8 or later and SSH access to a rooted TV, the following
command opens the Glasshouse dashboard and returns to the selected launcher
seven times. It leaves Home in front. It installs nothing and changes no
settings. Use it when nobody else is using the TV.

1. Record the settings in step 1 above. Open Glasshouse Home on the TV and
   check that the Glasshouse dashboard app is installed. Use an SSH target
   that works without a password prompt.
2. Run `python3 scripts/benchmark-home.py root@tv > home-benchmark.json`, replacing
   `root@tv` with the SSH target. For Glasshouse Home in place of LG Home
   on a TV that reports it as `com.webos.app.home`, add
   `--app com.webos.app.home`.
3. Leave the TV alone throughout the run. Select Minimal, wait for it
   to open and repeat the command with `> minimal-benchmark.json`. Restore the
   original launcher and settings.

If the dashboard is installed through Homebrew Channel instead of the
script, pass `--dashboard io.github.rorygallagher2024.lg-webos-dashboard`.
If the dashboard cannot switch back to Home reliably, use `--idle-only`
with Home already visible. This launches no apps and reports both return
times as null. The event log must still be readable so the script can check
for an interrupted sample. Discard the readings if Home closed during the run.

The script requests Home directly through the TV's application manager.
This skips the remote and measures from the same launch event as the
manual procedure. The first return can already be warm. The JSON gives
the individual readings, medians and ranges. The TV needs the launch and
visibility events in `/var/log/messages`, the foreground app ID and
`getconf CLK_TCK`. The script checks the foreground app between switches
and before and after idle sampling. Discard a run interrupted by a
notification or screen saver. A missing event or unexpected app stops the
run. Check the TV before retrying.

### Idle sampler

Run over SSH on the TV. Each row gives TV CPU (%), server CPU (%) and
server RSS (MiB). Both TVs have four cores and 100 clock ticks per second.
The denominator uses elapsed uptime across all four cores because the B8's
aggregate idle counter jumped between samples. The busy count
excludes idle and I/O wait. Use the same sampler on both builds.

```sh
node <<'JS'
var fs = require('fs');
function read(file) { return fs.readFileSync('/proc/' + file, 'utf8'); }
var pid = fs.readFileSync('/var/run/tvweb.pid', 'utf8').trim();
function sample() {
  var cpu = read('stat').split('\n')[0].trim().split(/ +/).slice(1).map(Number);
  var proc = read(pid + '/stat').split(' ');
  return {
    time: parseFloat(read('uptime')),
    busy: cpu[0] + cpu[1] + cpu[2] + cpu[5] + cpu[6] + cpu[7],
    server: Number(proc[13]) + Number(proc[14]),
    rss: Number(read(pid + '/status').match(/VmRSS:\s+(\d+)/)[1]) / 1024
  };
}
var previous = sample(), count = 0;
var timer = setInterval(function () {
  var current = sample();
  var capacity = (current.time - previous.time) * 4 * 100;
  function percent(ticks) { return (100 * ticks / capacity).toFixed(1); }
  console.log(percent(current.busy - previous.busy),
              percent(current.server - previous.server), current.rss.toFixed(1));
  previous = current;
  if (++count === 3) clearInterval(timer);
}, 10000);
JS
```

## Cold Home startup and first focus movement

On an LG OLED55CX6LA (webOS 5.6.2, firmware 04.64.00), a fresh Home
launch took a median **428 ms** to show its window and **1,172 ms** to
move tile focus in response to Right. The TV and server stayed on.
Only the standalone Home app started cold. Caches stayed intact.

| Milliseconds from launch | Median | Range |
| --- | ---: | ---: |
| Window visible | 428 | 226–462 |
| First tile focus change | 1,172 | 987–1,247 |
| Time between the two in each run | 781 | 701–969 |

Seven launches from the TV dashboard used Glasshouse 0.188.0
(`e751e709`) with the Aquarium animation and a temporary observer in
Home. Right requests were 153–165 ms apart. The first observed move can
come later than the earliest possible response. It measures a change in
the page, excluding the physical remote link and the wait for the panel
to display the new frame.

### B8 with IPTV Guide on Home

On the OLED65B8SLC (webOS 4.4.3), Home drew the Guide tile before loading
the IPTV player when no channels were pinned. The median first response
to Right came **233 ms earlier** across seven launches per version.

| Milliseconds from a fresh Home launch | Previous median (range) | Guide tile first, median (range) |
| --- | ---: | ---: |
| Window visible | 343 (292–559) | 322 (307–725) |
| First tile focus change | 1,387 (1,330–1,897) | 1,154 (1,119–1,678) |

The TV and Glasshouse server stayed on. The two pages ran in alternating
pairs from the dashboard, using the same server and the Home page from
`e936c16a` as the control. Both used the startup observer below in temporary
copies that could stay open with Glasshouse Bar selected. The control
prefetched IPTV as on a repeat launch with a playlist. The lineup had
78 channels, with the Apps row first, live preview and animation off.
This comparison covers a fresh launcher process with no pinned channels.
It does not measure power-on time or opening the guide itself.

The warm-return check ran once per version, Guide tile first, then the
control. Each median covers six returns or three ten-second idle intervals.

| B8, median (range) | Previous | Guide tile first |
| --- | ---: | ---: |
| Warm window return | 33 ms (30–126) | 47 ms (31–68) |
| Idle TV CPU | 7.1% (6.1–9.4) | 5.9% (5.5–6.2) |
| Idle server CPU | 2.2% (1.6–2.2) | 1.4% (1.1–1.4) |
| Server RSS | 98.8 MiB (98.7–98.9) | 97.3 MiB (97.2–97.4) |

The same server cached the test pages across runs. These short samples
do not establish a memory saving or a consistent change in warm returns.

### Loading ahead

Where Home is an app of its own (`com.tvweb.home`), it is loaded ahead whenever
it is not running. One that has been shown and then left behind another app
closes itself after two minutes to give its memory back, where the TV keeps its
timers running. webOS 4.4 does not: on an OLED65B8SLC a page that was shown and
then covered ran no timers at all, so that Home stays loaded, uses no processor
time and is still there for the next press.

A copy loaded ahead and not yet shown does keep its timers. From 0.188.0 to
0.188.2 it closed itself after the two minutes too, so the same B8 with an HDMI
input in front loaded Home afresh about every 127 seconds, 59 times in 2 hours
22 minutes. It now stays until it has been shown: one load in 14 minutes.
`home: boot` lines at that spacing in `tvweb.log` show the fault.

### Repeat on a test TV

Use standalone Glasshouse Home (`com.tvweb.home`) with at least two tiles
in the starting row. Save the original build and settings first. In a
disposable checkout, generate the test page, then deploy that checkout
using the normal test deployment procedure.

```sh
node scripts/benchmark-startup.js --page > home-test.html &&
  mv home-test.html server/assets/home.html
```

Open the Glasshouse TV dashboard and leave the remote alone. Run once
per launch from the computer, replacing the SSH target. Return to the
dashboard and wait three seconds between launches.

```sh
ssh root@tv 'cd /var/lib/tvweb && node - --trial' < scripts/benchmark-startup.js
```

The script closes background Home, checks it is absent and launches it.
While Home is in front it requests Right through webOS network input,
waiting 100 ms after each reply before checking the foreground again.
It stops after a report, 20 requests or ten seconds. The test page reports
the first Right that changes the focused tile to a temporary listener
on the TV's loopback port 18149. It sends only a timestamp. Restore the
original build after testing and reopen Home to unload the observer.

The JSON times start at the webOS Home launch event. `visible_ms` uses
the window visibility event. `focus_ms` uses the TV clock sampled just
after the key handler changes focus. `right_ms` lists request times,
including any queued while the page was reporting. These cannot identify
which request moved focus. Discard incomplete runs and check the layout,
foreground app and event log before retrying.

## Glasshouse Home after a full power-off

The C2 (webOS 9.2.2) with **Start on Glasshouse Home** on, three starts of each,
in seconds from power-on:

| | Server started once Home is in place (old) | Both at once (new) |
| --- | ---: | ---: |
| Server answers | 32.6, 34.4, 36.0 | 27.9, 28.5, 31.4 |
| Home's first picture | 34.7, 36.7, 38.5 | 30.4, 31.1, 34.3 |

The TV runs the boot hook at about 26 s, which Glasshouse cannot change.

## Opening an input from Home

From the request behind OK on an input's tile to the TV accepting the launch,
measured on the TV with `POST /api/home/open` on 22 December 2026. The list of
inputs was more than 30 seconds old each time, as it is once Home has been on
screen a while. What follows, the TV bringing the input forward and the
source's first picture, is the TV's own and not included.

| TV | Reading the inputs first | From the list in memory |
| --- | ---: | ---: |
| B8 (webOS 4.4.3) | 566 and 682 ms | 126 and 51 ms |
| C2 (webOS 9.2.2) | 55 and 52 ms | 57 and 31 ms |

A tile for one of several devices behind a receiver still reads the inputs
first, as the TV picks the device by an id that can change.

## The frame rate on screen

On a C2 (webOS 9.2.2, OLED42C24LA), on an HDMI input with an animated No Signal
screen, 15 seconds each: the compositor used 9.5% of one core without the
counter and 10.3% with it, and its memory rose by 0.5 MiB. The rate shown was
made up, so reading it from the TV is not included.

## What Glasshouse does while you watch

Counted on 22 December 2026 with the calls, file reads, timers and processes of
the server logged for a minute, MQTT connected and no dashboard open:

| | B8 (webOS 4.4.3), Apple TV on HDMI | C2 (webOS 9.2.2), LG's Home |
| --- | ---: | ---: |
| Server CPU, share of one core | 2.0% | 0.8% |
| Calls to the TV's services, a minute | about 54 (on an input with no signal) | about 51 |
| Processes started, a minute | 3 | 6 |
| Files written, a minute | 3, in memory | 3, in memory |

- Over half of the B8's time went on the report to Home Assistant every 10
  seconds (`mqtt.telemetryIntervalMs`). The five-second samples for the
  Performance and HDMI charts took about a sixth. Nothing else stood out, and
  no polling was found that could stop without losing a reading someone uses.
- IPTV and Active Standby were not measured.
- With no signal on the input, the B8 used 2.6%: the No Signal screen asks once
  a second whether another has been chosen.
- An open dashboard page is far more work than all of this. The Picture tab in a
  visible browser tab made about 80 calls a minute on the B8.

## Glasshouse's guide and LG's

The results and how they were measured are on [Performance](../performance.md#tv-guide),
the page for comparisons with LG's software. Add a new comparison there, with
LG's figure from the same TV and session, also where LG's is quicker.

- LG's guide is `com.webos.app.livemenu`; Glasshouse's is `com.tvweb.iptv` with
  `{"glasshouse":"guide"}`. Close LG's with `closeByAppId` before going back to
  Live TV: launched again while it is open, it closes.
- The TV keeps a checkpoint of LG's guide (`cr_zygote`, `criu`) and restores it,
  so it does not start from nothing even after its process has gone.
- Processor time is the difference in `/proc/<pid>/stat` for `livemenu`, `criu`,
  `iepg`, surface-manager, WebAppMgr and the server. Memory is Pss and SwapPss
  from the guide process's `smaps`.
- On the C2 the page of Glasshouse's guide starts about 0.35 s after the launch,
  and its own scripts take about 0.19 s. The rest is the browser parsing,
  laying out and drawing it.

## Home, Inputs and Settings (B8, C1 and C2)

Measured on 22 December 2026 using `/var/log/messages` (`SAM NL_APP_LAUNCH_BEGIN` to `LSM NL_VSC visible:true`, or `lginput2 NL_BUTTON_CLICK` to `LSM NL_VSC visible:true` for LG's system UI input picker on the C1) and `/proc/<pid>/status` (`VmRSS`), with each Glasshouse bar preloaded and toggled closed cleanly between trials.

### LG B8 (webOS 4.4.3)

[LG B8](tv-specs/b8.md) (`OLED65B8SLC`, webOS 4.4.3, firmware `05.50.70`), 5 warm trials each:

| App | Median | Range | VmRSS | vs LG |
| --- | ---: | ---: | ---: | --- |
| Glasshouse Bar (`com.tvweb.homebar`) | 52 ms | 49 to 73 ms | 33.2 MB | <span class="perf-even">n/a</span> |
| LG Inputs (`com.webos.app.inputmgr`) | 3,107 ms | 2,523 to 3,278 ms | 48.3 MB | |
| Glasshouse Input bar (`com.tvweb.inputbar`) | 57 ms | 54 to 60 ms | 31.3 MB | <span class="perf-win">54x faster</span> <span class="perf-win">35% less RAM</span> |
| LG Settings (`com.palm.app.settings`) | 1,475 ms | 1,458 to 1,538 ms | 57.5 MB | |
| Glasshouse Settings (`com.tvweb.settingsbar`) | 49 ms | 43 to 58 ms | 33.3 MB | <span class="perf-win">30x faster</span> <span class="perf-win">42% less RAM</span> |

LG's webOS 4 launcher bar is built into `surface-manager-starfish` rather than launched as a separate app, so no `SAM NL_APP_LAUNCH_BEGIN` pair is logged for LG Home.

### LG C1 (webOS 6.5.3)

[LG C1](tv-specs/c1.md) (`OLED48C14LB`, webOS 6.5.3, firmware `03.53.45`, 4x Cortex-A55, Chromium 79):

| App | Trials | Median | Range | VmRSS | vs LG |
| --- | ---: | ---: | ---: | ---: | --- |
| LG Home (`com.webos.app.home`) | 5 warm | 93 ms | 72 to 102 ms | 88.9 MB | |
| Glasshouse Bar (`com.tvweb.homebar`) | 5 warm | 291 ms | 256 to 690 ms | 26.5 MB | <span class="perf-loss">3.1x slower</span> <span class="perf-win">70% less RAM</span> |
| LG Inputs (`com.webos.app.quickinputpicker`) | 2 key presses | 312 ms | 295 to 328 ms | system UI | |
| Glasshouse Input bar (`com.tvweb.inputbar`) | 5 warm | 294 ms | 256 to 300 ms | 24.3 MB | <span class="perf-even">6% faster</span> |
| LG Settings (`com.palm.app.settings`) | 5 warm | 1,710 ms | 1,641 to 1,899 ms | 47.2 MB | |
| Glasshouse Settings (`com.tvweb.settingsbar`) | 7 warm presses | 463 ms | 387 to 570 ms | 26.5 MB | <span class="perf-win">3.7x faster</span> <span class="perf-win">44% less RAM</span> |

### LG C2 (webOS 9.2.2)

[LG C2](tv-specs/c2.md) (`OLED42C24LA`, webOS 9.2.2, firmware `23.25.55`), 5 warm trials each:

| App | Median | Range | VmRSS | vs LG |
| --- | ---: | ---: | ---: | --- |
| LG Home (`com.webos.app.home`) | 98 ms | 94 to 179 ms | 54.8 MB | |
| Glasshouse Bar (`com.tvweb.homebar`) | 27 ms | 25 to 32 ms | 32.4 MB | <span class="perf-win">3.6x faster</span> <span class="perf-win">41% less RAM</span> |
| LG Home Hub (`com.webos.app.homeconnect`) | 1,074 ms | 506 to 1,165 ms | 84.1 MB | |
| Glasshouse Input bar (`com.tvweb.inputbar`) | 24 ms | 20 to 29 ms | 28.7 MB | <span class="perf-win">45x faster</span> <span class="perf-win">66% less RAM</span> |
| LG Settings (`com.palm.app.settings`) | 1,412 ms | 1,382 to 1,428 ms | 61.3 MB | |
| Glasshouse Settings (`com.tvweb.settingsbar`) | 23 ms | 22 to 33 ms | 31.7 MB | <span class="perf-win">61x faster</span> <span class="perf-win">48% less RAM</span> |

### Compositor loading ring overhead (`barspinner.js`)

Re-running the same 5 warm trials per Glasshouse bar with the delayed compositor loading ring (PR #2522) active showed no measurable latency or memory regression on either TV:

| TV | Bar | `main` median | With spinner median | VmRSS |
| --- | --- | ---: | ---: | ---: |
| B8 (webOS 4.4.3) | Glasshouse Bar | 52 ms | 52 ms (42 to 53 ms) | 33.3 MB |
| B8 (webOS 4.4.3) | Input bar | 57 ms | 50 ms (44 to 63 ms) | 31.3 MB |
| B8 (webOS 4.4.3) | Settings | 49 ms | 54 ms (47 to 64 ms) | 33.2 MB |
| C2 (webOS 9.2.2) | Glasshouse Bar | 27 ms | 22 ms (19 to 28 ms) | 32.5 MB |
| C2 (webOS 9.2.2) | Input bar | 24 ms | 24 ms (20 to 31 ms) | 28.7 MB |
| C2 (webOS 9.2.2) | Settings | 23 ms | 29 ms (22 to 49 ms) | 31.6 MB |

Notes from the C1 measurements:

- **WebAppMgr relaunch floor:** Preloaded `file://` web overlays (`homebar`, `inputbar`)
  consistently map in ~290 ms on the C1's Cortex-A55 + Chromium 79 stack, matching LG's
  own `quickinputpicker` (~295 to 328 ms).
- **Settings redirect cost:** `settingsbar-app` currently uses `location.replace` to
  `http://localhost:8080/assets/settingsbar.html`, costing ~463 ms when preloaded and
  1.5 to 2.1 s if opened cold before preload completes. Serving it directly from `file://`
  like `homebar-app` and `inputbar-app` is the main remaining opportunity to bring
  Settings down to ~290 ms.
- **Server footprint:** `tvweb.js` (Node v8.12.0) sat at 30.8 MB `VmRSS` during the run.

## What the server does for each request

Measured with `/proc/<pid>/stat` over 80 requests each, from the TV itself, on
an OLED65B8SLC (webOS 4.4.3) and an OLED42C24LA (webOS 9.2.2) with the ad
blocker on Ads (187 names). Processor time of the server for one request:

| Request | B8 before | B8 after | C2 before | C2 after |
| --- | ---: | ---: | ---: | ---: |
| `/api/ha/bar/state`, every second while Home shows its Home Assistant row | 26.6 ms | 10.0 ms | 7.4 ms | 5.0 ms |
| `/api/home/catalogue` | 71.6 ms | 34.6 ms | 16.3 ms | 12.5 ms |
| `/api/home/bar-open` | 18.6 ms | 3.3 ms | 5.4 ms | 3.1 ms |

The cost was the ad blocker's list of names: every reader of Home's layout
asks whether it blocks LG's search, and removing repeats searched the list once
for every name. Everything, at 392 names, took the B8 14 ms a time against 7 ms
for Ads. Ask for one setting (`barClock`, `surfaceTone`)
rather than for the whole layout in anything that polls.

## Vertical wheel scrolling

On the OLED65B8SLC (webOS 4.4.3), use Alternative View with five visible
rows, Smooth scrolling on, the pointer off and the wheel set to Up and
down. Repeat four notches down and four up at 65 ms intervals. Compare
[Home traces](testing.md#measuring-glasshouse-home-on-a-tv) over two
five-second windows with 77 moves each and no row rebuilds.

| Glasshouse Home | Mean time per move | Animation callbacks per second | Gaps over 33 ms per five seconds |
| --- | ---: | ---: | ---: |
| Before (51712938) | 12.8 ms | 39 | 27–29 |
| Moving the rows together | 3.2 ms | 46.5 | 21–24 |

The callbacks measure how often the browser ran the animation code.
The panel may display fewer frames.

### Dimming inactive rows

On 15 December 2026, the same wheel sequence ran on the B8 and a
four-row layout on the OLED42C24LA (webOS 9.2.2). The C2 reversed
direction every three notches. Live preview was off. Each sample covers
five seconds with 76–78 moves and no row rebuilds. The table gives the
mean callback rate and the range of gap counts across samples.

| TV | Home | Samples | Callbacks per second | Gaps over 33 ms per five seconds |
| --- | --- | ---: | ---: | ---: |
| B8 | 7c6d101a | 3 | 47.7 | 17–22 |
| B8 | Dimming by row | 5 | 55.1 | 0–4 |
| C2 | 7c6d101a | 4 | 58.1 | 0–1 |
| C2 | Dimming by row | 7 | 60.0 | 0 |

During a burst, Home dims the track and asks the browser to composite
the last selected tile in each row separately. Inputs, app cards and
Arrange keep their own dimming rules. The B8 still had individual gaps
as long as 83 ms.

## Settings and Input Bar navigation

Mean time between animation frames during sustained focus movement, in milliseconds. Lower is better. At 60 Hz a frame is about 16.7 ms.

| TV | Glasshouse Settings at e092a2e7 | Reused rows | Input Bar at e092a2e7 | Separate highlight |
| --- | ---: | ---: | ---: | ---: |
| B8, webOS 4.4.3 | 49.7 | 20.0 | 27.2 | 17.4 |
| C2, webOS 9.2.2 | 44.1 | 16.7 | 30.1 | 16.7 |

A temporary overlay ran each view with five settings rows or six simulated HDMI inputs. After eight warm-up frames, it moved focus forward once per animation frame for 72 steps, wrapping at the end. Each figure averages four runs covering graphite and blue-grey with transparency on and off. The test excludes opening the overlay, remote latency and switching inputs.

## Glasshouse Settings' Picture and Game pages

Both are pages of the drawer already kept loaded, read only when they are opened. On an OLED42C24LA (webOS 9.2.2), five openings for each row and four runs of 72 focus steps:

| | Before the pages | Game page (10 rows) | Picture page (29 rows) |
| --- | ---: | ---: | ---: |
| Launch to visible, median (range) | 30.5 ms (24.8–43.1) | 20.2 ms (18.2–33.8) | 19.8 ms (16.5–25.6) |
| Time between frames while moving | 16.7 ms | 16.7 ms | 16.7 ms |
| Drawer loaded and hidden, PSS | 12.4–12.9 MiB | 13.0 MiB | 13.0 MiB |
| Drawer open, PSS | 15.0 MiB | 15.6 MiB | 17.6 MiB |

The spread between runs is wider than the difference in opening time. Reading the Picture page took 65 ms and the Game page 48 ms. With the frame rate drawn once a second, the drawer used 2.0% of one core and the server 1.9%, against 0.5% for the server with nothing open. The hour of readings takes 21 KB, once the first is kept.

On an OLED65B8SLC (webOS 4.4.3), measured the same way:

| | Before the pages | Main page (9 rows) | Picture page (28 rows) |
| --- | ---: | ---: | ---: |
| Launch to visible, median (range) | 47.4 ms (38.0–51.2) | 50.3 ms (41.6–60.4) | 48.2 ms (39.3–54.1) |
| Time between frames while moving | 18.7 ms | 18.7 ms | 24.0 ms |
| Drawer loaded and hidden, PSS | 9.0–9.6 MiB | 9.5–9.6 MiB | 9.6 MiB |
| Drawer open, PSS | 12.1 MiB | 12.4 MiB | 14.0 MiB |

The first opening after an update, before the drawer has loaded, took 574 ms there and is left out.

A long list has to be moved with a transform on webOS 4. Scrolled with `scrollTop`, the 28 rows took 37 ms a step, with up to 26 of the 72 steps over 33 ms; taking away the rows' own layers made it slower (41 ms). Moved with `translate3d`, with those layers kept, at most one step was over 33 ms. The C2 kept 16.7 ms either way.

The drawer's PSS depends on what else the TV holds in memory. After a later restart of the C2 it read 19.1 MiB hidden and 23.9 MiB open, with 14 MiB of it the browser's own library, and the same with the build before the transform. Compare builds only within one session, each with a new process.

## Streaming app retention

Does a streaming app keep its process while Glasshouse Home is in front?
A process change is evidence of a restart. A surviving process can still
reload a page, lose its place or start buffering.

On a computer with Python 3.8 or later, use an SSH target that works
without a password prompt. The TV needs standalone Glasshouse Home
(`com.tvweb.home`). The script installs nothing. It leaves the streaming
app in front after a successful run.

1. Open the app and wait for a stable screen. Avoid playback and unsaved
   work. A visit to Home may interrupt the app. Record the app version,
   TV, firmware, Glasshouse build, Home layout and other running apps.
2. Run `python3 scripts/benchmark-retention.py root@tv youtube.leanback.v4`,
   replacing the SSH target and app ID. The script checks the foreground
   app, opens Home, waits five seconds, returns to the app and waits
   another five seconds. Check that both screens actually appear.
3. To measure the first visit after closing Home, add `--reset-home`. This
   closes only the background Home app and waits six seconds for automatic
   preloading. It can discard Home's navigation state. It does not toggle
   preloading. Check `home_running_before` to see whether Home was running
   just before the visit. Compare the same app and starting screen on the
   same TV, alternating the order of the builds under test.

The JSON result compares the app's PID and Linux process start time before,
during and after the visit. For a web app it follows the renderer. A shared
renderer or missing process ID stops the trial. A different process on
return counts as `replaced`. If the same process appears at all three
points it counts as `retained`. Other results are `unknown`.

`app_pss_kib` gives the three proportional memory readings for that process.
`home_pss_kib` covers the Home renderer just before opening it. PSS divides
shared pages between processes. The two visibility times run from the
webOS launch event to the window becoming visible. They exclude key latency
and can end before the app is usable. Missing timing pairs or unavailable
memory counters give `null`.

### LG CX results

On an OLED55CX6LA (webOS 5.6.2, firmware 04.64.00), all 20 short visits
kept the same streaming app process. With Home preloaded, its window
appeared in a median of 64.2 ms, compared with 272.1 ms
without preloading. The preloaded renderer used a median of 23.3 MiB PSS
(range 20.8–27.2 MiB) before the visit. That reading covers one
renderer and cannot establish the change in total TV memory.

Times below are medians in milliseconds, with two visits per setting per
app. The last two columns measure the streaming app window reappearing.

| App | Retained off | Retained on | Home off | Home on | Return off | Return on |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| YouTube 1.62.2 | 2/2 | 2/2 | 326.5 | 75.6 | 28.6 | 34.1 |
| Plex 5.2.1 | 2/2 | 2/2 | 206.5 | 80.3 | 36.9 | 48.0 |
| Netflix 1.5.6 | 2/2 | 2/2 | 424.8 | 61.7 | 61.6 | 86.2 |
| Prime Video 5.3.11 | 2/2 | 2/2 | 272.1 | 63.3 | 127.6 | 172.8 |
| BBC iPlayer 1.0.8 | 2/2 | 2/2 | 329.6 | 96.6 | 47.3 | 44.8 |

The test used Glasshouse 0.188.0 (`47c20937`) with the Aquarium animation
on and live preview off. A temporary test switch made
`shouldPreloadHome()` in `server/lib/home.js` return false for the off
runs. The on runs used the normal decision. The switch is separate from
the benchmark script.

Apps ran in table order, without closing earlier apps between trials.
Each visit used `--reset-home` after the app was in front. YouTube, Netflix and BBC iPlayer ran on,
off, off, on. Plex and Prime Video ran the reverse order. Home was present
before all ten on visits and absent before all ten off visits.

No video was selected. These short visits do not establish whether playback
resumes, whether a page reloads inside a surviving process, or what happens
after a longer absence or under sustained memory pressure.

## Aquarium when Home loads ahead

Preloaded Home draws Aquarium once to prepare the floor and eleven fish before
Home appears. It waits until Home is visible to start the animation loop.
The scene keeps its water and light colours until the palette changes.
The extra work and canvas storage now start during preload. Compare first
use separately from returns to a running Home, where the fish already exist.
