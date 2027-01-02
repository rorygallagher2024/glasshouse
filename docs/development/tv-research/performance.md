# TV research: Performance, memory and scheduling

Node heap/memory, page and Home frame timings, 120 Hz compositor/browser refresh rates, process priority, cold-start timing, child process spawning and cgroups.

Back to the [TV research index](../TV-RESEARCH.md).

## Node memory reclamation on the B8 (OLED65B8SLC, webOS 4.4.3)

Keep `--optimize_for_size --max_semi_space_size=1` on Node 0.12.2.
During a burst of Apps requests, the JavaScript heap in use fell from
76.9 to 18.5 MiB while resident memory (RSS) stayed near 96 MiB. Node
kept the space for reuse. A high RSS reading alone cannot establish a leak.

With the [shared app list](https://github.com/rorygallagher2024/glasshouse/pull/2425),
each run started a fresh server on the same running TV. Beginning 30 seconds
after startup, a local client made 88 sequential `GET /api/apps` requests,
paused briefly, then made 96 more. It sampled `/api/update` after each
response and waited 50 ms before the next request. Neither run forced
garbage collection.

| Node flags | Mean sampled RSS | Peak RSS | Server CPU time | Median Apps response | 95th percentile |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current | 75.4 MiB | 98.2 MiB | 63.9 s | 566 ms | 716 ms |
| Current plus `--always_compact` | 73.2 MiB | 97.3 MiB | 62.3 s | 553 ms | 722 ms |

Compacting on every full collection saved less than 1 MiB at peak in
this comparison. The small differences do not justify changing the defaults.
These are stress measurements on one TV. For typical use see the
[idle measurements](../performance.md#idle-cpu-and-memory).

## Glasshouse Home's frames (C2, webOS 9.2.2; B8, webOS 4.4.3)

Measured with `scripts/tv.sh <tv> frames` (testing.md), in Alternative View:

- **At rest and scrolling the rows,** the C2 had no frame over 17 ms; the B8
  had 3 over 33 ms in 30 s of moving along and between rows, the longest
  67 ms. Home's own work per key was under 5 ms on the C2 and under 15 ms on
  the B8, once 30 ms.
- **Opening Recent apps** held the C2's page for 300 to 350 ms each time,
  one long task. The cards' script took about 10 ms; with the apps'
  screenshots (480 × 270 JPEGs of about 19 KB, five of them) left out the
  long task went, and with them decoded off the page's thread
  (`decoding="async"`) too, the longest frame then being 67 to 100 ms.
- A contributor's G3 (webOS 9.2.2) missed 25 of about 480 frames in 8 s of
  continuous scrolling (#955), which the C2 did not reproduce.
- **The office G3 (OLED55G36LA, webOS 9.2.2), standard view with a picture
  wallpaper, 26 November 2026,** five runs of each `frames` scenario on
  0.160.0: no frame over 33 ms scrolling 36 keys along the Apps row, its
  `applyFocus` 5.6 ms on average. Recent apps opened with one or two long
  tasks of 53 to 81 ms, the longest frame 100 to 133 ms; the cards' script
  took under 10 ms. The rest is likely the browser restyling and compositing
  the page as the rows fade behind the panel (not yet tested). After a reload
  of the page every row was replaced once or twice more as what was on and
  the guide came in, 125 to 160 ms each time.
- **The TV's storage manager lists media servers in a new order at each
  read** (`attachedstoragemanager/listDevices`, eight Sonos speakers on the
  office network, G3, webOS 9.2.2).
- **Home can be visible before the server hears it is in front.** On an
  OLED55CX6LA (webOS 5.6.2), the first heartbeat on three returns from Plex
  said Home was still covered. The selector worked but Aquarium resumed
  only at the next heartbeat, 5.00 to 5.02 seconds after the page became visible.
- **Closing Home does not reload it.** `applicationManager/closeByAppId` for
  `com.webos.app.home` on the G3, then a launch, reached the page as a
  `webOSRelaunch`: the page was not loaded again. `tv.sh frames cold` reloads
  the page from its heartbeat instead.

## Memory set aside for video (OLED65B8SLC and OLED42C24LA)

The kernel command line's `hma=` regions, for video and graphics, add up to
1180 MB on the B8 (webOS 4.4.3) and 668 MB on the C2 (webOS 9.2.2), of about
2000 MB on each. The B8 had 833 MB of it in use (`CmaDeviceAlloc`) with an app
in front, and the C2 236 MB in standby. A B8 therefore reports far more memory
in use than a C2 with the same apps loaded.

## A CSS animation with `steps()` draws every frame (webOS 11.2.0, C6)

Measured on an OLED55C6RLA (firmware 43.21.69) on 29 November 2026, with
Glasshouse Home in front and idle, each over 60 s from `/proc/<pid>/stat`.

- The wallpaper's drift was a CSS animation of `transform` with
  `steps(48)` over 180 s: the picture moves one pixel every 3.75 s. With it
  running, Home's renderer took 3.1% of a core and WebAppMgr's main process
  2.7%. With the drift switched off, 0.3% and 0.5%. So the web app manager
  draws the page at its full frame rate while a stepped animation runs,
  although the picture changes once in 225 frames.
- Stepped from a 3.75 s timer instead, setting the same `transform`, the
  two took 0.4% and 0.5%, and screen captures 4 s apart showed the picture
  one pixel along each time.
- The page is kept loaded: `closeByAppId` on `com.webos.app.home` answers
  `returnValue: true` and the renderer stays, and the Home key shows the
  page as it was. It is loaded afresh after a boot, an update or a crash,
  one to four times a day on this TV.

## Glasshouse Home's first load after a cold start (C2, webOS 9.2.2)

Opened as the boot hook opens it, 30 s after a reboot, Glasshouse Home's page
waited for the server, which answered at 41 s, and the view's first heartbeat
came at 50 s: about 9 s from the server answering to the view drawn. The
first Home press after a reboot took up to 13 s on a CX (webOS 5.6.2), so a
fixed wait from the server's start is too short for slower TVs; the page's
own requests to the server show it is running.

## Where a cold start's time goes (B8, webOS 4.4.3; C2, webOS 9.2.2)

Uptime in seconds from LG's `NL_APP_LAUNCH_BEGIN` and `NL_VSC` lines in
`/var/log/messages`, the boot hook's log and the server's log:

| | B8 | C2 |
|---|---|---|
| Home pressed, the view on screen (webOS 4) | 25.6, 28.1 | - |
| webosbrew runs the boot hook | 41 | 23 to 26 |
| Server listening, with the hook's 5 s wait | 50 | 40 |
| Server listening, without it (#1171) | 43 | 29 |

On webOS 4 the Home key opens the view before webosbrew runs the hook, and the
view only shows the Glasshouse mark until the server answers. webosbrew's own
start-up script decides when the hook runs; Glasshouse cannot move it.

Once the server answered, the view's first catalogue took 7.9 s on the B8
and 6.6 s on the C2, against 0.75 s and 0.35 s on later requests. Every
child process start waits its turn 150 ms apart for the server's first 30 s
(`lib/children.js`), so the catalogue's luna calls queued behind the
start-up reads, and the route also waited on two uncached calls from
`status()`, 3.7 s of the B8's 7.9 s. Answered from the lists saved in
`home-lists.json`, it took 0.1 s on the B8 and 0.02 s on the C2.

Loading every module in `server/lib` takes 0.9 s on the B8 (node 0.12.2),
and node itself 0.4 s; neither is worth shortening.

**What the boot hook spent its time on** (C2, webOS 9.2.2, Glasshouse Home on,
22 December 2026). Uptimes in seconds, from marks written into the hook:

| Step | At |
|---|---|
| The hook starts | 26.7 |
| sam's reread asked for | 26.9 |
| sam reports Glasshouse Home | 29.2 |
| LG's Home found and stopped | 33.0 |
| The hook ends | 33.3 |

Finding LG's Home ran `tr` and `grep` for each of some 250 processes: 3.8 s, or
1 s on the same TV once started. One `grep -l` over all of them takes about 10 ms.
The server was started only after all this. Started before it, with the single
search, the server listened at 28 to 31 s instead of 33 to 36 s. sam opened LG's
Home if asked for Home between the mount and the reread, so the server leaves
Home alone until the hook has finished (`lib/boothook.js`).

**What a page can open before the server is up** (22 December 2026):

- An app of Glasshouse's own (`com.tvweb.home` on the B8, `com.tvweb.homeinput`
  on the C2) opens apps and inputs through `PalmServiceBridge` and
  `applicationManager/launch`: on the B8 48 s into a cold start with the server
  held back, on the C2 31 s in, 13 s before the server listened.
  `getForegroundAppInfo` is denied to it on the B8.
- A page under `com.webos.app.home` (webOS 9.2.2) gets no answer to any call,
  and sam logs no launch. LG's Home is native and has no web app role.
- On the B8 a `file://` page loads pictures from its own folder only.
- The B8 pauses the timers of a page no longer in front, so it cannot report
  what was opened. `com.palm.webappmanager/listRunningApps` still lists it with
  its `webprocessid` (both TVs).
- Uptimes: the C2 opened the input it starts on at 21 to 23 s; the boot hook
  began at about 28 s and the server listened at 35 to 44 s.

## Children that abort before exec (A1, webOS 6.5.3)

On an OLED55A19LA (firmware 03.53.45, node 8.12.0), a child process can die
of SIGABRT between fork and exec, printing ``uv_close: Assertion
`!uv__is_closing(handle)' failed`` to the parent's log. A child started from
inside another child's exit callback aborted every time; the same call a
turn of the event loop later (`setImmediate` or `setTimeout 0`) did not. At
server start, the first `iptables` call aborted on every start tried, even
with that wait. execFile reports such a child with `err.signal` set and
`err.killed` false, which tells it apart from one killed by its own timeout.
The debugger rule in `devtools.js` tries an aborted call once more.

Issue [#1248](https://github.com/rorygallagher2024/glasshouse/issues/1248)
shows the same assertion on an OLED65CX9LA, from the curl or wget the
IPTV worker starts: the worker itself goes on and reports the failed
download. A job's later downloads start from the previous one's exit
callback, the case that aborted every time, and its first is the process's
first child, as the first `iptables` call at server start was. The worker
waits a turn before each one and tries one aborted before any of its body
arrived once more.

A CX (OLED55CX3LA, webOS 5.6.2, firmware 04.64.00, node 8.12.0, libuv
1.19.2) aborted 24 luna calls in 45 minutes. A core of such a child shows
why: LG's node registers a fork handler, not in libuv itself, that takes
`uv_default_loop()`, calls `uv_close` on its handles and sets up its signal
and async handles again. A handle already closing at fork time fails the
assertion. A child that has just exited is one: node closes its process
handle in the exit callback, and the close completes in the loop's closing
phase. `setImmediate` runs before that phase, a timer after it. Of 900
`/bin/true` starts, three running at a time, each started from another's
callback: 9 aborted started at once, 8 from `setImmediate`, none from
`setTimeout(fn, 0)`. Every start through `lib/children.js` now comes from a
timer. A start that does not go through it can still abort.

On 0.192.0 a G1 (OLED65G13LA) still logged five of these in 1.4 s (#2609):
only the luna calls and a few others went through `lib/children.js`, and about
40 starts of one-shot programs did not (`systemctl is-active` for each
service, `du`, `df`, `ps`, `dmesg`, curl, the bind mounts). They now go through
`children.execFile`, which starts each from a timer and starts it once more if
it still aborted.

## A closed palmbus socket that kept the server busy (B8, webOS 4.4.3)

On an OLED65B8SLC (node 0.12.2) the server was found running at 100% of a
core and closing about one request in ten without an answer. Three IPTV jobs
had failed with `write EPIPE` a few minutes before; whether the two are
connected is not known. `/proc/<pid>/fdinfo` of its epoll descriptor
listed one number, on every one of 40 looks, that `/proc/<pid>/fd` no longer
had: a socket the server had closed and a child still held. Sampling the
program counter found the time in libc's `syscall` (how this node calls
`epoll_wait`) and `clock_gettime`, almost none in JavaScript.

Node 0.12 keeps its palmbus handle after a call times out, but single
connections still close. Eight of its ten long-running children held 12 or more
of the server's sockets, the other two one each. Started through `sh`, which closes them
(`withoutInherited` in `lib/children.js`), they held none, at about 5 ms more
for each start, and the server went back to 1% of a core.

On an OLED42C24LA (webOS 9.2.2, node 16) the server ran at 95% of a core from
the moment the TV woke. The stand-in for LG's voice service, which runs while
**Voice Control & Microphone** is off, had been started without that and held 21
of its sockets. Restarting the server cleared it. Recordings and timeshift were
started the same way and are now guarded too.

## Which cgroup the Homebrew Channel's start-up runs in (webOS 6 and 9)

Processes started by the Homebrew Channel's start-up (`/var/lib/webosbrew/startup.sh`
and the hooks it runs) inherit the systemd cgroup of the LG service that ran it.
On a 50NANO756PR (webOS 6, #1355) that was `webapp-mgr.service`, holding the
Glasshouse server, dropbear and telnetd; changing some settings, background
services and Promotions & tips among them, restarted it, which killed all three
until the TV was unplugged. On a C2 (webOS 9.2.2) they are in
`ls-hubd.service`, the Luna hub. `systemd-run --scope` (systemd 250 on the C2)
moves a command into a transient scope of its own.

## Frames of a page of ours (B8, webOS 4.4.3)

Read on the radio screen (a full-screen WebGL canvas in the TV's own page),
24 December 2026, with `requestAnimationFrame` times and `/proc/interrupts`:

- A still page gets 60 frames a second, all 16.7 ms apart. One that draws gets
  49 to 50: 16.7 ms four times, then 33.3 ms. `osd_irq` and `DE2IPC` counted 100
  a second at the time, on radio and on an HDMI input without a signal. Not read
  with a 60 Hz source.
- A drawing page sometimes got 60 instead, until the station was next changed. What
  decides it is not known: it went either way with the words over the drawing
  hidden, still or moving.
- Movement by the time between frames then looks uneven, as the TV takes the
  frames at an even 20 ms. `radio-scene.js` moves by the usual time instead.
- The drawing is not the limit: 960x540, half the lines or no panes took as long
  a frame as 1920x1080 with everything (about 22 ms with a `readPixels` to wait
  for it, 16 ms with nothing drawn).
- Behind the guide it cost the scrolling. With Down or Up held for 3.5 s in the
  compact guide, 20 or 21 frames came more than 34 ms after the last with the
  drawing at half speed, itself an uneven 22 to 23 a second. With it held still
  there were 3 to 7. The first time through the list is slow either way, as the
  logos load. The drawing was therefore held still behind the guide and the channel
  list for a while. Measured again on 27 December 2026 (B8, wireframe, a step every
  80 ms for 2.5 s), half size cost the scrolling little more than that, so it now
  goes on there at half size as well. Late frames, with those over 42 ms in brackets:

  | Behind | Held still | 960x540 | 1920x1080 |
  | --- | --- | --- | --- |
  | Channel list | 33 (20), 35 (19), 32 (18) | 36 (25), 34 (24), 36 (19) | 36 (21), 36 (22), 35 (20) |
  | Guide | 29 (5), 27 (10), 26 (10) | 29 (11), 29 (9), 26 (9) | 29 (13), 30 (14), 27 (13) |
- Behind Glasshouse Bar, with the Bar's focus moved every 70 ms for 3 s as by the
  wheel, the radio page's late frames (more than 25 ms after the last), two runs each:

  | Drawing and Bar | B8, webOS 4.4.3 | C2, webOS 9.2.2 |
  | --- | --- | --- |
  | 1920x1080, as it was | 19, 21 | 3, 3 |
  | 1920x1080, a layer for each of the Bar's tiles | 12, 11 | 0 |
  | 960x540 | 15, 14 | not measured |
  | 960x540 and the layers | 7, 7 | 0, 0 |
  | 640x360 and the layers | 11, 9 | not measured |
  | Not drawn, and the layers | 5, 4 | not measured |

  Drawing every second frame instead was no better than every one. With the Bar
  open and at rest there were 3 to 9. The layers did not make the Bar slower to open.
- Runs like these differ a lot, so the versions were then compared by turns, four
  each, on the B8 with the wireframe (late frames in 2.6 s):

  | Version | Late frames |
  | --- | --- |
  | As it was | 19, 19, 21, 17 |
  | 960x540 and the layers | 16, 13, 12, 9 |
  | Also with the tile in focus enlarged at once, not over 100 ms | 6, 6, 7, 9 |
  | Also without the Bar's caption and shade | 7, 9, 7, 6 |

  The Bar already enlarged tiles at once for steps under 100 ms apart. It now does
  so under 250 ms, as the wheel's steps are often further apart than 100 ms.
- Half size (960x540) remained visibly softer on the thin waveform line and still
  dropped frames while scrolling overlays with the wheel, whereas not drawing
  WebGL at all gave the lowest late-frame counts above. Fading out in WebGL over
  220 ms also kept the shared `WebAppMgr` busy while overlays were opening on a
  B8 (pushing Bar and Settings presses past `barpress.js`'s 700 ms retry window).
  `radio-scene.js` now keeps full 1920x1080 resolution, stops WebGL immediately
  on `blur` or menu open, fades the canvas with CSS `opacity` (0.3 s) while
  keeping audio tracking synced in the background, and resumes cleanly when
  uncovered.
- The page inspector's `Page.captureScreenshot` gives a 1920x1080 picture of the
  page, WebGL included, though the TV's own capture has no picture of it.

## The refresh rate of pages and menus (C2, webOS 9.2.2; B8, webOS 4.4.3)

Whether Glasshouse's own pages and screen savers can be drawn at 120 frames a
second on a 120 Hz panel. 24 December 2026, OLED42C24LA and OLED65B8SLC. On the
C2 they can, by changing one number in the running kernel's memory. No setting
does it. 60 instead of 50 can be had on both without that.

The panel refreshes twice for each frame of the menu layer:

| What is on | TV | Refreshes a second | Frames a second |
| :--------- | :- | -----------------: | --------------: |
| A page of ours, no video before it | C2 | 100 | 50 |
| The radio screen | B8 | 100 | 50 |
| The page over a 60 fps clip | C2 | 120 | 60 |
| The page over a 120 fps clip | C2 | 120 | 60 |
| The page after the clip was taken away | C2 | 120 | 60 |

- Refreshes are `osd_irq` in `/proc/interrupts`. Frames are
  `/proc/lg/fbdev/fb0/flip_cnt`, which counts the pictures the TV really showed
  and does not depend on what a page says. The B8 has no `flip_cnt`: its frames
  are the page's own `requestAnimationFrame` count.
- Over 50, a page still starts its frames 60 times a second, so one in five has
  no refresh to go to: gaps of 16.7 ms, four times, then 33.3 ms. At 60 every
  gap was 16.7 ms.
- The clips were 1920x1080 H.264, muted, looped and full screen behind the page
  in a `<video>`. `com.webos.service.videooutput/getStatus` gave `frameRate` 60
  and 120 for them, so the TV does take 120 fps video.
- The rate the last video left behind stays: 60 went on after the clip was gone.
- The web engine is not the limit. A QML app that asks for its next frame as
  soon as one is shown also got exactly 60, over the 120 fps clip too. The
  window system's drawing thread waits in the kernel's `FBDEV_FlipFBImage`.

In the C2's kernel (5.4.268-320), read from the TV's flash:

- The driver counts refreshes and lets a frame through on every second one. Its
  log calls these "real vsync" and the ones between "fake vsync".
- The number it divides by is worked out once, as the driver starts: 2 where the
  menu layer refreshes at 120 Hz, 1 at 60 Hz. No setting, signal or video changes
  it later. Read from the running TV it was 2.
- `user_flip_opt` in `/proc/lg/fbdev` has nothing to do with it, and neither
  `/proc` nor the driver's `ioctl`s were seen to set it.
- So a 120 Hz source should leave the C2's menus at 60. This was not tried. An
  OLED55A2 is reported to draw them at the full rate over a 1080p 120 Hz signal
  (#1025), so other drivers differ.
- The B8's driver (kernel 4.4.84-150.glacier.2) has no such number: it lets a
  frame through on every refresh.

### 120 frames a second on the C2

Three things hold it back, each found once the one before was lifted. All of
them were changed in memory or under `/run`, so a restart puts them back.

1. The driver's number, from 2 to 1, written through `/dev/mem`.
2. The window system waits 5 ms before it draws again. That is Qt's own
   `QT_QPA_UPDATE_IDLE_TIME`, set to 0 for `surface-manager-daemon.service`,
   which has to be started again.
3. The web engine's own 60 a second, for pages only: `--disable-frame-rate-limit`
   in `WAM_EXTRA_FLAGS`, then `webapp-mgr` started again, which closes every app.

| Drawn | Changed | New pictures a second | Processor | Graphics |
| :---- | :------ | --------------------: | --------: | -------: |
| Pelagia, moving on every frame | nothing | 60 | | |
| Pelagia, moving on every frame | 1 | 88 | 7% | |
| Pelagia, moving on every frame | 1 and 2 | 120 | 9% | |
| Radio wireframe | nothing | 60 | 28% | 19% |
| Radio wireframe | 1, 2 and 3 | about 111 | 64% | 39% |

- Pelagia's 120 is `flip_cnt` and the saver's own `frameSwapped` count, which
  agree. Putting the number back to 2 took it to 60 at once.
- A saver has to move on every shown frame, from the clock, in `onFrameSwapped`.
  One that moves by a `NumberAnimation` stops at about 75, as Qt moves those on
  a 16 ms timer. Pelagia, Tesseract, Fireworks and Harmonograph as they ship got
  62 to 75, measured over the moving radio screen.
- With the web engine's limit off, `flip_cnt` reads about 120 whatever a page
  draws, so it proves nothing there. The wireframe drew 119.4 a second by its own
  count, and 93% of the refreshes had a new picture.
- With its limit off, the web engine does not wait for the screen: a page's
  `requestAnimationFrame` ran 240 to 390 times a second. A page has to hold itself
  back, and every other app on the TV would run as fast. Most of the added
  processor time is this: it was as high with the wireframe held to 60.
- Radio played with all three in place. In an earlier try, with the web engine
  started again before the window system, no channel would play until the TV
  was restarted. Why is not known.
- The number's place in memory differs with each firmware, but the driver's own
  code gives it away: `FBDEV_SyncWithVsync`, whose address is in
  `/proc/kallsyms`, loads the count of refreshes and the number, and divides one
  by the other within its first instructions. Both places read from there on the
  C2 were the ones found by hand. So other firmware, and other 64-bit models with
  the same driver, can be recognised without a list. Not tried on any other TV.
- Before writing, check that those instructions are the ones expected, that the
  number is 1 or 2, and that the count goes up with the refreshes. A wrong write
  can stop the TV until it is restarted.

- The window system and the web engine can be started again in standby. The TV
  stayed in standby and woke as usual.
- Moved on every frame, Tesseract and Fireworks also reached 120 on the C2. What
  each costs is on the [120 frames a second](../../120hz.md) page.
- On the B8, Pelagia moved the same way got about 40 a second over the radio
  screen, so 120 is out of its reach though the driver allows it.
- On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96, Linux 6.12.44-352,
  Weston 10, Chromium 132), `/dev/mem` and `/dev/kmem` are absent
  (`memory_open`'s `devlist` has null entries for minors 1 and 2), but
  `/dev/lg/sys0` (`SYS_Mmap`, `remap_pfn_range` with cached `vm_page_prot`) maps
  physical kernel memory without range checks, and `ekp=on` does not protect the
  divider in `.data`. `/proc/iomem`'s `Kernel code` starts at `_stext` (no
  4096-byte page gap as on Linux 5.4). `FBDEV_SyncWithVsync` matches the same
  ARM64 pattern, and writing `1` to the divider doubles `drmWaitVBlank`
  immediately (`49.96` → `99.92` Hz at 100 Hz `osd_irq`).
- `lg1k_connector_get_modes` exposes hardcoded 60.000 Hz modes, and
  `libweston-10`'s `weston_output_finish_frame` schedules each repaint at
  `stamp + 16.667 ms - repaint-window` (default 7 ms → `stamp + 9.67 ms`,
  capping flips at 50/60 fps even with divider 1) and skips ahead by 16.667 ms
  if `next_repaint - now < -1 ms`. Setting `repaint-window=16` under `[core]` in
  a `/run` copy of `weston.ini`, loaded via a `/run` copy of
  `/usr/bin/surface-manager.sh` and a systemd drop-in for
  `surface-manager-daemon.service`, unlocks 1:1 flips with `osd_irq`: Pelagia,
  Tesseract and Fireworks reached 119.9 fps at 120 Hz `osd_irq` (Pelagia
  119.5 fps at `repaint-window=15`; all three 99.9–100.0 fps at 100 Hz
  `osd_irq`). `QT_QPA_UPDATE_IDLE_TIME=0` is not needed there.
- `WebAppMgr` (Chromium 132, Ozone Wayland) stays running across a
  `surface-manager-daemon` restart and caps web pages (JS
  `requestAnimationFrame` and CSS `@keyframes`) at 60 fps (`59.2`–`59.6` fps)
  with divider 1 and `repaint-window=16` until `--disable-frame-rate-limit` is
  added to `WAM_EXTRA_FLAGS`; with it, a `transform: translate3d` page reached
  112.8 fps (58–61 flips per 0.5 s steady-state, `rAF` ~551 Hz) and a CSS
  `@keyframes` animation 117.3 fps (adding `--disable-gpu-vsync` gave no gain:
  108.0–113.1 fps).

### 60 instead of 50

A muted 60 fps clip behind the page moves the TV to 60, and it stays there after
the clip is gone.

| B8, radio wireframe | Refreshes a second | Frames a second |
| :------------------ | -----------------: | --------------: |
| Before | 100 | 49 |
| With the clip | 120 | 58 |
| Clip gone, the station chosen again | 120 | 60 |

- On the B8 the clip takes the player from the station. The sound stopped for
  some seconds and came back by itself once the clip was gone, so the clip has to
  play before the station starts.
- Memory left was the same, 240 MB.
- It lasted through five minutes in standby and through waking: 120 refreshes a
  second in both.
- A black 320x180 H.264 clip is enough, and is 7 KB for 3 seconds. 0.8 seconds
  of it moved the TV each time. A 640x360 one did not move it, on the one try.
- A 50 fps clip moves the TV back to 100 refreshes, so either can be tested.
- The same count tells the refresh rate at any time, two reads apart. A 50 Hz
  channel gave 100 a second on both (over the internet on the C2, by satellite on
  the B8), radio and Glasshouse's pages 120. The Metrics tab shows it. Not read
  with a 24 fps film or with VRR on.
- The C2 woke once at 100 refreshes. A 120-frame saver then got 100, and 50
  without the change. The clip before a station took it to 121.
- Not tried: a change of source.

## Process priority (`nice -10`) on the C2 and B8

Measured on 29 December 2026 on an OLED42C24LA (webOS 9.2.2) and an
OLED65B8SLC (webOS 4.4.3):

- **LG's scheduling hierarchy:**
  - C2 (webOS 9.2.2): `gal_renderd` runs at `RR 1`; `webos-bluetooth`,
    `wowplay`, `bootd` and `rmt-uta` at `NI -20`; `com.webos.app.hdmi1..4` and
    `com.webos.app.livetv` at `NI -19`; `pulseaudio` at `NI -11`.
    `surface-manager`, `WebAppMgr` (main and renderers) and `tvweb.js` all run
    at `NI 0`.
  - B8 (webOS 4.4.3): `se-kadpd` runs at `FF 1`, `qosm` at `RR 2`, `bootd` and
    `avf` at `NI -19`, `pulseaudio` at `NI -11`. Idle preloaded `WebAppMgr`
    overlays (`homebar`, `inputbar`, `settingsbar`, `habar`) are placed in
    `SCHED_IDLE` (`IDL`) while hidden.
  - Both TVs ship `/bin/nice` and BusyBox `renice`. `NI -10` sits below audio,
    HDMI/Live TV, Bluetooth and GPU processes, and above normal `NI 0` apps.
- **Interleaved `NI 0` vs `NI -10` measurements** (4 idle rounds; 3 busy rounds
  with four `NI 0` CPU loops saturating all 4 cores; overlay times from
  `NL_APP_LAUNCH_BEGIN` to `NL_VSC visible:true`; `tvweb.js` runqueue wait from
  `/proc/<pid>/schedstat`):
  - **Idle TV:** `tvweb.js` runqueue wait across 20 loopback `/api/homebar`
    calls dropped from `10.14 ms` to `2.08`–`3.61 ms` on C2 and from `5.72 ms`
    to `0.04`–`1.21 ms` on B8, but wall time was unchanged (`260 ms` on C2;
    `630` vs `610 ms` on B8) and overlay open times did not improve (C2
    `inputbar` `219.6` vs `216.0`–`237.6 ms`, `settingsbar` `233.4` vs
    `230.5`–`250.3 ms`; B8 `homebar` `445.0` vs `432.6`–`450.1 ms`, `inputbar`
    `352.5` vs `343.5`–`344.6 ms`).
  - **Busy TV (all 4 cores saturated at `NI 0`):** `tvweb.js` runqueue wait
    dropped 20–40× (`22.54` → `0.56 ms` on C2; `6.49` → `0.33 ms` on B8),
    saving about `8 ms` per API call on C2 (`810` → `650 ms` for 20 calls) and
    `2.5 ms` on B8 (`1360` → `1310 ms`). Overlay open latency on C2 was still
    unchanged (`inputbar` `374.2` vs `384.4`–`388.4 ms`, `settingsbar` `406.3`
    vs `408.1`–`412.4 ms`), because `sam`, `WebAppMgr`'s main/GPU process and
    `surface-manager` remain at `NI 0`.
- **Decision:** Not adopted. Normal-use latency is unchanged, overlay opens are
  unaffected even under saturation, and running `tvweb.js` at `NI -10` would
  propagate `-10` to spawned children (`luna-send`, workers) unless every child
  explicitly resets its priority (for example `iptv.js`'s relative `nice -n 19`
  would land at `+9` instead of `+19`).
