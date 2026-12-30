# TV research: Power, standby, boot and timers

Active Standby, suspend, clocks, time zones, sleep and auto-power-off timers, Wake-on-LAN, cold boot app startup, switch-off logo, USB socket power and Energy Saving.

Back to the [TV research index](../TV-RESEARCH.md).

## The TV's 12 or 24 hour clock (webOS 4.4, 7.6, 9.2)

`com.webos.service.systemservice/getPreferences` with `keys: ["timeFormat"]`
reads `timeFormat` (`"HH12"` or `"HH24"`) from `/var/luna/preferences/systemprefs.db`.
On an OLED65B8SLC (webOS 4.4.3) and an OLED42C24LA (webOS 9.2.2) set to the UK
(`en-GB`, `Europe/London`), `/etc/palm/defaultPreferences.txt` seeds
`systemprefs.db` with `"timeFormat": "HH12"`, and LG's Settings app
(`com.palm.app.settings`) has no switch for it (its own menus read
`localeInfo.clock: "locale"`). `systemservice/getPreferenceValues` with
`key: "timeFormat"` lists `["HH12", "HH24"]` on both TVs, and
`systemservice/setPreferences` with `timeFormat: "HH12"` or `"HH24"` updates
`TimePrefsHandler` in `/usr/sbin/LunaSysService` and persists the choice in
`systemprefs.db`. The clocks Glasshouse draws follow it, and a TV that answers
without `timeFormat` is taken as 24-hour.

## The time service's sources (webOS 4.4.3, B8; webOS 9.2.2, C2)

