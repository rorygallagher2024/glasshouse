# TV research: Platform internals and webOS versions

Palmbus, luna-send over SSH, Node TLS/HTTPS limits, system log, missing services/methods, Homebrew Channel packaging, webOS 2.2.3 full survey, webOS 10 to 11 upgrades, flash writes and temperature limits.

Back to the [TV research index](../TV-RESEARCH.md).

## Node ecdhCurve limits on webOS TVs (OLED48C11LB, webOS 6.5.3)

The [tv-specs](../tv-specs/index.md) table documents the node version per webOS
series. It lists node 12.x for C1 and G1. This C1 runs node v8.12.0 on
webOS 6.5.3, firmware 03.53.45. The observation differs from the table.

The tls layer forces prime256v1 for ECDH when ecdhCurve is unset on node
0.12 and 8.x. Node 0.10 has no ecdhCurve handling and keeps the OpenSSL
1.0.1 default. That default offers P-256 only.

The ecdhCurve option accepts one curve name on node 0.12 and node 8.0 to
8.5. It throws on a colon-separated list on those versions. Node 8.6.0
added list support. Node 0.10 has no tls.createSecureContext. Node 12 and
newer default to auto and already offer P-384 and P-521.

A TLS 1.2 server with an ECDSA P-384 or P-521 certificate refuses a client
that does not offer that curve. A P-256 certificate server refuses a
client that offers only P-384 or P-521. A local server test verified the
two directions.

## Methods and keys a TV does not have (webOS 6, A1; webOS 9.2, C2)

