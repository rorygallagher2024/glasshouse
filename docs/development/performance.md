# Home performance baseline

Use these measurements to check whether a change affects opening Home or
leaving it on screen. Compare the base commit and the PR on the **same TV**
with the same settings. The figures below are reference points.
Repeat an unexpected result before drawing conclusions. See [Home and the bars](home-design.md) for colour, focus and motion conventions.

## Results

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

### Opening Home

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

### Idle CPU and memory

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