`com.webos.service.systemservice/clock/getTime` with `{ "source": name }`
answers a source's time and priority: `manual` 0, `micom` 1, `broadcast` 2,
`sdp` 4, with `system` the clock itself and `systemTimeSource` the source it
follows; `ntp`, `rtc`, `local`, `network` and `user` are "not registered".
The higher number wins: the B8, with an aerial and a `broadcast` time
answering, followed `sdp`, as did the C2, which has no broadcast time.
`clock/setTime` with `source: "sdp"` sets the clock on both. A reporter's TV
answered every hourly `sdp` set and stayed about 6940 s out, the correction
the same each hour bar a few seconds a day of drift (#1201); what it follows
instead is not known yet.

## The clock since boot stops in suspend (webOS 4.4.3, B8)

With Quick Start, the B8 suspends in standby, and `/proc/uptime` and `/proc/stat`'s `btime` leave the suspended time out: rebooted at 07:47 UTC and put in standby twice, it gave its boot as 18:18 the same day. Time since boot, and a boot time worked out from it, are wrong on such a TV after its first standby.

## Timers stop in suspend (webOS 10.3.2, 75QNED80ARA)

Node's timers stop while the TV is suspended, and the wall clock runs on. With
Quick Start+, Glasshouse Home's page kept sending its heartbeat in Active
Standby, so a heartbeat check was pending at the suspend. After five minutes
off it fired as the TV resumed, 250 ms after the server saw the screen on in
one wake and before it did in another, and took the view, which had not yet
had a chance to beat, for hung (#1277).

## Switching off without Active Standby (webOS 4.4.3, 49SK8500PLA; webOS 5.6.2, OLED48CX8LC)

An LCD, and an OLED that is not running panel care, go from Active to Suspend
at once. Glasshouse logs `Active -> Suspend` and `TV switched off` 10 to 25 ms
apart, and the system is asleep after that: the clock since boot moved 2 s
across a 140 s standby, and the watchdog reported `resumed after 140s
suspended`. Home Assistant saw nothing of the "off" status published in those
milliseconds, only the broker's will once the connection had been silent for
its keepalive.

Changing the will as the TV switches off does not finish in that time either:
on the 49SK8500PLA, switched off at 20:09:39, the broker published the old
will, `offline`, at 20:09:54 (keepalive 10 s). The OLED48CX8LC did the same
twice: the reconnect with the new will was logged 3.3 s after the switch-off,
and the will that came out 15 s later was still `offline`. After a Wake-on-LAN
into Active Standby, which leaves seconds before it sleeps again, the change
did take and the will came out as `asleep`.

What a TV has written in its last moments before it sleeps stays in its send
buffer and goes out as it wakes. On the OLED48CX8LC an off published at the
reconnect just before it slept reached the broker a second before the TV's own
power answer, which showed Power off for that second.

An OLED running panel care (OLED48C31LA, webOS 11.2.0) goes Active to Active
Standby first and stays up for 6 to 15 s before Suspend, and its "off" arrives.

## Keeping a TV awake while off (webOS 4.4.3, B8)

The question was whether the B8 could stay reachable while switched off, as
the C2 does with LG's Stay connected (`general.alwaysOn`, Active Standby at
12.5 W). It cannot in any useful way.

- **Switching off passes through Active Standby**: screen off, everything
  running, at about **37 W** on an OLED65B8SLC (50 W on). With Quick Start+
  it then suspends to RAM, and the PSU clicks off. Panel maintenance after
  switch-off runs in that Active Standby state.
- **`com.webos.service.tvpower` takes votes.** Programs register with
  `power/registerSuspendRequest`, `registerPrepareSuspend` and
  `registerActiveStandbyRequest` (`{ clientName, subscribe: true }`), and
  answer with the matching `response…` method. `power/getClientList` lists
  them; besides LG's services, `homekit`, `physical-device-manager` and
  `webos-connman-adapter` ask for Active Standby, and the AirPlay module
  votes on suspend. homekit answers `{ "clientName", "ack": true|false,
  "timestamp" }`, echoing the request's timestamp.
- **Refusing to suspend does not keep it awake.** With a client registered on
  all three answering `ack: false` to suspend and `ack: true` to Active
  Standby, the next switch-off went from 37 W to 0 W and the TV booted from
  scratch when switched on again (uptime 156 s, power-on reason `remoteKey`),
  instead of resuming. A switch-off with no such client resumed with its
  uptime intact.
- Even held there, 37 W around the clock is about 0.9 kWh a day. The low-power
  awake state behind Stay connected arrived with LG's 2022 TVs (webOS 7).

## Standby power with Stay connected (webOS 9.2.2, C2)

With `general.alwaysOn` on and the TV switched off (`power/getPowerState`
reads Active Standby), an OLED42C24LA drew 11.9 to 12.2 W at the wall. The
processor is fixed at 1.4 GHz (the only frequency offered, `performance`
governor), and LG runs three of its four cores, switching cores on and off
itself (224 core starts in five hours). About 40% of those three cores was in
use: `ls-hubd`, `iconnectivity`, Glasshouse's server and YouTube kept ready.
None of it showed at the wall:

| Change | Draw |
|---|---|
| None | 12.0 W |
| Glasshouse's server and watchdog stopped | 11.9 to 12.2 W |
| Also down to two cores (LG kept bringing a third back) | 11.9 to 12.1 W |

`iconnectivity` cannot be stopped: `ls-hubd` starts it again on demand within
5 s. The load average of about 12 comes from a dozen of LG's driver threads in
uninterruptible sleep, not from work.

## Instant Boot Refresh and 4 h forced power-off (G4, C2, webOS 10.3.1, 9.2.2)

In LG's `tvpowerd` (webOS 7 and later), when uptime passes 24 h (stock threshold `1440` min), switching the TV off initiates an Instant Boot Refresh reboot (`rebootByOnRegular`) roughly two minutes later.

When the TV boots into Active Standby, `QuickBootdMgr::startActiveStandbyForcedOffTimer` checks whether `alwaysOn` is enabled. At ~11 s into boot, `settingsd` has not delivered the setting yet (which arrives at ~16.5 s). Because the in-memory flag is 0 at 11 s, `tvpowerd` arms a hardcoded 14,400 s (4-hour) forced power-off timer (`Forced Power Off Timer start(period:14400)`). When `alwaysOn: 1` arrives 5 s later, `setAlwaysOn` updates the flag but does not cancel the running timer. Exactly 14,400 s later (at 14,410 to 14,412 s of uptime), the timer fires and calls `powerOffActiveStandby("offByWarmWait")`, cutting power completely (`Active Standby -> Power Off`). This explains the 14,411 s cold power-off observed on the C4 below and on the C1 in #1199.

Entering Suspend (`setPowerState`) clears the timer. When `rebootByOnRegular` occurs inside the 5-hour Nightly power-down window (e.g. 03:00–08:00), the TV transitions to Suspend roughly two minutes later, clearing the timer and preventing the 4 h forced shutdown.

The refresh threshold is managed in memory via `luna://com.webos.service.qbd/getResetTime` and `com.webos.service.qbd/setResetTime {"timeMin": min}` (which forwards to `com.webos.service.aos`). Both answer `timeMin: 1440` by default. Raising `timeMin` dynamically pushes the threshold so that the reboot only fires during the nightly power-down window, avoiding daytime drops to Power Off (#1288).

## When a suspend times out (C2, webOS 9.2.2 and 11)

When tvpowerd asks its clients to get ready for Suspend and one does not answer in time, it restarts the TV instead, and the power-on reason is `rebootByTimeout`. The strings in tvpowerd on an OLED42C24LA name the client (`/power clientName: %s is no response`, `/power2 clientName: %s is no response`, `Prepare Suspend/Prepare Always Ready Timeout! Reboot To Suspend`) and the file it writes, `/mnt/lg/cmn_data/tvpower/timeout.log`. That is on flash, so it outlives the restart, which empties `/var/log/messages`. A C2 that had never timed out had no such file. `webos_offhistory` in the same folder records each switch-off time.

On an OLED55C21LA on webOS 11 (#1995), with Stay connected and a 01:00 to 06:00 power-down window, this happened at 01:00 every night and, now and then, a few minutes after a switch-off. The TV was then fully off through the window, booted from scratch into Active Standby at 06:00 (reason `alwaysOn`, about 40 s up), and the 4-hour forced power-off timer above cut power just after 10:00. On the two mornings it was switched on and off again before 10:00 there was no power cut. An OLED42C24LA on webOS 9.2.2 with the same window suspended at 01:00 and resumed at 06:05 with its uptime intact, so no timer started.

In tvpowerd, `startActiveStandbyForcedOffTimer` skips when it already knows Stay connected is on, but that skip leaves a running timer alone. `setPowerState` clears it on the way to Active (the TV switched on), and entering Suspend clears it. The `com.webos.service.qbd` test interface's `activeStandbyTime` only sets the length of the next timer, which starts about 10 s into boot. If the timer fires while the TV is not in Active Standby, it does nothing (`timer expired when state is not 'active standby'`).

On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96), `lib/btstandby.js` stopped both `webos-bluetooth-service` and `asc` (`inactive`, `/tmp/tvweb-bt-stopped` created) in Active Standby; waking the TV with the Magic Remote started both services again (`active`), removed `/tmp/tvweb-bt-stopped`, and left the pointer and buttons working immediately.

## The TV's time zone (C5, webOS 10.3.1)

`com.webos.service.systemservice/time/getSystemTime` gives the time zone with
the time: `localtime` as year, month, day, hour, minute and second, `utc` in
Unix seconds, `offset` in minutes (120 in Ljubljana in October), `timezone`
(`Europe/Ljubljana`), `TZ` (`CEST`), `isDST` and `timeValid`. `localtime` less
`utc` matched `offset`. Watch time works its offset out from `localtime` and
`utc`. Which of these fields older webOS versions give is not yet known.

## The browser's locale (C5, webOS 10.3.1)

With the TV's language set to Russian, the web app browser (Chrome 120)
reports `navigator.language` as `ru-RU`, but `Intl.DateTimeFormat()` resolves
to `en-US`, so `toLocaleDateString()` without a locale gives `Saturday` and
`October`. Given `ru` it gives `суббота`, and with a day `24 октября`.
Glasshouse Home names the page's language when it writes the date.

## The logo at switch-off (C2, webOS 9.2.2)

- With `other.lgLogoDisplay` `on`, tvpowerd goes through a step of its own
  before standby, `request power off logo`, and asks clients registered with
  `power2/registerPowerOffLogoRequest`. The compositor is one: it launches
  `com.webos.app.masterbrand`, a system UI drawn by
  `/usr/lib/qml/MasterBrand/MasterBrand.qml`, and passes on its answer
  (`responseOffLogoRequest(true)`) with `power2/responsePowerOffLogoRequest`.
- **tvpowerd waits about 3 seconds.** LG's logo takes 3.5 s and was cut off at
  3.1. From the request to `active standby`: 3.3 s with LG's logo, 0.2 s with
  the setting `off`, and 1.2 s with a drawing that answers after 0.9 s.
- **The compositor keeps the file it has loaded.** A drawing bind-mounted over
  it after LG's logo had shown once was not used until the TV restarted.
  Mounted before the first switch-off, it was.
- The file's path comes from configd (`com.webos.surfacemanager.systemUIManager`,
  `appinfo`). Changing it there was not tried: configd keeps the whole list
  through restarts and updates, LG's quick settings among it.
- An OLED65B8SLC (webOS 4.4.3) has no `MasterBrand`, no `lgLogoDisplay` and no
  such step: it goes dark at once.

## Switching off (C5, webOS 10.3.1)

`power/powerOff` with reason `remoteKey` switched the TV off, going Active,
Active Standby 3.3 s after the request, then Power Off 5.7 s later, but its
answer was taken as a failure: a second `powerOff` with reason `localKey` got
"com.webos.service.tvpower/power is busy". From Power Off, switching on with
the remote booted the TV from scratch (uptime 42 s), so the server started
again.

## Boot and app state (webOS 9.2.2, C2)

- The kernel command line has `snapshot resume=/dev/mmcblk0p51 criu_enabled`.
  Apps such as the home app and `com.webos.app.inputcommon` are checkpointed
  with CRIU and restored from it when killed; at boot the home app's copy in
  flash was rejected and it started fresh.
- `/usr/sbin/snapshot-boot-manager --remove` discards the memory image; the next
  boot is a slower "making" boot (`/sys/power/mode` reads `making`) that remakes
  it, and clears the CRIU copies in flash.
- `com.webos.service.capture/executeOneShot` with `{ path, method: "DISPLAY",
  width: 1920, height: 1080, format: "JPEG" }` saves what is on screen,
  including the home app.
- On a B8 (webOS 4.4.3) there is no `com.webos.service.capture`;
  `com.webos.service.tv.capture/executeOneShot` takes the same payload,
  answers `capturedWidth: 0` and still writes the file, and its picture
  includes the HDMI video, which the C2's leaves black.
- On a C9 (webOS 4.10.0) with LG Input Hook (`org.webosbrew.inputhook`, 1.5.1)
  started by its boot script, which injects `libinputhookpp.so` into
  `tvservice` with `ezinject`, `tv.capture/executeOneShot` answered "Device
  or resource busy" for every method from the first call after a boot, then
  stopped answering, through restarts and a power cut; `isLocked` said
  `false` and no other client called it. With the boot script moved aside and
  a restart, the same call worked.
- `luna-send` run from an SSH shell can print nothing for
  `com.webos.applicationManager` calls, while the same call from a node child
  process answers.
- The Web Browser (`com.webos.app.browser`, 2.0.7) hidden with `visible: false`
  bound over its `appinfo.json` no longer starts: `launch`, with or without a
  saved page's `params.target`, returns true and the system log has
  `NL_APP_LAUNCH_BEGIN` and nothing after it. Shown again, the same launch
  opens it. Other hidden LG apps (LG Channels, Media Discovery) still open.

## What the TV opens as it starts (G5, webOS 10.3.1)

Measured on 19 October 2026 on an OLED55G56LS, Quick Start+ off.

- **Every power-on is a cold start with Quick Start+ off.** The kernel
  restores a prebuilt snapshot (`/proc/cmdline` has `snapshot resume=...`,
  `bootd.log` `--Snapshot=YES`), and `/proc/uptime` restarts at each power-on
  from standby. The power-on is handled about 10 s in.
- **bootd chooses the first app.** It reads `/etc/palm/action-condition.json`
  (`com.webos.bootManager.actionConditionConfPath` unset): the `Input App`
  action launches the last input (`physicalLastInputApp` in
  `/var/luna/preferences/general`, Live TV by default). With
  `general.homeAutoLaunch` `on` and a power-on reason in
  `com.webos.service.tvpower.fullHomeBootingPowerOnReasons` (`aiKey`,
  `lastPowerOn`, `localKey`, `remoteKey`, `seniorHelp`), it shows its boot
  logo (`com.webos.app.bootlogo`, 10.6 to 16.8 s) and launches
  `com.webos.app.home` with `{"boot": true}` at 14.2 s; LG's Home logged
  `NL_HOME_SHOWN` (`launch_type` `bootingHome`) at 15.5 s.
- **With it `off`, LG's Home never comes to the front.** On the remote, bootd
  logged `homeAutoLaunch(off)`, showed no boot logo and had Live TV in front
  at 14.2 s; nothing launched `com.webos.app.home` until
  `com.webos.service.preloadmanager` preloaded it at 67 s, after the boot hook
  had mounted Glasshouse Home over it.
- **A restart from the menu or `reboot` is `micomPower`.** Not in the list:
  with `homeAutoLaunch` `on`, bootd still put Live TV in front at 14.9 s.
- **Writing `homeAutoLaunch`** through the settings service turns
  `checkHomeAutoLaunchValue` from `default` to `user`.
- **bootd logs the app it put in front** as
  `BootSequencer) '<id>' is foreground` in `/var/log/bootd.log`, which is on
  tmpfs and holds the current boot only.
- **The boot hook ran 31 to 36 s in.** Mounting and rereading took 8 s with
  LG's Home running in front, 1 to 2 s with it never
  started, and 10 s once. sam's `last_input_handler` relaunched Home 1 s after
  the hook stopped LG's Home in front, with nothing in front in between.
- **Wake-on-LAN did not wake it** from `Power Off` after a `powerOff`, on
  either interface, with `network.wolwowlOnOff` `true`.
- **With Quick Start+ off it powers off 4 to 6 s after Active Standby**, so
  a `powerOn` 6 s after a `powerOff` found it gone.
- **With Quick Start+ on**, a `powerOff` went to Suspend 5 s after Active
  Standby (`PowerOffReason` `oslbSaving`). Woken by the remote from Suspend,
  uptime carried on and the mount was still in place; bootd logged
  `homeAutoLaunch(on)`, launched `com.webos.app.home`, and Glasshouse Home
  was in front 0.76 s later.

## What the TV opens as it starts (G3, webOS 9.2.2)

Measured on 19 October 2026 on an OLED55G36LA.

- **With Quick Start+ on, a wake runs bootd too.** Woken by the remote from
  Suspend, it logged `homeAutoLaunch(on)` and launched `com.webos.app.home`
  with `{"boot": true}`: Glasshouse Home, still mounted, in front 1.3 s later.
  With auto launch `off`, bootd put the last input (HDMI 4) in front instead.
- **Wake-on-LAN is `wakeOnLan`,** and bootd stayed on HDMI 4 with auto launch
  `on`.
- **`fullHomeBootingPowerOnReasons` is missing** (`missingConfigs`); bootd
  opened Home on `remoteKey` and not on `micomPower`.
- **A cold start logs the first app** as on the G5: `'com.webos.app.hdmi4' is
  foreground` at 13.4 s, after `remoteKey` at 9 s.
- **Off and on again 6 s apart** goes Active, Active Standby, Active, with no
  boot: bootd runs and puts the last input in front, and the boot hook does
  not run.
- **The settings service gave no `quickStartMode`** for a `getSystemSettings`
  `quickStartMode` sent as the TV woke from Active Standby, twice; read
  seconds later it answered.
- **`powerOn` with `{"reason": "remoteKey"}`,** sent over SSH in Active
  Standby, wakes it as the remote does: tvpower and bootd log `remoteKey`.
- **Writing `homeAutoLaunch`** left `checkHomeAutoLaunchValue` at `default`,
  unlike the G5.
- **With Glasshouse Home first, the boot hook** started 30 s in and had it in
  place at 34 to 39 s, the screen saver mount after it.

## What the TV opens as it starts (C4, webOS 10.3.1)

Measured on 20 and 21 October 2026 on an OLED65C4PSA (firmware 33.31.68),
Quick Start+ on, Always Ready on, `homeAutoLaunch` `on`
(`checkHomeAutoLaunchValue` `user`).

- **It powers off 4 h after its last boot.** tvweb.log had
  `Active Standby -> Power Off` at 14411 s of uptime on both days, so the
  first power-on after that is a cold start even with Quick Start+ on.
- **bootd started on the last input at every power-on by `remoteKey`.** At a
  cold start it logged `homeAutoLaunch(on)` at 10 s and
  `'com.webos.app.hdmi3' is foreground` at 15 s, and launched no
  `com.webos.app.home`. Woken after 8 s in Active Standby, it logged
  `auto_home_launch(on) homeAutoLaunch(on)` and again launched only HDMI 3.
- **The boot hook** started about 41 s into the cold start and had Glasshouse
  Home in place 3 s later.
- **Switched on by Always Ready** the power-on reason is `alwaysOn`, which is
  not in `fullHomeBootingPowerOnReasons`.

## What the TV opens as it starts (QNED72B6B, webOS 11.1.0)

Measured on 26 October 2026 on a 50QNED72B6B (43.11.85), Quick Start+ off.

- **bootd put Live TV in front at 22 s** (`'com.webos.app.livetv' is
  foreground`), with `general.homeAutoLaunch` `off` and the power-on reason
  `remoteKey`.
- **The boot hook ran 41 s in**, after `rest-boot-done` at 39.6 s, and had
  Glasshouse Home mounted 4 to 9 s later.
- **LG's Home's id is reported in front once the hook has stopped it.** At
  44 s, while the hook had sam reread the mounted app, bootd logged `'com.webos.app.home'
  is foreground`, and `getForegroundAppInfo` gave `com.webos.app.home`, with
  Live TV still on screen and nothing of Home drawn. A check that the input
  bootd started on is still in front then opens nothing. Launching
  `com.webos.app.home` from there brought Glasshouse Home to the front.
- **With Quick Start+ on**, a wake by the remote from Active Standby or
  Suspend had Glasshouse Home in front with no Live TV before it.

## What the TV opens after Wake-on-LAN (G3, webOS 10.3.0)

Measured on 19 November 2026 on an OLED65G39LA (firmware 33.31.24) on
Wi-Fi, Quick Start+ on, `homeAutoLaunch` `on`, a PS5 on HDMI 2 with
SIMPLINK on.

- **Woken from Suspend by a magic packet the reason is `wakeOnWiFi`.**
  bootd launched `com.webos.app.home` as its first app and, 0.03 s later,
  the last input (`com.webos.app.hdmi2`, caller `com.webos.bootManager`),
  which was in front 0.2 s in; the PS5 woke over HDMI-CEC. Its `Input App`
  action ran because `Last App Booting` stayed off. With the remote
  (`remoteKey`) the same TV woke on Home with no input launched.
- **`Last App Booting` follows `firstAppByPowerOnReason`.** With
  `/var/luna/preferences/bootd.json`, a copy of `/etc/palm/bootd.json` with
  `wakeOnWiFi` and `wakeOnLan` mapped to `com.webos.app.home`, read after a
  reboot, a wake from Suspend logged `Trigger 'Last App Booting'` and
  `doExtAppLaunching`, had `com.webos.app.home` in front 1.1 s in and
  launched no input.
- **bootd reads `fullHomeBootingPowerOnReasons` once, about 10 s into a
  boot.** `com.webos.service.config/setConfigs` adding `wakeOnWiFi` returned
  true and `getConfigs` gave the new list, but a wake still launched the
  input; after a reboot bootd's own request at 10.2 s still got LG's list,
  though `getConfigs` gave the new one later.
- **A magic packet sent to the TV's IP address does not wake it** from
  Suspend: the sender has no ARP answer for it. Sent to the network's
  broadcast address it woke in about 3 s.
- **Auto Power Sync (`simplinkAutoPowerOn`) is not what wakes the device.**
  The input put in front does.

## What the TV opens as it starts (C9, webOS 4.10.0)

Measured on 27 October 2026 on an OLED65C97LA, Quick Start+ on.

- **bootd takes the first app from its own config.** `/etc/palm/bootd.json`
  has `common.firstApp.firstAppInNormal` `{LAST_INPUT_APP}`, and
  `common.firstAppByPowerOnReason` maps reasons to apps: `netflix`,
  `amazon` and `ivi` to those apps, `remoteKey` and `localKey` to
  `{LAST_APP}`. A reason not listed takes `firstAppInNormal`. Both
  placeholders came out as the last input (`utp.externaldevice/getLastInput`,
  `HDMI_2`, kept in `/var/lib/eim/lastinput`), whatever app was in front at
  the switch off.
- **`/var/luna/preferences/bootd.json` replaces it.** bootd's constructor
  checks it with `access()` and parses it instead of the file in `/etc`, not
  on top of it, so it must be a whole config. It is read once, as bootd
  starts: a cold start is needed, and a Quick Start+ wake uses what was read.
- **An app as the first app.** With `firstAppInNormal`, `remoteKey`,
  `localKey` and `wakeOnWiFi` set to Luma (`com.ecklf.luma`) and `hdmiCec` to
  `{LAST_INPUT_APP}`, a Wake-on-LAN from Suspend opened Luma through
  `com.webos.coverUI/open` 0.34 s after Active, and the last input (HDMI 2,
  a PS5 woken by it over HDMI-CEC) was not opened at all. The TV closes
  Luma at each switch off, so this is a fresh start: its window was up 1.3 s
  after the launch.
- **A cold start is slow for an app installed in developer mode.** bootd
  launched Luma 15 s in, got no reply from sam within 5 s three times
  ("Fail to launch firstApp. Retry") and gave up; sam had its launch points
  at 45 s (bootd's `listLaunchPoints`), and Luma was in front at 52 s. LG's
  Home and `com.webos.app.inputcommon` were restored from snapshots at 3.8 s,
  and with the last input as the first app the input was in front at 15 s.
- **Writing the settings service's `general.lastInputApp` and
  `physicalLastInputApp`** to an app changed nothing: bootd still asked
  `getLastInput`, and the TV wrote HDMI 2 back.
- **The power-on reasons seen:** `remoteKey`, `wakeOnWiFi` (Wake-on-LAN over
  Wi-Fi), `micomPower` (a restart or the power cable), and `hdmiCec` among
  the names `tvpowerd` knows.

## Auto power off (`time.automaticStandBy`)

Read on a C2 (webOS 9.2.2) and a B8 (webOS 4.4.3), both sold in Europe.

- Hours as text: `"0"`, `"2"`, `"4"`, `"6"` or `"8"`, all described as visible
  and active on both. The C2 was on `8` and the B8 on `4`.
- `nopd` runs it from `/etc/palm/nop-conf.json`: a toast 5 minutes before, an
  alert 1 minute before, then `tvpower` `powerOff` with reason `autoOff`. `0`
  matches no policy. `4` has a policy of its own (`automaticStandbyDefault`)
  that ends 15 minutes early.
- `com.webos.service.nop/getTimerInfo {"subscribe":true}` lists the timers
  running, each with its length in seconds. Without `subscribe` it is refused.
  While the TV was on, each value written with `setSystemSettings` replaced the
  timers within 3 seconds, on both TVs:

  | Value | Toast | Alert | Power off |
  | --- | --- | --- | --- |
  | `0` | none | none | none |
  | `2` | 6900 | 7140 | 7200 |
  | `4` | 13200 | 13440 | 13500 |
  | `6` | 21300 | 21540 | 21600 |
  | `8` | 28500 | 28740 | 28800 |

- The policies need home mode and hotel mode off. In Active Standby the C2 ran
  none of them.
- The same file has the shutoff after an On Timer start (`autoOff2HourOnTimer`):
  2 hours on the B8 and 4 on the C2, each ending 2 minutes early. Japan has its
  own setting, `noOperationAutoOff` (3, 6, 12 or 24 hours).

## The USB sockets' power

Read on a C2 (webOS 9.2.2, kernel 5.4) and a B8 (webOS 4.4.3, kernel 4.4).

- In Active Standby the C2 keeps every socket powered. The B8 is there for
  about 5 s before Suspend, in which nothing can be read.
- **Each socket's 5 V has a switch, a GPIO**: 1 is on, 0 is off. LG's
  `libdile_gpio.so.1` gives the number by name, `GPIO_WR_USB1_CTRL` to
  `GPIO_WR_USB3_CTRL`, through `DILE_GPIO_GetGPIOPortNum(name, int *)`: 97, 22
  and 44 on the C2, and 90, 95 and 14 on the B8. All are exported in
  `/sys/class/gpio`.
- On the C2, clearing 22 stopped a phone charging and took it off the bus, and
  setting it brought it back. Not tried on the B8.
- LG's device manager writes the same switches (`UsbPortManager::setUSBVbus` in
  `libpdm-plugin.so.1`), and its `resetVbus` method clears one for up to half a
  second. The permission files name `getUsbPowerControl` and
  `setUsbPowerControl`, but the C2's service has neither.
- `/etc/usb_port_map_o22.conf` on the C2 has the devices of each socket in the
  order of those names: `5-1` and `6-1`, `7-1` and `8-1`, `3-1` and `4-1`. The
  fourth, `1-1` and `2-1`, has the TV's own Wi-Fi and Bluetooth, and no switch.
  The same file has another order for sets with a hub inside. The B8 has no
  such file; its Wi-Fi and Bluetooth are `043e:3106` on `generic-ehci.2`.
- **The power bit of a root hub's port does not cut the 5 V.** With
  `ClearPortFeature(PORT_POWER)` sent to all three sockets of the C2, a phone
  still charged, though the TV no longer saw it.
- On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96, Linux 6.12.44), neither
  `/etc/usb_port_map_*.conf` nor `libdile_gpio.so.1` exists (`libhal_gpio.so.2`
  and `libpanel_libs_gpio.so.1` are present instead).