- An OLED55A16LA (webOS 6, firmware 03.53.45) answers `com.webos.service.audio/tv/getAudioInputProperty` with an unknown-method refusal; audiod logs `LS_NO_METH ... Couldn't find method` for each call (#1418).
- On an OLED42C24LA (webOS 9.2.2), `com.webos.service.audio/tv/getAudioInputProperty` returns `"none"` when idle and `"(null)"` (glibc null-pointer format in `/usr/sbin/audiod`) when an HLS/MSE web pipeline plays (such as BBC Four HD in Glasshouse Home), even while the DSP hardware decoder is actively decoding it under `/proc/aaudio/dsp0/dot_registry` (`dec_heaac` output pad reporting `channels=(int)2`, `rate=(int)48000`, `es=(bool)true`, `codec=(str)aac`). Each `dec_*` cluster also reports per-read `in0` compressed bytes and `out0` decoded PCM bytes (`passed`, reset on each read), whose ratio `in0 / out0 × out_channels × out_bits × out_rate` gives live compressed bitrate within ~1–2% (measured 125–127 kbps on a 128 kbps BBC Four HD AAC stream). Glasshouse reads `/proc/aaudio/dsp0/dot_registry` as a fallback when `getAudioInputProperty` lacks a codec, estimates bitrate on demand when `/api/audio` is opened, and falls back to `Playing (format not reported)` when an active pipeline still has no codec.
- Its `com.webos.service.tv.systemproperty/getSystemProperties` has neither `panelUsageTime` nor `lastCompensationTimestamp` ("Not found any keys"), and a C2 (webOS 9.2.2) answers `{"errorCode":"ERROR_06","returnValue":false,"errorText":"Invalid argument"}` for the same keys. Both give the panel hours from `com.webos.service.panelcontroller/getPanelUsageTime`.
- On webOS 5 and 6, a child aborted with libuv's `uv_close: Assertion '!uv__is_closing(handle)'` before running luna-send while another handle was closing; the A1 logged 314 of these over three days on 0.139 to 0.141 and none in the four days after 0.142.0, which starts each child from a timer (#1215).

## luna-send over SSH (webOS 9.2.2, C2)

Run over `ssh` without a terminal, `luna-send -n 1` exits 0 at once and
prints nothing, for any service; with `ssh -tt` it prints the reply, with
`\r\n` line ends. `getForegroundAppInfo` answers an empty `appId` while LG's
Home or Glasshouse Home is in front and in standby, and the input's app
(`com.webos.app.hdmi2`) while an input is.

On the office G3 (webOS 9.2.2, 26 November 2026) the call itself was not
always made either: `applicationManager/launch` for the web browser, Live TV,
Glasshouse Home with launch parameters, and `tvpower/turnOnScreenSaver`, sent
without a terminal, each left the TV as it was on some tries and worked on
others, with no error. The same calls with `ssh -tt` worked every time, with
the app named in front within a few seconds. A script that launches over SSH
uses a terminal and checks the app in front afterwards.

## Services a TV does not have (webOS 3.9.3, 43UJ750V; webOS 9.2.2, C2)

ls-hubd routes a call only to a service named on a `Name=` line of its
service files (`/usr/share/luna-service2/services.d`,
`/usr/share/dbus-1/system-services`); one line can name several, separated by
`;`. On a C2 a call to an unlisted service, such as `com.webos.service.acb`,
answers "Service does not exist" at once. On a 43UJ750V (webOS 3.9.3) a call
to an unlisted one, such as `com.webos.service.audio` or
`com.webos.service.videooutput`, gets no answer: luna-send waits out `-w` and
logs "Shutting down with unsent QueryName message", and ls-hubd logs
`LSHUB_NOT_LSTED` "Service not listed in service files" as an error (#1112).
A 55SJ800V-ZB (webOS 3.9.3) answered the same way, with nothing, for
`com.webos.service.settings`, where it lists only `com.webos.settingsservice`
(#1137), so a TV that old never says "Service does not exist" for a renamed one.

## The system log (webOS 5.6.2, CX; webOS 10.3.1, C5)

- On the CX, `/var/log/messages` gets only the `NL_*` messages named in
  `/etc/PmLogDaemon/whitelist.txt`. A context raised to debug with `PmLogCtl`
  writes nothing more there, and a native app's stdio is `/dev/null`.
- The C5 keeps its system log in `/var/log/dbg-log` as well as
  `/var/log/messages`; QML errors are in the first.

## Installing Glasshouse's own package (G3, webOS 9.2.2)

- `appInstallService/dev/install` with `ipkUrl` set to a local `.ipk` of
  `io.github.rorygallagher2024.lg-webos-dashboard` replaced the app in about
  1.5 s, with the server, run from `/var/lib/tvweb`, left running. The package
  has no services, so nothing lost root.
- The app was open at the time and the install closed it; the TV went back to
  Home.
- Network-input key codes (`networkinput/test/sendKeyCode`) did not reach the
  Glasshouse app's page; key events written to the remote's input device
  (`LGE RCU`) did.

## "ipk verified failed" (webOS 5)

- webOS 5's `appinstalld` passes a package to
  `com.webos.service.pkgverifier/verifyIpk`, which unpacks `control.tar.gz`
  with `tar` and takes any warning as a failure. The install then ends with
  `errorCode` -5, "ipk verified failed".
- GNU tar 1.17 warns of a file dated 1970 ("implausibly old time stamp") or
  later than the TV's clock ("time stamp ... is ... s in the future"). So a
  package with files dated 0 fails on every try, and a good one fails on a TV
  whose clock is behind. The log is in
  [lginputhook issue 38](https://github.com/Simon34545/lginputhook/issues/38)
  (webOS 5.3.0); a wrong clock was the cause in
  [SlopBro issue 87](https://github.com/throwaway96/slopbro/issues/87)
  (webOS 5.6.1).
- A C2 (webOS 9.2.2) has the same checker, but its `tar` is BusyBox 1.35.0,
  which gives neither warning: packages dated 1970 and 2030 both installed. A
  package cut short fails there with "IPK Extraction Failure".
- A B8 (webOS 4.4.3) has GNU tar 1.17, which warns in the same words, but no
  `pkgverifier`, so the packages install.

## Palmbus across webOS versions

Reports collected from the Server tab's compatibility prompts:

- **webOS 2.2.3 (49UF850V-ZB, `#2103`):** 60 calls over palmbus with 0 fallbacks; Privacy loaded in 0.02 s (down from 1.2 s) and Apps in 0.3 s (down from 1.8 s). Added to `tried`.
- **webOS 5.6.2 (OLED65CXPUA, `#1857`):** worked cleanly across remote navigation, volume, screen/TV power, input switching, picture modes, metrics and MQTT entities, with only `com.webos.service.audio/master/getVolume` falling back (`Message status unknown.`).
- **webOS 6.5.3 (OLED55C17LB, `#1844`):** worked with 14 calls falling back to `luna-send`: `audio/master/getVolume` and `panelcontroller` (`getPanelUsageTime`, `getOledCellInfo`, `getOledTconInfo`) refused; `admanager/getAdid` and `sdx/getHttpHeaderForServiceRequest` answered with differing shapes; `preloadmanager/setPreloadPolicy`, `applicationManager/listApps` and `getAppInfo`, `oledepl` (`getGlobalStressReduction`, `getTemporalPeakControl`), `settings/getSystemSettings`, `settingsservice/getSystemSettings` and `mrcu/getConnectionStatus` got no answer.
- **webOS 7.3.0 (OLED55A26LA, `#1873`):** worked for app launches with 13 fallbacks (`panelcontroller`, `audio/master/getVolume`, `apiadapter/tv/getChannelCurrentProgramInfo` refused; `bluetooth2/device/getStatus`, `settings/getSystemSettings`, `settings/getSystemSettingDesc`, `applicationManager/getAppInfo` and `launch`, `oledepl/getGlobalStressReduction`, `utp.boot/getLastChannelId`, `mrcu/getConnectionStatus` unanswered).
- **webOS 7.3.1 (OLED65C2PSC, `#1874`):** worked with no logged fallbacks, though enabling palmbus switched audio output from HDMI ARC to TV Speakers once.
- **webOS 7.6.0 (55NANO763QA, `#2088`):** enabling palmbus cut audio and froze Glasshouse; `com.webos.service.audio/master/getVolume` got no answer through palmbus.
- **webOS 7.6.0 (55NANO816QA, `#2187`), with the `master/*` bypass:** 32 methods over palmbus, no unclean ends, audio, app and input switching and Home Assistant normal; `preloadmanager/setPreloadPolicy`, `settingsservice/getSystemSettings`, `config/getConfigs` and `videooutput/getStatus` unanswered and moved to `luna-send`.
- **webOS 10.1.0 (OLED65C54LA, `#1868`):** `audio/master/getVolume` and `panelcontroller/getPanelUsageTime` refused, `settings/getSystemSettingValues` unanswered, and both HDMI ARC and internal speaker audio stopped after ~5 minutes.
- **webOS 10.2.2 (OLED55CS6LA, `#1871`):** ran 24 hours without issues with 5 fallbacks (`audio/master/getVolume`, `panelcontroller/getPanelUsageTime` and `admanager/getAdid` refused; `tvpower/power/powerOff` and `settings/getSystemSettings` unanswered).
- **webOS 10.3.0 / 10.3.1 (OLED42C34LA, 65UT81006LA, `#1999`):** worked cleanly on both TVs (`audio/master/getVolume` and `panelcontroller/getPanelUsageTime` refused on both, plus `admanager/getAdid` and `oledepl/getGlobalStressReduction` on C3).
- **webOS 10.3.1 (OLED55C24LA, `#1874`):** `crashd` logged `audiod__Linux Crash: audiod crashes at location libc.so.6(+0x21ca6)` on the first `com.webos.service.audio/master/getVolume` call over palmbus; `audiod` respawned ~0.5 s later on `tv_speaker`, dropping HDMI ARC.
- **webOS 10 (OLED65B33LA, firmware 33.31.61, `#2923`):** `com.webos.service.audio/UMI/connect` over palmbus returned `Message status unknown.` when IPTV radio started on Glasshouse Home, leaving optical audio silent after switching to HDMI (`com.webos.service.audiooutput/audio/getStatus` answered `{"returnValue":true,"audio":[]}` while the HDMI input held `MAIN_SOUND`). `lib/luna.js` now routes all `com.webos.service.audio/*` calls through `luna-send` rather than only `master/*`.
- **webOS 5.6.2 (OLED65CX9LA):** every `com.webos.service.arccontroller/getARCState` over palmbus restarted `arccontroller` (a new bus connection in `ls-monitor`, followed by `terminateARC`), so audiod left HDMI ARC for `tv_speaker` for a few seconds: once per read of the Audio tab, every 8 s while it was open. Through `luna-send` the call is harmless, but answers only with `{"subscribe":true}`; without it nothing comes back. `lib/luna.js` routes it through `luna-send`.
- **webOS 11.2.0 (55QNED72B6B, `#1869`):** palmbus binding was unavailable on the TV.
- **webOS 11.2.0 (OLED65C45LA, firmware 43.21.96):** `/usr/lib/nodejs/palmbus.js` (`webos-sysbus.node`, Node v20.12.2) loads, but the legacy two-argument `new Handle(name, public)` constructor was removed (logging `legacy type was called` and throwing an empty `LSErrorWrapper`, which surfaces as `basic_string::_S_construct null not valid`). The one-argument constructor skips `LS2Handle::findMyAppId()` only for `"com.webos.service.jsserver"`, and otherwise looks up the caller's script directory in `fRegisteredServices`, populated by `setAppId()`. `checkCallerScriptPermissions()` checks V8's `StackFrame::GetScriptName()` against `/usr/palm/services/jsservicelauncher/bootstrap-node.js` and `/usr/palm/nodejs/unified_service_server.js` (`SetAppId: Incorrect execution context` outside them). When registered via `vm.runInThisContext` with that filename and opened with `new Handle("")`, `ls-hubd` answered `audio/getVolume` (5 ms), `tvpower/power/getPowerState` (7 ms), `tv.systemproperty/getSystemInfo`, `applicationManager/getForegroundAppInfo`, `applicationManager/running`, `eim/getAllInputStatus`, `mrcu/getConnectionStatus`, and `bluetooth2/device/getStatus` (41–44 ms), while `settings/getSystemSettings` answered `Access denied` (as on webOS 4–10).

- **webOS 11.2.0 (OLED65G33LA, firmware 43.21.71):** the same holds on a G3. `new Handle('', false)` throws `basic_string::_S_construct null not valid`; built inside `vm.runInThisContext` under either `/usr/palm/services/jsservicelauncher/bootstrap-node.js` or `/usr/palm/nodejs/unified_service_server.js`, `new Handle("")` opens and `ls-hubd` answered `tvpower/power/getPowerState`, `tv.systemproperty/getSystemInfo`, `applicationManager/getForegroundAppInfo` and `running`, `eim/getAllInputStatus`, `mrcu/getConnectionStatus` and `bluetooth2/device/getStatus` in 3–8 ms, with `settings/getSystemSettings` again `Access denied`. In `ls-monitor` the connection is an anonymous client on the Node process's own PID (`(null)`, client only), not `com.webos.service.jsserver`, so it does not take a service name or clash with LG's jsserver or `sam`; it holds ordinary client rights, like `luna-send`. `audiod` and `arccontroller` did not restart across the reads. In a separate script with the same unregister code, forcing a call's timeout so `unregister()` runs with the socket still live, 30 times with other descriptors opening beside it, did not abort Node (the `uv__io_stop` assertion seen on a C1 with Node 8 does not reproduce on Node 20), the renewed handle still answered, and an idle handle used no measurable CPU. `lib/palmbus.js` constructs the handle this way when the legacy constructor throws. `settings/getSystemSettings` moves to `luna-send` once refused, as on webOS 4–10; `com.webos.service.audio/master/*` was not tried over palmbus and is never sent that way.

Across webOS 5, 6, 7 and 10, `com.webos.service.audio/master/getVolume` was consistently refused with `Message status unknown.` (and went unanswered on webOS 7.6 and 9.2), and on webOS 10 `com.webos.service.audio/UMI/connect` returned the same error (`#2923`), because calling `audiod` over palmbus segfaults `audiod`. `lib/luna.js` now routes all `com.webos.service.audio/*` calls straight through `luna-send` without touching palmbus. `panelcontroller/getPanelUsageTime` and `settings/getSystemSettings` fall back cleanly across webOS 6, 7 and 10.

webOS 7 and 10 were added to `tried` once the only failures on either (`#1868`, `#1874`, `#2088`) were all traced to `master/*`, and a webOS 7.6 TV with the bypass ran cleanly (`#2187`). Three changes that went unanswered on a tried version also go straight to `luna-send`, since a change is not sent a second time and the first would be lost: `preloadmanager/setPreloadPolicy` (webOS 6.5, 7.3, 7.6), `applicationManager/launch` (webOS 7.3) and `tvpower/power/powerOff` (webOS 10.2).

### Unregistering a palmbus handle can abort node (C1, webOS 6.5.3)

LG's binding watches its sockets with `uv_poll`, and stops only when a prepare
callback finds glib no longer lists them, at most once a millisecond. `unregister()`
closes the sockets at once. A socket node opens in between takes the lowest free
number, often one of those, and the binding's `uv_poll_stop` then aborts the
process: ``uv__io_stop: Assertion `loop->watchers[w->fd] == w' failed``. On an
OLED65C17LB (firmware 03.53.45, node 8.12.0, libuv 1.19.2) the server aborted
that way. So did a test with calls timing out beside local sockets opening and
closing, in 5 of 6 runs of 20 s, and in none of 6 runs of 50 s with the numbers
held for a moment, as `lib/palmbus.js` does.

What timed the call out there was the server standing still: timers run before
sockets are read, so an answer that had come was given up.

- `com.webos.service.tvReservationAgent/timer/sleep/add` and `getRemainTime`
  (C2, webOS 9.2.2, `#2956`): LG's Settings app (`com.palm.app.settings`) arms
  the sleep timer via `tvReservationAgent/timer/sleep/add` with
  `{"sleepTimeMinute": "10"}` (`"0"` for off) and reads the countdown with
  `getRemainTime` (`{"returnValue":true,"sleepTimeMinute":9,"sleepTimeSecond":58}`).
  Writing `time.sleepTimer` through `com.webos.service.settings/setSystemSettings`
  returns `returnValue: true` on the C2 without starting any countdown
  (`getRemainTime` stays at `sleepTimeSecond: 0`), and `add` does not modify
  `time.sleepTimer`. `lib/timers.js` now uses `tvReservationAgent` first and
  falls back to `time.sleepTimer` where that service is absent.

## An LG update from webOS 10 to 11.2 (B3)

Reported from an OLED55B3PSA (#2605), taken from firmware 33.31.75 to 43.22.73
(webOS 11.2.0) through LG's own updater, with the Homebrew Channel's update
block switched off for it.

- Root by faultmanager-autoroot, SSH, the Homebrew Channel 0.8.0 and Glasshouse
  0.192.0 were all still there and working, with nothing installed again. This is
  one TV and one pair of versions: another update may close the way in.
- Some of LG's privacy settings were on again, among them screen recognition, ad
  tracking and usage reports. Which keys were reset, and whether they had been
  switched off in Glasshouse or in LG's menus, was not reported.
- Glasshouse switches consent flags and Live Plus (`reapplyHeld` in
  `lib/privacy.js`), and LG's settings with `hold` in `lib/lgsettings.js`, off
  again if they were switched off in it. It does not do that for `lmt`, Limit ad
  tracking.

## What works on webOS 2.2.3 (55EG910V-ZB, firmware 04.06.75)

Measured on 25 December 2026. The hardware is on its
[own page](../tv-specs/eg910v.md).

**Web engine (WebKit 538.2)**

- A flex item comes out slightly narrower than its text, so the last word
  wraps. `white-space:nowrap` on the item cures it.
- An `<svg>` with `width:auto` is 300 px wide, whatever its `viewBox`.
- `@supports (display:flex)` is not matched, so it separates this engine from
  every newer one.
- The page gets the remote's Guide button (`keyCode` 458), as no key filter takes
  it. OK is `keyCode` 13, repeated while it is held; with the pointer showing it is
  a `mousedown`, and a `mouseup` and `click` once it is let go.
- There is no `Intl`, and `toLocaleDateString` ignores its options: every
  part of a date comes back as "December 25, 2026".

**Services**

- `com.webos.service.audio`, `acb`, `videooutput`, `oledepl`,
  `panelcontroller`, `bluetooth2` and `preloadmanager` answer "Service does
  not exist".
- `com.palm.connectionmanager` and `com.palm.wifi` have `getstatus`, all in
  lower case. The second gives `signalLevel` and `signalBars`.
  `/proc/net/wireless` stays at 0.
- `com.webos.service.tv.capture/executeOneShot` with `path`, `method`
  `DISPLAY`, `format`, `width` and `height` saves the screen, live video
  included.
- `/proc/lg/adec0`, `amst0`, `aren0` and `aad` hold only `author` and
  `command`, so the audio format has no known source. `com.webos.audio`
  gives the volume and the output, not the format.

**Glasshouse Bar**

- sam opens a web app with `defaultWindowType: overlay` over Live TV, and Live
  TV stays the app in front. The Bar's page drew this way, moved with the
  remote's arrows and closed on Back. The first launch loads it hidden, and a
  second with `press` opens it.
- `homerelay` held `LGE M-RCU - Builtin [0]` for 8 seconds. It reported the
  Magic Remote's Home key, and LG's launcher stayed shut. There is no
  `LGE Simple Premium` here, so the standard remote's Home key has nowhere to be
  passed on to.
- Joined up, a Home press written to `event4` opened the Bar over Live TV and a
  second one closed it. A press during the TV's screen saver ended the screen
  saver and opened nothing. A held press was not tried.
- **Never keep an overlay loaded here.** Launched with `preload`, the Bar drew
  nothing, but sam listed its window in front of Live TV and it had the number
  buttons: 1 did nothing with the Bar loaded, and showed LG's "1" as soon as its
  app was closed. The keys reached the compositor either way
  (`NL_MRCU_CONTROL_USE` in `/var/log/messages`). So the press loads it.
- The input bar, Glasshouse Settings and the Home Assistant bar draw properly
  too, tried by installing their apps by hand and launching each with a `press`.
  Glasshouse Settings was open in under 2 seconds from closed, with its values
  read. Launched without a `press` it takes itself for loaded ahead and stays
  hidden.
- There are no key filters, but `homerelay` sees every Magic Remote key, and
  holds back others as it does Home. A press of Blue and of Yellow written to
  `event4` opened Glasshouse Settings and the input bar over Live TV, their apps
  running 1.1 s and 1.3 s later, and a second press closed Settings.
- **From the press to the screen:** the input bar was up in a picture asked for at
  0.7 s, as it draws the inputs it last showed. Glasshouse Settings' page was open
  at 0.4 s and then waited until 1.1 s for the TV's settings, so they are now read
  from the press on. Leaving out its shade, its shadow or its font changed nothing.
  `setTimeout` and `requestAnimationFrame` in the page are no guide to when it is
  drawn; use pictures of the screen.
- The Magic Remote's device lists these keys besides the usual ones: 139
  Settings, 241 Input, 358 Info, 362 Guide, 787 List, 428 microphone, 779 Text,
  780 T.Opt, 829 AD, 934 Help, 994 the 123 button, 987 My Apps, 821 3D, 799 CC,
  771 Dash and 1022 advanced settings. It lists no streaming button. Which of
  them the remote has a button for was not checked.
- A standard remote (`LGE RCU`) has no second device to pass keys on to.
- One overlay is on screen at a time: loading the input bar's page with `preload`
  showed it over Live TV and closed Glasshouse Settings, then open.
- With Live TV on, the TV was 14.7% busy with Glasshouse running and 12.9% with
  it stopped, and LG's app manager answered in 40 ms and 41 ms. The server
  itself used 0.3% and about 50 MB.
- **Cold start.** The boot hook ran 36 s and 43 s into two starts, and the server
  had the Home button at 55 s and 82 s: Home opened LG's until then. The boot
  hook now starts the relay itself (`early-home.sh`) and the server takes it over.
  On a later start the picture was up at 22 s and the hook ran at 41 s: LG starts
  developer mode at 33 s, and Homebrew Channel's own steps take the 8 s after it.
  Home still opens LG's before then. The server, taking over at 55 s, then went 2 s
  without a word at 60 s and lost the button until 64 s, so `early-home.sh` now
  speaks for it over its first 30 s.
  On the next start a short press still opened LG's Home in place of the Bar: the
  server was busy for 3 s, and its timer for a held button came round before it had
  read the release. Stopping the server for 1.4 s just after a press does the same.
  With Meridian in Glasshouse Home's place the hook started nothing, as it looked
  for the Bar only: the server had the button at 57 s, lost it at 65 s and had it back
  at 69 s. The hook now does the same for Glasshouse Home, and `early-home.sh` speaks for
  the server over its first two minutes.
- **Installing or removing any app can stop LG's video player.** IPTV and BBC
  iPlayer then hang in every app: `getActivePipelines` keeps a new playback at
  `processState` `starting`, and `starfish-media-pipeline` sits idle. The TV's
  service hub (`ls-hubd`) reads its permission files again after an install, an
  update or a removal, and some of those reads leave the player unable to start.
  `ls-control scan-services` alone does it: 13 of 24 such reads left it
  broken, and it stayed that way, or working, until the next one. Switching
  Glasshouse Bar on installs its app, and LG's store had just updated iPlayer when it hung.
  Several of LG's own files in `/usr/share/ls2/roles` give different permissions
  to `com.webos.pipeline.*`, so which one counts after a read may be what
  varies; that part was not proved. Taking out Glasshouse's screen saver preview, whose
  file names it too, changed nothing. Closing Live TV and restarting
  `umediaserver` do not help. `lib/playercheck.js` has the player load a short sound after
  the apps change and at start, and has the hub read again until it runs.
- Volume lagged once, about 4 minutes into a start, with a load of 6 to 7 on two
  cores. LG's `tvservice`, `mojodb-luna` and `surface-manager` were the busy
  ones, and Glasshouse's server had 3% of the processor. The remote's keys pass
  through the relay, but a program waking 50 times a second there waited 6.5 ms
  at most at normal priority and 4.3 ms at -10, so the relay was not shown to
  be the cause. It runs at -10 now all the same.
- **LG's own guide database is the busiest thing after switching on.** The
  `mojodb-luna` started with `epgdb.conf` used about a third of a core from 80 s
  to at least 220 s after a cold start on Live TV, and was no longer among the
  busiest 50 minutes in. Glasshouse had no part in it.
- **Where Glasshouse's start goes** (55EG910V, Node 0.10, TV otherwise idle): 6.6 s
  of processor time in the first 12 s, then next to none. About 4.6 s is loading
  179 files and setting up, with 2 s of that compiling. Putting the dashboard page
  together took 0.4 s of each start, as Node 0.10 has no `gzipSync` to keep it
  with; it now waits for the first request. Starting 38 programs took 1.4 s, nine
  of them checks of Glasshouse's own apps, which now wait until the TV has been on
  for ten minutes.
- **What Glasshouse costs once started** (55EG910V, Live TV in front, no dashboard
  open, 30 minutes after switching on): stopped and started in turn, two rounds of
  each. The whole TV was 10.9 and 10.4% busy with it and 7.9 and 10.5% without.
  `getForegroundAppInfo` through `luna-send` took a median 37 and 34 ms with it, 36
  and 36 ms without; a fixed Python loop 533 and 514 ms, and 524 and 515 ms. A 10 ms
  sleep ended 0.13 ms late in all four. No page was read back from storage and
  nothing was swapped in. Memory free or in caches was 261 and 280 MB with it, 315
  and 314 MB without.
- The server's own share was 0.4 to 0.8% of a core over 20 to 30 s, and 22 s of
  processor time in its first 25 minutes, 6 of them starting. The relay used 0.1%.
  LG's `tvservice` used 13%.
- A guide for one playlist took 7 min 47 s at the lowest priority, so overdue IPTV
  reads wait 20 minutes from switching on here.
- **A cold start without the remote:** power off, wait two minutes for the TV to go
  fully off, and let LG's On Timer (`time.onTimerEnable`, `onTimerHour`,
  `onTimerMinute`) switch it on. The Wi-Fi came straight back, where after
  `/sbin/reboot` it once did not. Set `onTimerVolume` first (it was 10), and
  put back `onTimerChannel`, which the TV fills in when the timer is switched on.
- `homerelay` came in the Homebrew Channel package only, up to 0.198.2. An install over telnet
  or SSH had none, so with Glasshouse Home on, LG's ribbon opened first on every
  Home press.

**Playing video and radio**

- A `<video>` sends its events to `addEventListener` listeners, but there are no
  `on…` properties for `playing`, `ended`, `timeupdate`, `loadedmetadata`,
  `loadeddata`, `canplay`, `resize`, `pause`, `play`, `waiting`, `stalled`,
  `volumechange` or `seeked`. Setting one does nothing, so a page that waits for
  `onplaying` never hears that its channel plays. `onerror` works. `resize` is
  not sent at all. `assets/media-events.js` adds the missing ones.
- LG's media player speaks no TLS newer than 1.0. Of 14 https channel servers
  tried with TLS 1.0 alone, 8 answered and 6 refused. A channel of a server that
  refuses stays at `readyState` 0 with no error. The same playlist served over
  http by the TV itself plays.
- The TV's own curl (7.29, OpenSSL 1.0.1h) speaks TLS 1.2. `curl -1` asks with
  TLS 1.0 alone, and leaves with code 35 where that is refused.
- Every piece of every channel passed through Node 0.10 cost a quarter of the
  processor: with BBC One playing, the TV was 66% busy, and the server had 25%
  of that itself. Only servers that refuse TLS 1.0 go through it now, and the
  same channel leaves the TV 28% busy, the server under 1%.
- WebKit holds a covered page still. Opened again, it runs the replies it was
  holding before anything new, so the IPTV app took itself for covered and
  closed as it came to the front.
- The same stillness keeps the page from closing itself behind another app, so
  85 MB stayed in use after leaving IPTV. `closeByAppId` from the server ends
  it, which freed 33 MB at once.
- An https internet radio stream that is not HLS still goes to the player
  directly, and is not expected to play from a server that refuses TLS 1.0.

**How root starts**

- `/etc/init/devmode.conf` runs
  `/media/cryptofs/apps/usr/palm/services/com.palmdts.devmode.service/start-devmode.sh`
  at start-up where `/var/luna/preferences/devmode_enabled` exists. The Homebrew
  Channel's `jumpstart.sh`, copied there, starts the rest. This TV had the
  preference and not the file, so nothing of the Homebrew Channel or Glasshouse
  ran until the Homebrew Channel was opened by hand.
- After one `/sbin/reboot` from Glasshouse the TV did not join its Wi-Fi, even
  with the password typed again, until its power was cut. The cause is not
  known. Nothing of Glasshouse's was running on that start.

**Built-in placeholders of store apps**

- Netflix, Amazon, BBC iPlayer and Wuaki.tv are in `/mnt/otncabi` at version
  0.0.1, with a tile each. A download from the store goes to
  `/media/cryptofs/apps` in front of it, and removing that leaves the
  placeholder and its tile.
- `removeLaunchPoint` took Wuaki.tv's tile away at once, as on the 49UF850V.

**Temperature**

- Nothing gives one out. There is no `/sys/class/hwmon` and no
  `/proc/lg/pm`, `/sys/class/thermal` is empty, and no service or log names
  a temperature.
- The kernel has Linux's thermal framework, but no driver registers a sensor with it.
- LG's `tvservice` has the texts "Module Temperature Test" and "read Temperature
  data = %d", but they belong to its plasma panel code (`dil_vbe_pdp.c`,
  `API_SUMDSVC_ReadPDPModuleTemp`), not to an OLED panel. "TSD (Thermal shutdown)"
  is a status bit of the satellite dish supply.
- `overheating` and `temperatureSensorError` are only names in a list of reasons
  for switching off, shared by many models. No reading goes with them.
- The Wi-Fi chip (BCM43242) can't be asked either. LG's `wl` driver has
  `phy_tempsense`, but answers a read of it on this chip with "Operation not
  supported".

**Other readings**

- `com.palm.wifi/getstatus` has the Wi-Fi signal as a percentage:
  `networkInfo.signalLevel` 72 with `signalBars` 3.
- `com.webos.service.tv.display/getHDMIInfo` gives `HDMImode`, `width`,
  `height`, `frameRate` and `scanType`, all 0 on Live TV. Not tried with an HDMI
  device.
- `getLightSensorData` gives `backlightValue` 100 and an empty sensor list.
- The storage chip's wear is in debugfs, which is not mounted:
  `mmc0/mmc0:0001/ext_csd` is its 512 registers in hexadecimal. Byte 192 (its
  version) is 7, eMMC 5.0; 267 (pre-end-of-life) is 1, normal; 268 (life used) is
  1, up to 10%; 269 is 0, not defined.
- There is no CPU clock: `/sys/devices/system/cpu/cpu0` has no `cpufreq`.
- Live TV's channel is only in `/var/log/messages`, as `NL_CHANNEL_CHANGE` with
  `channel_name` and `channel_number`.

**Screen savers**

- Previews of 18 built-in screen savers were launched. Pelagia, Fireworks and
  Tesseract kept running with nothing drawn, and Live TV stayed visible.
  Pelagia and Fireworks were the same after 18 seconds. The other 15 drew.
  Frame rates were not measured.

## How much has been written to the flash (C2, webOS 9.2.2; B8, webOS 4.4.3)

`/sys/fs/ext4/<partition>/lifetime_write_kbytes` is how much has been written to
that filesystem since it was made, and `session_write_kbytes` how much since it
was mounted. Both are plain reads. Read on 31 December 2026:

| | OLED42C24LA | OLED65B8SLC |
|---|---|---|
| Storage chip made | January 2022 | October 2018 |
| `/var` and the user's data | 418 GB | 76 GB |
| `/media`, the apps | 44 GB | 64 GB |
| The settings database (db8) | 26 GB | 9 GB |
| Other partitions | 2.5 GB | under 0.1 GB |
| **In all** | **491 GB** | **150 GB** |
| A day, since the chip was made | about 270 MB | about 50 MB |
| Wear the chip reports (`life_time`) | 0 to 10% | 0 to 10% |

- The total leaves out LG's firmware updates, which are written to partitions
  with no such counter, and the chip's own extra writes. It would start again if
  a filesystem were made again. A factory reset has not been tried.
- The date a filesystem was made is no use for an average: both TVs give 1 January
  of a year, or 1970, from before the clock was set. The chip's own
  `/sys/block/mmcblk0/device/date` is the month it was made.
- `/sys/block/mmcblk0/stat` counts the sectors written to the whole chip, but only
  since the TV started.
- No figure from LG for how much the chip can take has been found.
- Not read on webOS 2 or 3.

## Temperature limits (C2, webOS 9.2.2; B8, webOS 4.4.3)

No limit was found on either TV, and neither slowed down when warm.

- `/sys/class/thermal` has no zones on either, so no trip points. `/proc/lg/pm`
  has the temperature and nothing that looks like a limit for it.
- With every core busy for 70 seconds, the C2 went from 49 to 55 °C and the B8
  from 46 to 48 °C. The clock stayed at 1,400 MHz and 1,008 MHz, with all four
  cores running. Longer or hotter than that has not been tried.
- The C2 offers only one clock speed, 1,400 MHz, so it can't slow its processor
  that way. The B8 has 600 and 1,008 MHz.
- The C2's `fancontroller` service logs the temperature every hour. It can take
  a threshold and a limit from a settings file, which this TV does not have. It
  also has a message that the TV will turn off because it is too hot. What
  temperature that takes on this model is not known. The B8 has no such service.
- Do not read `/proc/lg/pm/ts_enable` on the B8. The read ends in a kernel error
  ("Unable to handle kernel NULL pointer dereference"). The TV carried on.

## HTTPS from Node 8.12 on the LG CX (OLED65CX9LA, webOS 5.6.2)

On firmware 04.64.00, `https.get` of `/usr/bin/node` (8.12.0) and
`/usr/bin/curl` (7.61.0, OpenSSL 1.0.2p) both answered 200 from github.com,
raw.githubusercontent.com and www.google.com, with certificate verification
on. TLS 1.3-only servers were not tried on the TV.