A C1 has no `/etc/usb_port_map_*.conf`. Two owners found its switches (#2472,
#2594), on webOS 6.5.3, firmware 03.53.45. On an OLED65C17LB
(`board_type` `O20_DVB` in `/var/run/nyx/device_info.json`, where
`getSystemInfo` answers `O20N_DVB_EU`):

| Socket | Switch | High speed | Full speed |
| --- | --- | --- | --- |
| USB 1, side | 90 | `4-1` | `8-1` |
| USB 2, upper back | 95 | `3-1` | `7-1` |
| USB 3, lower back | 86 | `2-1` | `6-1` |
| The TV's own Wi-Fi and Bluetooth, `043e:3110` | none | | `5-1` |

- A receiver was seen on each full-speed path and a drive on each high-speed one.
- Each switch took the power from a phone in its socket and gave it back, in
  standby too.
- On an OLED65C1PUB (`board_type` `O20_ATSC`, and `O20N_ATSC_US` from
  `getSystemProperties`) the switches and the
  high-speed paths are the same, and USB 1 is `8-1` at full speed. Its Wi-Fi and
  Bluetooth are `043e:310e`, on `5-1` too.

The B8 (OLED65B8SLC, `board_type` `M16P_DVB`) has no such file either, but its
device manager (`/usr/sbin/physical-device-manager`) has the places in itself, in
the order of the sockets, and `tv.model.usb1` to `usb3` in configd give each the
switch of its own number (`usb ctl1` to `usb ctl3`, the same on the C2):

| Socket | Switch | Super speed | High speed | Full speed |
| --- | --- | --- | --- | --- |
| 1 | 90 | `2-1` | `1-1` | `1-1` |
| 2 | 95 | | `4-1` | `7-1` |
| 3 | 14 | | `3-1` | `6-1` |
| The TV's own Wi-Fi and Bluetooth | none | | `5-1` | `8-1` |

- The table there leaves out super speed; `2-1` is the other bus of the same
  controller (`xhci-hcd.0`).
- Its own Wi-Fi was on `5-1`, as the table says. No device was in a socket, so
  neither the places nor the cut in power have been seen.

## Energy saving's Screen off step (B8, webOS 4.4.3)

Writing `picture.energySaving` `screen_off` turns the screen off, but it is a
step like the others and takes the place of the one chosen: from `max`, the TV
woke on `auto`. Writing another step from there wakes the screen.
`tvpower/power/turnOffScreen` turns it off and leaves the step at `max`;
writing another step after that does not wake it.
