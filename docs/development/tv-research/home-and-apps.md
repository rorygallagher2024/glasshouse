# TV research: Home screen, overlays and apps

Glasshouse Home takeover, LG Home layout and tile hiding, preload manager, app launches, overlays and input bars, recent apps, recommendations, search, app jails and DNS, HDMI inputs.

Back to the [TV research index](../TV-RESEARCH.md).

## LG's recent-input preview (G3, webOS 9.2.2)

Read from the installed QML on 29 October 2026. With Glasshouse mounted over
LG's Home, the original app remained readable at
`/var/palm/jail/com.webos.service.voice.performer/usr/palm/applications/com.webos.app.home`;
no unmount was needed.

**Recent Input embeds the input app through App View.** In Home's `qml/`,
`UserInterfaceLayer/Containers/Sub/DeviceInfoTileComponent.qml` enables live
preview only when `lastInput` equals `physicalLastInputApp` and both settings
have arrived. For HDMI, its guest parameters are
`{id: "deeplinkAppViewExt", sender: "home"}`, without a CEC device ID.
`Interfaces/AppViewInterfaces/AppServices.js` maps its calls to
`com.webos.service.multiviewcontroller`. `AppViewInterfaces.qml` subscribes
to `getAppViewStatus`, then calls `createAppView` with:

```json
{
  "hostAppId": "com.webos.app.home",
  "guestAppId": "com.webos.app.hdmi4",
  "guestAppParams": {"id": "deeplinkAppViewExt", "sender": "home"},
  "mode": "pip",
  "usageType": "appview",
  "guestAppLayout": {"x": 35, "y": 636, "width": 338, "height": 190}
}
```

The rectangle above is the service wrapper's default; the call uses the
tile's current absolute rectangle. The subscription reports completion as
`appViewStatus.eventStatus`: `appViewCreateCompleted` or
`appViewChangeCompleted`. Showing and hiding use `setAppViewStatus` with
`hostAppId`, `guestAppId` and `event: "focusInGuestApp"` or
`"focusOutGuestApp"`; focus-in also carries `guestAppLayout`. Home destroys
the view with `destroyAppView {}` on exit or power-off and handles
`appViewDestroyCompleted`. A recent HDMI input has a 1000 ms focus delay
followed by a 400 ms show delay. Other preview paths also wait for the
subscription's `appPipelineStatus` to report a connected pipeline.

**The HDMI app uses the external-input service.** `com.webos.app.hdmi4`
runs `com.webos.app.inputcommon`. Its `Handlers/DeepLinkHandler.qml`
recognises `appViewRole: "appViewGuest"`; `DisplayInterfaces.qml` opens
`com.webos.service.utp.extinputs/open` with
`{inputSourceType, options: {appId, windowId}}` and starts the port through
`switchExternalInput {pipelineId, portId}`. The inspected Home path uses
neither an `ext://` source nor `mediaOption`. This establishes LG's caller
path, not that App View works unchanged with Glasshouse or avoids CEC,
picture-mode and audio side effects; those need a live trial.

**Live TV uses the same App View with channel parameters.** The Recent Input
tile gives `guestAppId: "com.webos.app.livetv"` and
`guestAppParams: {id: "channelChange", channelId: lastChannelId, sender: "home"}`.
That app also runs `inputcommon`. Its `ChannelChangeInterfaces.qml` calls
`com.webos.service.utp.broadcast/changeChannel` with
`{broadcastId, channelId, connection_timeout: 500}` and adds `update: false`
while `isAppViewLaunching` is true. The explicit-channel path also supplies
`ignorable`, false by default. `checkEndAppView` commits an explicitly chosen
channel through `com.webos.service.utp.channel/setLastChannelId` when returning
from preview to normal viewing.

**Updating channel history is separate from tuning.** The installed
`/etc/palm/schemas/utp/utp.changeChannel.schema` defines `update`, default
true, as whether to update the last channel. `utp.open.schema` also accepts
`options.updateLastChannelId`, default true; false prevents that
`broadcastId` from updating the last channel. These are channel-history
controls, not evidence of a spare tuner or independent CI+ decoding.

`ChannelChangeInterfaces.qml` classifies `BROADCAST_ERROR_1006` and
`CHANNEL_ERROR_1011` as digital-TV recording conflicts, and
`BROADCAST_ERROR_1007` and `CHANNEL_ERROR_1012` as analogue-TV recording
conflicts. Its recording handlers can ask to stop recording before changing
channel. `utp.play.schema` separately defines `resolveConflicts`, default
false; true resolves recording conflicts and plays an available channel.
Tuner-busy and CI+ behaviour, including the events received by a web-page
preview, was not exercised during this source inspection.

**AlwaysReadyPreview and Hero are separate players.**
`Interfaces/AlwaysReadyInterfaces/AlwaysReadyInterfaces.qml` reads
`com.webos.app.lifeonscreen/assets/builtin_theme.json`, taking each mood-wall
theme's `themePlayInfo[0].previewPath` for its Qt Multimedia player. Hero's
player takes the advert's `assetData.contentData`. Neither is the Recent
Input preview.

## The picture of an input behind Home (G3, webOS 9.2.2)

With a web app on screen, an HDMI input's receiver stays locked to its
source. `/proc/lg/hdmi20/port0/status` (HDMI 4) kept `PHY Lock[1]`, `Sig:
[3840]x[2160]@[23]Hz`, `Video Format[Y444]`, `DeepColorMode[10BIT]` and
`cvi_vfreq[2400]`; Sig's rate rounds down, `cvi_vfreq` is in hundredths of a
hertz. The same directory's `pkt` lists the last packet of each kind as bytes.
Its DRM entry (Dynamic Range and Mastering InfoFrame, header `0x87`) had EOTF
`0x02` (PQ) in the byte after the checksum; an input with nothing connected
reads all zeros. Switching to HDMI 4, videooutput's `getStatus` reported
`hdrType: HDR10`, `EOTFtype: 2` and 24 Hz, matching both. When the same
source later went back to SDR, the DRM entry was all zeros again, the status
read `Video Format[R444]` and `DeepColorMode[ 8BIT]` (padded), and
videooutput reported `hdrType: none`. Whether `Dolby HDR Info` turns to 1 for
a Dolby Vision source over HDMI was not seen.

An app's video is gone once it stops, but while it plays videooutput's
`getStatus` names it on the `MAIN` sink with `connectedSource: VDEC`: Netflix
gave 3840x2160, `frameRate: 23.9760246`, `hdrType: DolbyVision`, and the
settings service read `dimension: {input: 'default', dynamicRange:
'dolbyHdr'}`, mode `dolbyHdrCinemaBright`. A subscription to `getStatus`
answers at once with the current state. YouTube's home page plays a preview
(854x480, 25 Hz) on the same sink.

`settings/getSystemSettings` keeps a picture mode for each input and dynamic
range, and reads another input's only when both are given:
`dimension: {input: 'hdmi2'}` answers `no result from DB`, `{input: 'hdmi2',
dynamicRange: 'sdr'}` answers. Inputs are `hdmi1` to `hdmi4`, `dtv`, `ip` and
`default`; the four HDMI inputs had four different HDR modes. An app on screen
(YouTube) reads as input `default`. `backlight` is kept for each input and
picture mode, `dimension: {input, pictureMode}`, and adding `dynamicRange` to
that answers `no result from DB`.

`setSystemSettings` takes the same `dimension: {input, pictureMode}` for
`backlight` and `contrast`, which is kept the same way, and writes them for an
input that is not on screen: on a B4 (webOS 10.3.2) with HDMI 4 on screen,
`default` in Filmmaker Mode went from 9 to 30 and HDMI 4 kept its own. For the
picture on screen the TV takes such a write as one without a dimension, in 64
to 131 ms each through `luna-send`. The energy saving steps `auto` and `min` leave the
stored `backlight` as it is, and writable.

`luna://com.webos.service.capture/executeOneShot` with `method: DISPLAY`
writes a PNG of the screen, web apps included, at the size asked for.

## Rounded focus rings (B8, webOS 4.4.3)

On the OLED65B8SLC, a CSS `outline` draws square corners around a rounded
Home Assistant tile. Use a zero-blur `box-shadow` with a spread radius for
the focus ring, as Glasshouse Home does for shaped app icons.

## Home after a menu language change (OLED55C21LA, webOS 11.2)

On the [C2 in #2182](https://github.com/rorygallagher2024/glasshouse/issues/2182), closing and reopening LG's Home left the same Glasshouse Home page running. Home can use the menu locale already read for the clock even when the browser keeps its startup language.

## Home input titles (G3, webOS 9.2.2)

HDMI launch points added by Glasshouse are bookmarks with `systemApp: false`.
LG's `HomeAppListComponent/View/AppTile.qml` hides a focused tile's title
unless `titleVisible` is set; otherwise it defaults to `systemApp`.
`applicationManager/updateLaunchPoint` accepts `titleVisible: true`, although
the on-TV schema does not list it. A read-back preserved the field and the
physical Home screen displayed the title immediately, without a Home restart
or QML modification. Updating the title can therefore show the port and EIM's
CEC names on LG's own Home screen. Long titles use LG's scrolling text.

## Home after the boot hook's sam restart (webOS 6.5.3)

On a 55NANO756PR (webOS 6.5.3, firmware 03.53.46) with Quick Start+ and Open
Home at power-on off, the boot hook's sam restart, which makes sam read
Glasshouse Home, was followed by `SAM NL_APP_LAUNCH_BEGIN
{"app_id":"com.webos.app.home","caller_app_id":"last_input_handler","mode":"last_input"}`
at 43 s, over HDMI 1, which bootd had put in front at 20.5 s. LG's own Home
stays hidden when launched that way; Glasshouse Home's page opened as a card
window over the input. A 48C11LB (6.5.3) showed the same (#1231).

## The app named in front at a wake (OLED55B7V-Z, webOS 3.5)

- Switched off from Quick Start+ with Glasshouse Home (`com.tvweb.home`) in front, the B7 still named it in front when the wake began: the wake was decided 1 ms in, before `Suspend -> Active`, with `com.tvweb.home` as both the first and the current foreground. The TV then put back the last input, HDMI 1, so Home was not opened (#2138).
- Switched off with HDMI 1 in front, the wake named HDMI 1 and Glasshouse Home opened over it 4.5 s later. The screen saver mattered only because it runs while Home is in front.
- Where Home is an app of its own (webOS 2 to 4), a wake that starts with Home named in front now waits for the input the TV puts back, and opens Home over it.

## No Home auto launch on some webOS 3 TVs

Reported on a webOS 3 TV (#2287):

- `com.webos.service.settings` does not exist. `com.webos.settingsservice` answers in its place, and names `homeAutoLaunch`, `checkHomeAutoLaunchValue` and `defaultApps` as missing keys while returning `lastInputApp` and `physicalLastInputApp`. `quickStartMode` in category `option` reads normally.
- bootd logs the input it starts on as `Controller) '<id>' is foreground`, where later versions say `BootSequencer)`.
- At a cold start, Glasshouse was ready at about 48 s and Glasshouse Home, opened then, was in front at about 52 s.
- Not every webOS 3 TV is the same: on an OLED55B7V-Z (3.5) the setting reads as on, and Glasshouse Home opens after a wake because of it.

## LG's Home at a wake from Quick Start+ (webOS 6.4.0)

On a 50NANO776PA (webOS 6.4.0, firmware 03.40.82) with Quick Start+ and Open
Home at power-on on, bootd put either LG's Home or the last input in front at
a wake by the remote. In eight wakes tried on 1 December it opened LG's Home three
times (with HDMI 1 last, switched off on an app, on Glasshouse Home or on HDMI
1 itself), HDMI 3 four times (where a Chromecast answers over HDMI-CEC as
"Google OTT", whatever was in front at the switch-off), and HDMI 1 once
(switched off on an app). What decides it was not found. Opening LG's Home,
`SAM NL_APP_LAUNCH_BEGIN
{"app_id":"com.webos.app.home","caller_id":"com.webos.bootManager"}` and
`NL_HOME_SHOWN {"launch_type":"bootingHome"}` came 0.3 s before tvpowerd's
`Suspend -> Active`, and surface-manager showed LG's Home 1.3 s after that.

`applicationManager/getForegroundAppInfo` named no new app when LG's Home came
to the front, and kept naming the app or input from before the switch-off.
`applicationManager/getAppLifeEvents` sent `"event": "foreground"` for
`com.webos.app.home` with `"windowType": "_WEBOS_WINDOW_TYPE_HOME"`. Of 18
wakes between 16 November and 1 December, Glasshouse Home opened after two,
both switched off on an input; after the rest LG's Home stayed until Home was
pressed (#1592).

## Taking over Home (G3, webOS 9.2.2)

- The Home button opens `com.webos.app.home` whatever `general.defaultApps`
  names: surface-manager launches it with `mode: "hotKey"`. Back out of an app
  opens it through SAM's `last_input_handler`, `mode: "last_input"`. Unlike
  webOS 10.3 (above), a replacement Home has to bring itself back after LG's
  appears: LG's showed for 0.17 s after Back and 0.31 s after Home before
  Glasshouse Home replaced it.
- `defaultApps.home` was gone after each full restart, other entries kept.
  `defaultApps.idleApp` naming another app does not change where Back out of
  the last app goes: still `com.webos.app.home` through `last_input_handler`.
- A compositor key filter ahead of LG's that accepts `Qt.Key_Super_L` (the
  Home key) and launches an app replaces LG's Home entirely: surface-manager
  launches that app in `hotKey` mode, and LG's Home never shows. The filter
  is loaded from configd at boot, before any Glasshouse process runs.
- An app declaring `"appCategory": ["home"]` installs through the developer
  install service and is accepted as `defaultApps.home`.
- The TV starts on the app `physicalLastInputApp` and `lastInputApp` name, and
  a web app is accepted there. After a cold start the web app is opened through
  `com.webos.app.inputcommon`, and SAM lists the input app's process as the web
  app's. `closeByAppId` then answers true without closing it, and an install
  over it waits in `appInstallService/status` state `"app closing"` with the
  app locked (`launch` answers "app is locked") until the TV restarts. Opened
  any other way, the same app closes and reinstalls normally.
- From suspend, the TV comes back on whatever was in front.
- The Home button is evdev code 773 (`IR_KEY_HOME`, 781, in
  `/usr/share/X11/xkb/keycodes/lg`, less xkb's 8), as on a B4 with webOS 10.3.
  A web app never sees it; held, it reaches `/dev/input` as down and, later, up.
- A web app gets OK (13) down and up, and Back (461).
- A web app's page has a `devicePixelRatio` of 2 at 1920x1080. That does not
  make it 4K on screen: on an OLED42C24LA (webOS 9.2.2), which reports the same,
  the graphics framebuffer is 1920x1080 (`/sys/class/graphics/fb0/modes`), and
  in a 3840x2160 `GRAPHIC` capture of a page with fine stripes every pixel was
  doubled. A G4 on webOS 11 is reported to give a ratio of 1 (#2697).
- `PalmServiceBridge` in the app's own page, `file://` or `http://localhost`,
  can launch `com.webos.app.home`, but called about 23 s after a cold start
  it opened nothing.
- `luna-send` run over SSH with stdin at end of file exits 0 and prints
  nothing; with stdin held open (`sleep 5 | luna-send ...`), or from node's
  `execFile`, it answers.


### Cold start with Glasshouse Home as the start-up app (webOS 9.2.2, G3)

Measured on 17 October 2026 by rebooting over SSH with `lastInputApp` naming `com.tvweb.home`, capturing the screen with `com.webos.service.capture/executeOneShot` (method `DISPLAY`) about once a second:

- SSH answers about 36 s after the reboot, and the Glasshouse server about 45 s after it.
- From about 36 s the application manager names `com.tvweb.home` as the foreground app, but the screen shows the input or channel the TV was last on (Live TV, or HDMI 4), and the app's page never loads the view: no heartbeat arrives, while the same page opened later loads it within a second.
- `applicationManager/launch` of `com.tvweb.home` from the server after that (about 52 s) draws it.
- The TV's own `defaultApps.home` is unset after each of these reboots.
- Home pressed (over SSAP) at about 37 s brought LG's Home to the front: drawn in one run, black for about 6 s in another. The compositor key filter that sends Home to `com.tvweb.home` from the server's start onwards had not done so.
- `/var/log` holds CRIU dump and restore logs for `com.webos.app.home` and `com.webos.app.inputcommon`, so those two are restored from snapshots at boot; whether that is why the started app is not drawn is not established.

### What the boot hooks wait for (50QNED87T6B, webOS 10.2.2)

Measured from bootd's log and each process's start time in `/proc/<pid>/stat`:

- bootd signals `core-boot-done` at 16.1 s and Live TV is in front at 18 s, but the Homebrew Channel's service, which its `core-boot-done` activity starts, was started only at 27.5 s, and its `startup.sh` at about 29 s. It sleeps 2 s, then runs `init.d` with `run-parts`, one hook after the other.
- `20-tvweb-services` took 7.2 s, almost all of it `systemctl daemon-reload`. With another hook that sleeps 5 s before its own work, `50-tvweb` started at about 50 s and Glasshouse Home was in front at 53.5 s.
- With both hooks doing their work in the background, `50-tvweb` started at 32 s, Glasshouse Home was in place at 35 s, and bootd had it in front at 43.7 s.

### A daemon-reload closes every web app (55QNED82B, webOS 11; C2, webOS 9.2.2)

LG's `lsm-ready.path` (`PathExists=/tmp/lsm-ready`) starts `lsm-ready.target`, which wants `lsm-ready.service`: a oneshot with `RemainAfterExit=yes` and `ConditionPathExists=/tmp/boot-done` that stops and starts `webapp-mgr.service`, `booster.service` and `maliit-server.service`, closing every web app. systemd checks the path unit again at each `daemon-reload`, and `/tmp/lsm-ready` exists from about 15 s, so each reload starts the service again unless it is already active.

- On a 55QNED82B (#2080), after a remote power-on it had been skipped at boot (no boot-done yet), so every reload after boot-done ran it. That closed the dashboard on each service switch, and about 60 s into a boot when the boot hook's reload finished after boot-done.
- On an OLED42C24LA it had run at about 31 s into its last boot and stayed active, so reloads did nothing. After `systemctl stop lsm-ready.service` (no ExecStop, so only its state changes), a reload ran it and WebAppMgr's pid changed.
- A runtime drop-in with `ConditionPathExists=!/run/tvweb-daemon-reload` skipped it when the flag was there as the start job ran: 20 ms after `daemon-reload` returned, so a flag removed as soon as the reload returned was too late. Written before a reload, the drop-in is loaded by that same reload.

## Replacing LG's Home under its id (webOS 9.2.2, G3)

Measured on 17 October 2026 on an OLED55G36LA with a web app's directory
bind-mounted over `/usr/palm/applications/com.webos.app.home`, its
`appinfo.json` naming `com.webos.app.home` with `type: "web"`.

- **sam takes the type change.** After a `profile.blockedAppList` nudge,
  `getAppInfo` reported the app as `web` with `systemApp: true` and
  `defaultWindowType: "card"`, read on the first poll. Unmounting and nudging
  again brought back `native`.
- **Everything that opens Home opens it.** The Home button (surface-manager,
  `mode: "hotKey"`) drew it 0.08 s after the press, Back out of the last app
  and closing the app in front (sam's `last_input_handler`, `mode:
  "last_input"`) 0.06 s after the launch, and waking from standby
  (`bootManager`) on Home. LG's Home never drew. LG's own Home is a card
  window too (`NL_VSC` `_WEBOS_WINDOW_TYPE_CARD`), and WebAppMgr has no home
  window type. The compositor launches it with `{"activateType": "home",
  "launchType": "homeKey"}`.
- **Nothing calls LG's Home as a service.** No `luna://com.webos.app.home`
  appears under `/usr/lib/qt5/qml` or `/usr/palm/applications`; the
  compositor's key filters name the id only to launch it. Toasts sent with
  `sourceId` `com.webos.app.home` still showed.
- **The type must not change under a running instance.** With the web page
  still running, sam rereading LG's native manifest left `running` listing a
  `native` app with the web page's process: `closeByAppId` answered
  "Message status unknown", the next `launch` hung for 8 s, and the screen
  went black until Live TV was launched. `closeByAppId` on the web app only
  sends it to the background; WebAppMgr's `killApp { appId }` ends it, and
  sam then drops it.
- **The working order** is: mount or unmount, nudge, then stop the old
  instance (kill LG's process, or `killApp` the page). Where that instance was
  in front, `last_input_handler` launched Home again 1.0 to 1.2 s later, as
  the new app. Each direction took 2.1 to 2.2 s, nearly all of it the nudge's
  wait. Killed in the background, LG's Home was not started again (so
  switching from Glasshouse Home to Glasshouse Bar while Home is in front
  first brings back the previous card app/input so `last_input_handler` leaves
  LG's Home closed).
- **LG's Home started fresh** took about 3 s to draw: its window was visible
  1.2 s after the switch and it logged `NL_HOME_SHOWN` 1.9 s after that.
  Restored from its snapshot it drew in 0.2 to 0.3 s.
- **Cold start.** LG's Home starts 5 s into boot (`BootTimeApps` in
  `/etc/palm/sam-conf-tv.json`), in the background while the TV shows its last
  input (12.6 s). A webosbrew `init.d` hook ran at 24.8 s; mounted, nudged and
  with LG's process killed it was done at 28.5 s, and Home pressed afterwards
  opened the web app. The mount does not survive a reboot.
- **Standby.** The mount and sam's reading of it outlast suspend: switched on
  with the remote, `bootManager` launched the web app as Home.
- **An empty layout hides LG's Home before the hook.** With
  `home_layoutShelfView.xml` and `home_layout.xml` in
  `/mnt/lg/cmn_data/manifest` holding a `<layout type="ShelfView"
  bgColor="#000000">` with an empty `<firstPage>`, LG's Home started fresh logged
  `NL_HOME_SHOWN` and drew a completely black screen, keys included. At boot it
  started fresh and read it: with the hooks held back 25 s by a test hook, Home
  pressed at 32.8 s showed LG's Home, black (every captured pixel 0), until the
  mount at about 53 s. Its wallpaper comes only from its own bundled images
  (`backgroundImageId` opt1 to opt3), so the layout cannot show anything else.
- **The key filter can answer Home before any hook.** Glasshouse's filter,
  loaded by surface-manager from configd, called
  `lunaCall.send("com.webos.applicationManager", "/getAppInfo", ...)` and
  `lunaCall.send("com.webos.notification", "/createToast", ...)` with
  `sourceId` `lunaCall.appId`, as LG's `appLaunch.js` does. With the hooks held
  back, Home pressed at 27.9 s with nothing mounted showed the toast 0.04 s
  later, over HDMI 4, and LG's Home was not launched; pressed at 54.2 s, after
  the mount, it opened the web app in 0.19 s.
- **Back out of an app before the hook** also reaches LG's Home, through
  `last_input_handler`, not the key filter. Closing the browser at 45.9 s,
  with the hooks held back, showed the empty layout's black screen (every
  captured pixel 0); Home pressed over it at 51 s showed the toast.
- **A left web app keeps running.** `com.tvweb.home`, an earlier build's Home
  app with `closeOnBackground` false, stayed in `applicationManager/running`
  after another app came to the front, for minutes, so a removal waiting for
  it to stop never came. `com.palm.webappmanager/killApp` with its id closed
  it; sam stopped listing it, and its removal went through.

Checked on 18 October 2026 on the same TV, with Glasshouse Home in the place:

- **LG's other screens still work over it.** The Input picker
  (`com.webos.app.inputcommon`) opened over it and switched to HDMI 4. A toast
  and a `createAlert` alert showed, and the alert closed with OK. The
  notification list (`com.webos.app.notificationcenter`), Search
  (`com.webos.app.voice`), the LG Account panel
  (`com.webos.app.overlaymembership`) and the full account app
  (`com.webos.app.membership`) opened over it, loaded their content, and
  closing them brought it back. Search logged `NL_ACTIVATE_SEARCH` with
  `foreground_app` `com.webos.app.home`, as it does over LG's Home, and a
  result opened HBO Max at the title. Quick settings (the Settings key) opened
  over it.
- **LG's apps that name the id launch it.** First-use setup and the on-timer
  in Settings launch `com.webos.app.home`, so open Glasshouse Home. Settings
  and the weather location app keep the weather location under `appId`
  `com.webos.app.home`, key `location`, in the settings service, not in the
  app.
- **The notification list has no other way in.** LG's Home has a sidebar with
  the account, notifications, settings and search; neither the notification
  list nor Search has a launch point (`visible: false`). `getAppInfo` gives
  each one's `title`, `icon` and `folderPath`. Search's `icon.png` is a pair of
  circular arrows.
- **Without the empty layout, a cold start still showed no LG Home.** With
  `homeAutoLaunch` on and HDMI 4 last, the screen stayed on HDMI 4 from 26 s;
  the mount was in place at 30 s, and `com.webos.service.preloadmanager`
  launched `com.webos.app.home` at 53 s, after it.
- **The empty layout outlives Glasshouse.** With it in place, the server killed
  without releasing and `/var/lib/tvweb` moved aside, Home after a reboot drew
  black. `rm -rf /mnt/lg/cmn_data/manifest /tmp/checkpoint/*com.webos.app.home*
  /mnt/lg/cmn_data/checkpoint/*com.webos.app.home* && reboot` brought LG's
  Home back on its default layout.

## Glasshouse Home on webOS 7 (65UQ801C0SB, webOS 7.6.0)

Measured on 22 October 2026 on an LCD 65UQ801C0SB, firmware 04.60.90.

- **LG's Home is the webOS 9 kind.** `/usr/palm/applications/com.webos.app.home`
  holds a native app (`main` is `/usr/bin/com.webos.app.home`, with QML) and the
  compositor's key filters are the QML ones in `com.webos.surfacemanager.keyFilters`.
- **sam has neither rescan used elsewhere.** `profile.blockedAppList` is listed in
  `missingConfigs`, and `blockSystemApp` and `releaseBlockSystemApp` are
  "Unknown method". Installing and removing a developer app made sam read only
  that app.
- **sam still reads the list.** `/usr/sbin/sam` names `profile.blockedAppList` and
  logs `NEW_BLOCKED_APP_LIST_FROM_CONFIGD`. While configd has none, sam blocks the
  list LG's server sent, kept in
  `/var/preferences/com.webos.applicationManager/blockedAppList/IND.json`
  (`com.webos.app.livepick-full`, `google.assistant.promo`); the
  `DefaultBlockedAppList` in `/etc/palm/sam-conf-tv.json` was not applied.
  Writing that list plus an id no app has, then the list alone, made sam report a
  bind-mounted `appinfo.json` within 0.5 s, with the same pid, `listApps`
  unchanged and `IND.json` untouched.
- **The takeover works as on webOS 9.** Mounted and nudged, `getAppInfo` reported
  `com.webos.app.home` as `web`, LG's process was stopped, and the Home button
  (evdev 773, `IR_KEY_HOME`) opened Glasshouse Home, which drew its rows and
  opened apps from its tiles.
- **No `defaultApps`.** `getSystemSettings` in `general` for `defaultApps`,
  `lastInputApp` and `physicalLastInputApp` answers `returnValue: false` with
  `errorKey: ["defaultApps"]`, and the other two in `settings`.
- **Cold start.** The boot hook had it mounted, nudged and LG's process stopped
  by 66 s; sam kept the pid it started with, `profile.blockedAppList` still held
  the country's list, and MAIN's video sink was not muted.
- **LG's Home is slow to come back.** Given its place back and launched, it was
  in front about 6 s later, against 2 to 3 s on a G3; the screen is black
  meanwhile.

## Glasshouse Home on webOS 10 TV Lite (43UT80006LA, webOS 10.3.0)

Seen on an LCD 43UT80006LA, firmware 33.31.23, webOS 10.3.0-2503, a webOS TV
Lite build (codename `ponytail-papikonda`).

- **The takeover view never opens.** Mounted in LG's Home's place and opened,
  it timed out after 20 s with Live TV still in front: the only window was
  `com.webos.app.livetv`'s card, no heartbeat had come, and WebAppMgr was
  running. `setPreloadPolicy` for LG's Home failed, both off and back on. Why
  the view does not open was not traced; it is not known whether the
  compositor closes it as on webOS 7 Lite.
- **The standalone app opens.** `com.tvweb.home`, with the key filter's Home
  pointed at it, opened from the Home button, as did community launchers, and
  still did after a full restart.
- A 55UA75006LA on webOS 10.3.2 opened apps from the takeover view (#1316); whether
  that build is Lite was not recorded.

## Glasshouse Home on webOS 6.4.0 (OLED55C14LB, firmware 03.41.00)

Reported on PR #910 on 27 October 2026.

- **No `defaultApps` at all.** `getSystemSettings` in `general` for
  `defaultApps` answers `returnValue: false` with `errorText: "There is no
  matched result from DB"`, and neither `settings` nor `errorKey`, where 6.5.3
  gives a partial answer.
- **The last input comes back after sam restarts.** With Home held, the
  release's sam restart gave LG's Home its place and it opened, and about 3 s
  later the last-input handler put HDMI 3 back over it, as on webOS 5.
- **An app brought back from Recent apps does not move sam's foreground.**
  House, already running, came to the front with no launch, and sam kept naming
  `com.webos.app.home` in front for the 20 s until the view was taken for hung.
  Apps opened from the view's rows did move it.
- **Exiting an app lands on the last input**, from LG's Exit dialog or Back on
  LG's Apps, not on Home.

## LG's Home after an app closes (OLED55C16LA, webOS 6.5.3, firmware 03.53.45)

- **sam opens LG's Home about 1 s after the app in front closes.** The app's
  window went at 8932.21 s and `last_input_handler` launched
  `com.webos.app.home` (`mode: "last_input"`) at 8933.23 s, with
  `lastInputApp` at `com.webos.app.hdmi1`.
- **sam skips it when another full-screen app is starting.** Glasshouse Home
  launched on the closing app's `close` event from
  `applicationManager/getAppLifeEvents` was in front 0.12 s after it, and
  `last_input_handler` launched nothing in 10 of 10 closes. sam's strings
  name the case `skip_launching_last_input_app`.
- **An app left for another gets `background`, not `close`.** Opening NPO
  Start over the Glasshouse app gave the Glasshouse app `background`; `close`
  came only from closing it. Switching inputs (Live TV to HDMI 1, HDMI 1 to
  HDMI 3 and back) gave the input left `background` each time.
- **A native app that quits by itself sends no `close`.** RetroArch, quit from
  its own menu, gave `background`, then `stop` 0.15 s later, and sam opened the
  last input 1 s after the `background`. Prime Video's own exit did the same.
  A web app gives `close`, then `stop`.
- **YouTube on Back, and Netflix on Back or Exit, stay running.** sam launches
  the last input 0.2 to 0.3 s before the app's `background`, and no `close` or
  `stop` comes. The input's `launch` event is the one a chosen input gives
  (`"reason":"undefined"`); only sam's `NL_APP_LAUNCH_BEGIN` line, written 2 to
  11 ms before it, differs: `"caller_app_id":"last_input_handler",
  "mode":"last_input"`, against `"caller_id":"com.tvweb.inputbar",
  "mode":"normal"` from the input bar.
- **An input launched first can come in front last.** With Glasshouse Home
  launched 0.06 s after the HDMI input sam opens as YouTube is left, HDMI came
  in front first and Home over it 15 of 16 times. Once Home came first and
  HDMI 0.5 s later, and stayed, with no second `launch`.
- **An app that is no input can be the last input.** `eim/setLastInput` with
  `{"type":"MVPD_IP","appId":"com.tvweb.iptv"}` and no `addDevice` set it,
  `general.lastInputApp` included, and left the physical one. sam then opened
  it as YouTube or Netflix was left with Back, with no input between, 7 of 7
  times it was not still running. Netflix on Exit had sam launch it and, 0.07
  to 0.11 s later, the physical input. Choosing an input sets the last input
  back to that one.
- **An app opening another and exiting sends `close` while the other
  starts.** Launching Netflix over YouTube and closing YouTube at once gave
  `launch netflix`, then `close youtube.leanback.v4`, then
  `foreground netflix` about 0.5 s later. A preload sends `preload` and
  `background` (status `preload`), not `launch`.
- **An overlay app comes forward and closes back to the app under it.** On
  an OLED65C11LB (webOS 6.5.3, firmware 03.53.45), the eARC Volume Overlay
  (`com.github.nikolay1243.earcvolume`, `"defaultWindowType": "overlay"` and
  `"transparent": true` in its `appinfo.json`), launched over Glasshouse
  Home, gave `launch`, then `foreground` with `windowType`
  `_WEBOS_WINDOW_TYPE_OVERLAY` (the card under it had `foreground` with
  `_WEBOS_WINDOW_TYPE_CARD`), then `close` and `stop` when it timed out. The
  card got no `background`. Launched over Live TV, it left Live TV in front
  after its close.
- **Switching off, tvpower's steps come before any close.** With the remote's
  power key, `getPowerState` replied `Request Power Off`, `Request Active
  Standby`, `Request Suspend` and `Prepare Suspend`, each with state `Active`
  and `onOff: "off"`, within 0.14 s. sam's closes followed 0.2 to 0.5 s after
  the first: `windowPolicy` for inputs behind the app in front, `powerOff`
  for Glasshouse Home, none for AirPlay. State `Suspend` came 1.74 s after
  the first step. LG's YouTube in front got `background`; a sideloaded
  YouTube build got `close`, 1.5 s before `Suspend`.
  Glasshouse Home was loaded again 1.2 s after it closed (0.188.0 to 0.196.0),
  so 1.4 to 1.7 s into switching off, as the TV suspended. A C1 that would not
  switch off for a few seconds, then started from cold, was reported on 0.196.0
  and not on 0.187.0 (#2789). Whether this load was the cause is not confirmed.
- **LG's Home takes the screen back while it starts.** Covered about 0.1 s
  after it showed, its card window went invisible and visible again about
  0.5 s later with no launch in sam, and sam named it in front. Covering it
  again at once repeated this up to seven times after one close; covering it
  once it had been in front 0.6 s did not, in 12 of 12. Its QML shows its
  window from several launch handlers (`launching`, `relaunching`, the
  registerApp `relaunch` event, and a launch mode kept until it is ready),
  and hides it on `background`, so a handler still to run shows it again.
  Its own `printLog` lines go to a `com.webos.app.home` PmLog context that
  the firmware does not register, so they are not in `/var/log/messages`.

## Home pressed with Home in front (C2, webOS 9.2.2)

- **The TV does nothing.** With Glasshouse Home in LG's Home's place and on
  screen, a Home key press (code 773 on `/dev/input/event1`) logged
  `IM NL_RCU_CONTROL_USE {"key_code":773}` from surface-manager and launched
  nothing, so the page never heard of it and its folder stayed open (#1254).
- **A launch from outside reaches the page as `webOSRelaunch`.**
  `com.webos.applicationManager/launch` with `com.webos.app.home` while it was
  in front did.
- **webOS 4 differs:** the remote key filter launches `com.tvweb.home` on every
  press, so the page hears each one (B8, 4.4.3).

## Reopening webOS 4's Home app (B8, webOS 4.4.3)

- **Launching `com.tvweb.home` while it runs only brings it to the front.**
  A page in it that had navigated to another site (a custom launcher's start
  page going to `https://example.com/`) stayed on that site through a launch
  from the server and a press of Home.
- **`com.palm.webappmanager/killApp` closes it,** and the next launch loads its
  `index.html` afresh. HDMI 2 opened normally straight after.

## Recent app pictures on webOS 4.4.3 (B8)

The B8 reports that `com.webos.service.recent` does not exist. Its running list gives app IDs and window types without snapshot paths. The snapshots are PNG files directly in `/tmp/snapshots`, named like `spotify-beehive_Mon_Dec_21_13_57_00_2026.PNG`. The app switcher matches the ID against visible apps and uses the file modification time for ordering.

## Recent apps and the remote

On the B8 (webOS 4.4.3), the system key filter sends separate
`recentPressed` and `recentReleased` signals for `WebOS.Key_webOS_Recent`.
The symbol in the firmware does not establish that the handset has that key.

### C2 (webOS 9.2.2)

In LG Home’s `MainView_M.qml`, Back calls `uiController.showRecents()`
only when `isHomeRecentsCondition` holds. This depends on the active shelf
and overlay state. The same key elsewhere can navigate back. The system
key filter (`systemUi.js`) handles `Key_webOS_Recent` separately through
`runFlashBack`, which switches to a previous app. Holding Home starts the
magnifier timer. None of these gestures launches a separate Recent Apps app.

The Glasshouse switcher decoded two 672 × 378 previews from the TV’s
recent apps service, including YouTube.

## LG Home's recent apps (G3, webOS 9.2.2)

Read on 19 October 2026 from LG's Home's QML under the Glasshouse Home
mount, and tried over SSH.

- **The panel is part of LG's Home.** Back on LG's Home's first page sets
  `uiController.isRecentMode` (`UIController.qml` `showRecents`), which slides
  `Recents.qml` up from the bottom. No `activateType` or other launch
  parameter opens it, so nothing outside LG's Home can show it.
- **Its list is `com.webos.service.recent`**, served by the surface manager:
  `listRecents` answers `recentsAppList`, newest first, each with `appId`,
  `title`, `cardSnapShotFilePath` (a JPEG in `/tmp/snapshots/<id>/`) and
  `customImageFilePath` (Netflix names `RECENTS.png` of its own). It is not the
  running list: Apple TV was listed after it had stopped, and YouTube and the
  browser, kept running in the background, were not.
- **Removing closes.** LG's Close and Close all call only `removeRecent
  { appId }` and `removeAllRecents {}`. Each closed the apps it removed:
  Netflix left `applicationManager/running` within 2 s, and Close all took
  Netflix and the Glasshouse app with it while YouTube and the browser,
  unlisted, kept running.
- A launched app joins the list once it has been left; launching Home over it
  is enough.
- **On a G5 (webOS 10.3.1)** the service is there with the same answers, but
  removing does not close: Netflix was still in `running` after
  `removeRecent` and after `removeAllRecents`, and `closeByAppId` then closed
  it. Snapshots are in `/tmp`, so apps left before the TV restarted are
  listed with `cardSnapShotFilePath` empty and only their
  `splashBackground`. Checked on 19 October 2026.

## LG's search and deep links (G3, webOS 9.2.2)

Read on 21 October 2026 from LG's Search app's QML
(`/usr/palm/applications/com.webos.app.voice/qml`) and tried over SSH on a
G3 in the UK.

- **Search is a luna service.** `com.webos.service.nlpmanager/search`
  `{ subscribe: true, query, start_index: 1, max_results: 24, category_name:
  "movie,tvshow" }` answers `searchStart`, `searchConnecting`, then
  `searchResult` and `sessionEnd`, in 0.7 to 0.9 s. Without `subscribe` it is
  refused (`6011`, `NLP invalid parameter`). Root needs no app id (`-a`).
- **Each result is one title on one service**: `title`, `type` (`movie`,
  `tvshow`), `thumbnail` (a 960x540 poster on `eic-ngfts.lge.com`, with a
  `#ADDSIZE#...` hint after it), `display_info` (`release_date`,
  `running_time`, `age_ratings`), `cp_thumbnail[0].cp_id` (the app id:
  `amazon`, `netflix`, `com.apple.appletv`, `com.wbd.stream`,
  `com.disney.disneyplus-prod`, `bbc.iplayer.3.0`, `cdp-30` for Plex) and
  `action_on_click.launch_parameter.itemId`. Dune (2021) came on three
  services, dated 3 September, 15 September and 21 October 2021.
- **The item's detail names the app's own id.** `com.webos.service.sdx/send`
  with `serviceName` `sdp_onnow`, `url` `content_discovery/item-detail` and
  `item_id`, `item_type=CONTS` in `bodyData` answers in about 0.5 s with
  `item.item_detail.exec_list.execs[]`: `exec_app_id` and `exec_id`. For
  Prime Video, Netflix and HBO Max the `exec_id` was the item id after its
  first `|`; for Disney+ it was its own (`page=play&id=...`).
- **applicationManager builds the deep link.** LG's Search launches
  `{ id, replaceParams: { deeplinkingParams: { target: "$CONTENTID", value:
  exec_id } } }`, and the app's `appinfo.json` holds the template, such as
  `{"contentTarget":"$CONTENTID"}` (Disney+ and HBO Max add
  `"handledBy":"app"`). Prime Video and Netflix opened at the film's page,
  Apple TV at an episode of Severance after its profile picker, BBC iPlayer at
  an episode's playback (asking to sign in), and Disney+ and HBO Max stopped
  at their own first-run privacy prompts.
- **A series opens at its latest episode** in LG's own Search:
  `exec_full` names it (Severance on Prime Video: series 2 episode 16, a
  bonus interview; The Bear on Disney+: series 5 episode 8). With
  `item_detail_type` `advanced` the detail adds `season_list` (each season's
  `conts_season_num` and `item_id`) and `tab_episode` (that season's items,
  `item_name` the episode number, real episodes listed before extras, which
  Prime Video numbers too). Any other type (`full`) gives Apple TV's show id.
  Each item id, less what precedes its first `|` and LG's tag (`AMAZON_`,
  `DISNEY_`, `BBC_`, `MAX_`), is the app's own id. Tried on 21 October 2026:
  Prime Video's season id opened its season page; Disney+'s season links
  (`page=browse&...`) left a blank screen, its episode links played; BBC
  iPlayer's programme id and a guessed `tv/episodes/` link failed or went to
  its home, its episode links played; Apple TV ignored its show id and a
  `tv.apple.com/gb/show/` link, cold or running.
- **The servers are LG's SDP.** `sdx/getHttpHeaderForServiceRequest` with
  `serviceName` `sdp_nlp`, `sdp_search` or `sdp_onnow` answers a top-level
  `HOST` (`GB.nextlgsdp.com`) beside device ids and LG account tokens, which
  should not be logged.
- **Only that host matters to search** (26 October 2026, firmware 23.25.55).
  Everything blocked `gb.nextlgsdp.com` and search failed (`errorCode` 6003,
  `Server response error`); Ads & telemetry plus an uploaded list holding only
  that host failed the same way; Everything with every name but that host
  searched normally.
- **Apps opened from search** (26 October 2026, Ads & telemetry): Prime Video
  at the Dune and Severance pages, Netflix at Dune: Part Two and Stranger
  Things, Plex at its film pages, BBC iPlayer playing Doctor Who and All
  Creatures Great and Small series 1 episode 1, Apple TV at Dune and
  Severance's latest episode. Apple TV, Disney+ and HBO Max showed a profile
  picker first when cold: Apple TV then went on to the title, HBO Max to its
  home; opened again while running, HBO Max played Dune and Succession and
  Disney+ played The Bear and Loki (protected video captures black, so the
  episode was not seen). LG's catalogue offered no titles on ITVX, Channel 4,
  5, YouTube, Paramount+ or Sky Store for 14 test queries.
- **luna-send over SSH needs stdin closed** (`</dev/null`): without it, it
  printed nothing and did nothing on the G3.
- **The TV's keyboard.** A focused text field brings up LG's keyboard, which
  takes the arrows. Its Enter reaches the page as key 13; its Back closes it
  without reaching the page and leaves the field focused, and
  `keyboardStateChange` with `detail.visibility` fires on the document, not
  the window. `com.webos.service.ime/insertText` and `sendEnterKey` type
  into it over SSH.
- **webOS 4 (B8, 4.4.3) answers the same search** with less in each title:
  no `type` (the result list's `domain`, `movie` or `tvshow`, gives it), no
  `display_info` and no `action_on_click`. LG's Search there asks for the
  detail of `content_set_id` and `content_id` joined by `|`, through
  `serviceName` `sdp_secure`; `sdp_onnow` answers `code` `0`, `Error`, with no
  response. On 1 November 2026 Disney+'s and Prime Video's The Office had
  `exec_list` entries; Netflix's titles and a Prime Video film were `ERROR
  ITEM NOT FOUND`. Netflix's `content_id` is its own launch string (`-Q
  m=http://api-global.netflix.com/catalog/titles/...&source_type=4`). LG's
  Search puts the `exec_id` into the app's `deeplinkingParams` itself, after
  `getAppInfo`, or gives it as `contentTarget` where the app has none.

## Glasshouse Home's view and the foreground (G3, webOS 9.2.2)

Measured on 18 October 2026 by launching apps over SSH and logging
`applicationManager/getForegroundAppInfo`'s subscription.

- Launching `com.webos.app.home` from Live TV, the view's
  `/api/home/catalogue` request reached the server about 0.2 s before sam's
  subscription named `com.webos.app.home`. Whatever the server learns from the
  foreground changing is not yet known when the view asks for its rows.
- An app launched cold (Channel 4, BBC Sounds) is named once, 2 to 3 s after the
  launch, with nothing in between. Once, during the first launch of BBC Sounds
  that session, LG's app store (`com.webos.app.discovery`) was named for about
  10 s before it; this could not be made to happen again.

## Home screen (webOS 9.2.2, C2)

**The home app** is `com.webos.app.home`, a native QML app in
`/usr/palm/applications/com.webos.app.home/qml`. The source is readable. It
uses the "multiple home" layout (`isMultipleHome`), built from
`Standalone/Components`.

**The first screen is laid out from an XML file.** `MainView_M.qml` loads
`/mnt/lg/cmn_data/manifest/home_layoutShelfView.xml` (or `home_layout.xml`,
depending on `testLayout`), and falls back to the copy in
`qml/UserInterfaceLayer/` when that is missing or empty. The folder does not
exist on a stock C2 and is writable. LG's file lists four parts:

| `type` | On screen |
|---|---|
| `Hero` | The banner, and the profile, notification, settings and search icons beside it |
| `Qcard` | The coloured "Quick Card" ribbon: Get Special Offers, Sports, Gaming, Music |
| `AppList` | The app tiles |
| `AdShelf` | Recent Input and Device Functions (Edit App List, TV Guide, User Guide, Home Hub) |

A layout with only `<item type="AppList" itemX="24" itemY="24" itemWidth="1872"
itemHeight="173" focus="true" option="webOS24"/>` shows the app tiles alone at
the top. The `<layout>` element also takes `bgColor`, and `type` can be
`ShelfView`, `LifeStyle` or `TabView`.

**Moving the parts is not possible.** The parts stack one under another from
the top: `itemY` on the app list, `vMargin` on `<layout>`, and a `margin` item
(whose `MarginComponent.qml` is missing from this firmware) all left the app
tiles at the top. Only the banner uses its `itemY`.

**The rows below the first screen** (Live TV, LG Channels, Shopping, Amazon,
Editor's Pick and others) come from LG's server, as `ai_home_info` in the reply
to a `service_setting_secure` `getConfig` request with `requester: ai_home`.
The home app logs that reply to `/var/log/home`. No setting or layout attribute
turns them off: `Model/ShelfList.js` `_filterShelfItem()` decides which are
shown, so removing them means changing that file.

**With Home Promotion off** (`general.homePromotion`), the banner does not go
away: it shows "Start a new experience with webOS." and a Go to Apps button.
With Content Recommendation off as well (`other.contentRecommendation`), the
advert row shows Recent Input and Device Functions instead.

**An HDMI input can be a Home tile.** `applicationManager/addLaunchPoint` with
`{ id: "com.webos.app.hdmi2", title: "Mac", params: {} }` is accepted, and the
tile shows LG's HDMI icon and opens the input.

**A tile can be moved.** `applicationManager/moveLaunchPoint` with
`{ launchPointId, position }` (0 is first) changes the order the app manager
lists, and the order stays, but the home app shows it only once it starts
again. A tile added with `addLaunchPoint` goes at the end of the apps, and
shows straight away.

**The banner cannot be blanked.** The layout's other banner types,
`AlwaysReadyPreview` and `Seiro`, in the `Hero` item's place, draw the same
picture, "Start a new experience with webOS." and Go to Apps button while Home
Promotion is off. That picture and text are in the home app's own files.

**The home app reads its layout only when it starts.** Reopening Home does not
reload it. Restarting it:

- `applicationManager/closeByAppId` only sends it to the background.
- Killing the process makes the TV restore it from its CRIU checkpoint, so the
  old layout comes back. The checkpoint is in `/tmp/checkpoint/com.webos.app.home`,
  restored from a copy in `/mnt/lg/cmn_data/checkpoint/com.webos.app.home`
  (LG's `criu_copy_img.sh` copies one to the other at boot). With only the
  `/tmp` copy deleted, the kill restored the flash copy and the old layout;
  with both deleted, it starts fresh.
- A fresh start makes a new checkpoint straight away, and a restart afterwards
  restores that one.

**At boot the home app starts fresh.** After `reboot` (`/sys/power/mode` reads
`resume`), it was a new process (pid 2442 is simply its place in the boot
order), and the copy in flash was rejected: `criu images( com.webos.app.home )
hashes are different !!.. will be deleted` in `dmesg`. So:

- The layout file survives a restart, and a power-on after the TV was unplugged
  at the wall, with nothing re-applied, since a fresh start reads it. Both
  booted with `/sys/power/mode` reading `resume` and the home app started fresh.
- A bind mount over one of the app's files (a changed `ShelfList.js`) does not:
  the home app starts about 5 s into boot, before anything a rooted TV runs, so
  it has to be mounted again and the home app restarted.

**Undoing it**: deleting `/mnt/lg/cmn_data/manifest` and restarting the home app
brings back LG's layout. Launch points added with `addLaunchPoint` are removed
with `removeLaunchPoint`.

**Which TVs have this home app.** Glasshouse's Home screen layout is offered
only on webOS 9. webOS 3 and 4 have a different, plainer home app, and webOS 10
and later have a Flutter one (its log lines come from `flutter-client`). The
QML has code for LG's webOS 23 (`webOS23Test`, the `webOS23` app list style),
so a webOS 8 TV may read the same layout file; that has not been tried.

## Hiding an app's tile on webOS 10 (C2, webOS 10.3.1)

- With Glasshouse 0.196.0 on an OLED42C24LA (webOS 10.3.1, firmware 33.31.68),
  `blockSystemApp` for `com.webos.app.camera` and `com.webos.app.lifeonscreen`
  answered `errorCode` 1 "exist in listLaunchPoint: <id>", so sam never reread
  their manifests and no tile was hidden (#366). It is the answer a C3 and a G5
  on webOS 11.2.0 gave for `amazon.alexa.view` (#1498). The apps it works for,
  LG's Home and the screen saver, have no launch point.
- **Not tried:** `updateLaunchPoint` with `hidden: true`, which hid that view's
  launch point on the G5, on an app shown on LG's Home, and whether LG's Home
  then leaves the tile out.

## Hiding system tiles via `updateLaunchPoint` on webOS 11.2.0 (OLED65C45LA, firmware 43.21.96)

Verified on 27 December 2026:

- `com.webos.applicationManager/updateLaunchPoint` accepts
  `{"launchPointId":"<id>_default","hidden":true}` and `false`, returning
  `{"returnValue":true}` and updating `hidden` immediately in
  `listLaunchPoints` without bind-mounting `appinfo.json` or restarting `sam`.
- `listLaunchPoints` also includes internal `systemApp: true` entries that LG
  ships with `hidden: true` already (such as `com.webos.app.camera`,
  `com.webos.app.lgchannels`, `com.webos.app.sportsteamsettings`,
  `com.webos.app.storagemanager`).

Verified on 28 December 2026:

- After hiding Multi View (`com.webos.app.multiviewsettings`) and rebooting,
  its launch point remained `hidden: true` and `/var/lib/tvweb/hidden_apps`
  retained the ID, so uninstalling Glasshouse must restore hidden tiles.

## LG's blocked-app list on webOS 10 (C2, webOS 10.3.1)

On a C2 updated to webOS 10.3.1, adding an app on the Home screen
(`com.webos.app.camera`) to configd's `profile.blockedAppList` left it on Home
and sam's pid unchanged, checked from 0.01 s to 10 s after. On webOS 9.2.2 the
same change takes the app off Home within 2 s, which is how tile hiding and
screen savers make sam reread apps without restarting it (#366). `/usr/sbin/sam`
names `profile.blockedAppList` on both, so webOS 10's sam has the setting and
does not act on it.

What webOS 10's sam does act on is `applicationManager/blockSystemApp` followed
by `releaseBlockSystemApp` for one app id. On a C5 (webOS 10.3.1) with a bind
mount over `com.webos.app.screensaver` that changed its manifest from Flutter
to QML, the two calls returned within the same second, `getAppInfo` reported
`type: qml` at once, sam kept its pid, and LG's
`/var/preferences/com.webos.applicationManager/blockedSystemAppList/USA.json`
(eight ids there) was byte-identical before and after. The block does not stop
a running instance. The screen saver then ran under `qml-runner`, and two screen
saver, standby and wake cycles left the picture intact (YouTube reached the
MAIN sink with `activation: true`). The same calls have run at every boot of an
LG Home replacement on that C5 since 2026-10-11. A reboot between the two calls
would leave the app blocked, so they stay together and the release is retried.

Not every sam with the block has the release. A G3 (OLED77G3PUA, webOS 8.4.0,
firmware 13.40.76) took `blockSystemApp` for `com.webos.app.home` and answered
`releaseBlockSystemApp` with `Unknown method "releaseBlockSystemApp" for
category "/"` (-1); LG's Home then answered a launch with -101 "not exist"
until a reboot cleared the block, and `blockedSystemAppList` was not on disk
(#1493). A C2 (webOS 9.2.2) answers the release the same way, though
`/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema` is there, so
the schema does not say the release is. A release of an app that is not
blocked changes nothing (a C5 answers `returnValue: true`), so it is asked
first, and nothing is blocked where it is unknown. Glasshouse Home runs as an app
of its own from 8.4 for that reason; a C3 on 8.3.1 took the takeover (#1368).

webOS 11 changes the block's parameters. On a G3 (OLED65G36LA, webOS 11.2.0,
firmware 43.21.71) `/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema`
requires `forceBlockSystemApp` as well as `id` ("force blocking system app for
WEE platfrom"), and `{"id":...}` alone is answered `errorCode` 2, "invalid
parameters"; a C2 on webOS 10.3.1 requires only `id`. With
`"forceBlockSystemApp": false` the block returned true, the release (still `id`
alone) took it out, `blockedSystemAppList/GRC.json` was byte-identical
afterwards and sam kept its pid. A QML screen saver over the Flutter one was then
reported as `type: qml`, ran, and held through standby and a full reboot, with
ARC sound and HDMI-CEC working afterwards (#768). The same G3 has no
`profile.blockedAppList`: `getConfigs` lists it in `missingConfigs`.

On that C5 a standby after about a day of uptime ends in LG's own refresh
reboot (`PowerOnReason: rebootByOnRegular`, next to "Instant Boot Refresh
Timeout" in `tvpowerd`), which clears tmpfs and bind mounts; and sam came back
as the same pid after it, so a pid check alone does not show a restart there:
`ps -o etime` and `/proc/uptime` do.

## Identifying web app processes (OLED65B8SLC, webOS 4.4.3 and OLED42C24LA, webOS 9.2.2)

On both TVs, `com.webos.applicationManager/running` returned a
`webprocessid` matching the Linux PID of each running web app's
`WebAppMgr --type=renderer`, including preloaded bars. On the B8,
Glasshouse Home still had a renderer while HDMI 2 was in front.
On the C2 the shared browser's command line included the LG browser's
app directory even when that app was absent from the running list.
Neither the browser nor `surface-manager` had an individual app owner.

## Preloaded apps closed for memory (OLED65B8SLC, webOS 4.4.3)

- `/etc/palm/memorymanager-conf.json` gives each kind of app a priority.
  Preloaded ones (`UNIT_TYPE_PRELOAD`) have the lowest, 0; a running app has 2
  and the one in front 9. An app started with `"preload": "full"` is closed
  first when memory is short.
- With a QML screen saver over Glasshouse's IPTV app, the TV closed the four
  preloaded bars 2 to 4 s after each load. Loaded again 0.3 to 1.2 s after each
  close, they were loaded 194 times under screen savers in one day's log, up to
  44 times in a minute, without one of them being shown. LG's Settings and
  input list opened over and over did the same, 81 times.
- It does not happen under every screen saver. It was brought on by filling
  `/tmp`, which is in memory: with `MemAvailable` down to about 140 MB all four
  bars were closed within seconds, and with more filled so were LG's own
  `livetv`, `livemenu` and `hdmi1` to `hdmi4`, which LG starts again when an
  input is opened. `MemAvailable` then rose from 229 to over 500 MB.

## Closing LG's input apps in the background (OLED65B8SLC, webOS 4.4.3)

- `livetv` and `hdmi1` to `hdmi4` are each a `com.webos.app.inputcommon`
  process of about 45 MB. None is in LG's lists of apps to load at start, but
  each stays loaded after it is first opened.
- With Glasshouse's IPTV app in front and all five loaded, `MemAvailable` was
  176 MB. Closing `hdmi1`, `hdmi3` and `hdmi4` with `closeByAppId` brought it to
  364 MB, and the other two to 452 MB.
- None came back by itself. Opened again, each window showed 0.3 to 0.5 s after
  the launch, against 0.02 to 0.03 s for one still loaded. HDMI 2 was closed and
  opened three times.
- A satellite channel played through `utp.broadcast` in a page with `livetv` closed.
- **On an OLED42C24LA (webOS 9.2.2) it does not last.** `getPreloadPolicy` there
  lists `livetv` and `hdmi1` to `hdmi4` as `periodic`, and the preload manager
  launched `hdmi1`, `hdmi2` and `hdmi3` again 6, 14 and 23 s after they were
  closed. The B8's list names none of them.

## App jails and DNS (50NANO753PR, webOS 6.5.3)

Native apps run in a jail, `/var/palm/jail/<id>`, made by `/usr/bin/jailer`
from `/etc/jail_*.conf`. YouTube (`youtube.leanback.v4`, Cobalt, `"type":
"native"`, `"privilegedJail": true`) runs in one. `/var/palm/jail` also held
jails for Netflix, Amazon, the web browser, Jellyfin's service, LG's voice and
ThinQ adapters, and `wap`.

- **A chroot, not a container.** YouTube's process has the jail as its root
  (`/proc/<pid>/root`) and the same mount, network and UTS namespaces as PID 1,
  so a mount made on the TV under the jail is what the app sees, and it reaches
  connmand's relay at `127.0.0.1:53`.
- **resolv.conf and hosts are copies.** The jail's `etc/resolv.conf` and
  `etc/hosts` are plain files. `jail_native_builtin.conf` names
  `copy /etc/hosts`; nothing there names `resolv.conf`, yet it is copied too.
  Both are written each time the jailer resets the jail, which touches
  `jail-reset.6.5.3-47` in it: at every launch, including the preload
  manager's own relaunches in the background after the app was killed. The
  jail's other directories persist between launches.
- **The hosts copy can predate the ad blocker.** After a reboot, YouTube's jail
  was reset at 21:47:58 and Glasshouse mounted its table over `/etc/hosts` at
  21:48:17, so YouTube had LG's 237-byte file until its next launch, which
  copied the 5617-byte table.
- **Cobalt uses the jail's resolver.** Its binary calls `getaddrinfo` (glibc
  2.28 in the jail) and holds no DNS-over-HTTPS or fixed resolver names. With
  the jail's `resolv.conf` naming a logging relay on `127.0.0.53`, YouTube
  sent it `www.youtube.com`, `www.gstatic.com`, `i.ytimg.com`,
  `redirector.googlevideo.com` and others, and played normally.
- **Only a write after the copy holds.** A writable bind mount over the jail's
  `resolv.conf` stays mounted, but the next launch copies the TV's file through
  it. A read-only one makes the copy fail: YouTube did not start, its
  `jail-reset` marker was gone, and a launch sent after the mount came off was
  not logged by sam; the next one, 2 minutes 47 seconds after the failed
  launch, started it normally. Writing the file again right after the copy worked: the copy
  came 1.5 s before YouTube's first lookup. Rewriting it while YouTube ran
  brought no lookups to the new server in 70 s, so a running app is not
  counted on to read it again.
- **An app can open before the server.** In one boot, Glasshouse's boot hook
  ran 34 s in, YouTube was opened from Home at 36 s (its jail reset then), and
  the server was listening at 48 s. That YouTube kept the TV's DNS until it
  left the screen 7 minutes later and a new YouTube process started.
- **Web apps share the browser's DNS environment.** WebAppMgr's browser
  runs outside the per-app jails. Individual renderers have their own PIDs.

The compositor (surface-manager) runs every remote key through a chain of
JavaScript filters named in the configd key
`com.webos.surfacemanager.keyFilters`: `{ file, handler }` pairs, LG's from
`/usr/lib/qt5/qml/KeyFilters/` (`appLaunch.js`, `systemUi.js` and others; 12
entries on a B8, 18 on a C2). Each handler returns `KeyPolicy.NextPolicy` to
hand the key on, `Accepted` to consume it, or `NotAccepted` to pass it to the
app in front. Remote Keys puts its own filter first.

- **Rebuilt on a change.** Writing a new value to the key makes the compositor
  load its filters again at once. configd does not report a value written
  unchanged, so a filter file changed in place needs the entry taken out and
  put back.
- **Read at boot.** configd keeps the value, and the compositor loads the chain
  before Glasshouse starts: after a reboot, a key mapped there opened its app
  35 s (C2) and 40 s (B8) in, with the server not yet running.
- **A missing file is skipped.** With the first entry naming a deleted file,
  after a reboot the next filters still ran: the TV key opened Live TV through
  LG's filter on both TVs.
- **Keys sent over the network go through it.**
  `com.webos.service.networkinput/test/sendKeyCode` with a Linux key code (the
  `IR_KEY_*` value in `/usr/share/X11/xkb/keycodes/lg` less 8: Blue 401, TV 377)
  reached a mapped key's filter like the remote's own press.
  Without a source check, a paired SSAP WebSocket controller's input socket
  also triggered a Blue screenshot mapping with `type:button` / `name:BLUE`,
  producing a complete 960×540 PNG without calling a capture API.
- **LG's filters can check the input source.** The inspected compositor passes
  a fourth `deviceId` argument. LG's `preProcess.js` calls
  `global.getDeviceType(deviceId)` and permits long-press handling only for
  `RCU` and `MRCU`, rejecting device ID `-1`. IR Blue presses reported `RCU`
  (device ID `1`); Magic Remote presses reported `MRCU` (device ID `2`). Each
  of two IR and two Magic Remote Blue presses produced a complete 960×540 PNG
  through the deployed filter. Four paired WebSocket presses (empty device
  type, device ID `10`) reached the TV's button listener but produced no
  screenshots. Device IDs are observations, not constants to match. Older
  compositor versions remain untested.
- **Evdev distinguishes the three Blue inputs on webOS 10.** Two presses each
  from the IR remote, Magic Remote and a paired WebSocket controller all sent
  code `401`. The devices were `LGE RCU`, `LGE M-RCU - Builtin [0]` and
  `Smart Remote RCU Input`, respectively. All three appeared under the virtual
  input tree in sysfs. The paired controller's events appeared only on its own
  device.
- **`sendKeyCode` refuses the streaming buttons.** On an OLED65B8SLC (webOS
  4.4.3) it answered `errorCode -1000, "invalid key"` for 1037 (Netflix),
  whether the button was set or not. The same code written to `LGE RCU` (a
  press, a sync, a release 60 ms later) went through the filters, and with
  Netflix left to LG opened its page. Written to `Smart Remote RCU Input` it
  did nothing. `LGE RCU` there and on an OLED42C24LA (webOS 9.2.2) declares
  every code in LG's key table (`/sys/class/input/event1/device/capabilities/key`)
  but `IR_VIRKEY_TEXTHOLD`.
- **A filter's timer can launch an app on webOS 4.** On the same B8 a
  `genericTimer` callback set from a key handler reached `applicationManager`
  and opened an input while the key was still down.
- **The second 4K capture sampled a later frame.** On webOS 10.3.1, two
  `executeOneShot` requests for 3840×2160 `DISPLAY` PNGs started 53 ms apart.
  The clock drawn on the second captured frame was 96 ms later than the first
  request's successful reply. Both PNGs were complete.
- **A filter can send keys over the network.** On a C3 (webOS 10.2.2) the
  filter's own `lunaCall.send` to `networkinput/test/sendKeyCode` with play
  207, pause 119, stop 128, rewind 168, fast forward 208, volume up 115, volume
  down 114 and mute 113 acted as the remote's keys. A play/pause toggle that
  first asked `com.webos.service.acb/getForegroundAppInfo` (then
  `com.webos.media`'s) and sent pause or play did nothing.
- **A mapped microphone button can switch the TV off.** Power off in Remote
  keys was tested with the microphone button on an OLED65C43LA, webOS 10.3.1,
  firmware 33.31.61. The filter requests standby through tvpower on release.
- **A rebuild re-runs LG's `init()`s.** In Game mode each write of the key
  opened the Game Dashboard (`NL_GAMEDASHBOARD_ENTERED`,
  `"entered_by":"HotKey"` in `/var/log/messages`) on the C2. Launching an app
  the same way does not.
- **Filters can subscribe over luna.** LG's use the global `lunaCall.subscribe(
  service, method, payload, callback, true)`. A filter subscribed to
  `com.webos.service.config/getConfigs` gets a changed value about 0.1 s after
  `setConfigs`, on the B8 and the C2, so its behaviour can change with no
  rebuild.
- **The voice assistants' buttons are ordinary hotkeys.** On a C2 (webOS 9.2.2)
  `appLaunch.js` handles `Key_webOS_ALEXA` (IR 1094) and
  `Key_webOS_GoogleVoice` (IR 1125) like the streaming buttons, launching the
  assistant's app on a press, while the microphone button
  (`Key_webOS_Voice`, RF 436) goes to voice control. The same file names about
  20 regional streaming buttons (Hotstar, Stan, Wavve, U-Next, TVer and others).
  A 55QNED70A (webOS 10.3.1, Brazil) names the same set, among them
  `Key_webOS_Globoplay`, which opens `globoplaywebos` and is on Brazilian
  remotes. An OLED77B46LA (webOS 10.3.2, United Arab Emirates) names
  `Key_webOS_Shahid` (IR 1092, Qt 18874462), which opens `net.mbc.shahid-lgapp`
  and is on Middle East remotes (#1348).
  On a CX (webOS 5.5), the microphone button set to an app through the filter
  opened it on a press and on a hold alike, and set back to LG's own it started
  voice control again (#1034).
- **Red and Green pass straight through on webOS 4.** On a B8 (webOS 4.4.3),
  `/usr/lib/qt5/qml/KeyFilters/` matches `WebOS.Key_webOS_Yellow`
  (`appLaunch.js`, a 5 s hold calling `global.launchAGP`) and
  `WebOS.Key_webOS_Blue` (`systemUi.js`, `magnifier.blueReleased()`), while
  `WebOS.Key_webOS_Red` and `WebOS.Key_webOS_Green` have no filter case and
  reach the foreground app directly, though `libwebosglobalplugin.so` and
  `/usr/share/X11/xkb/keycodes/lg` (`IR_KEY_RED`..`IR_KEY_BLUE`, 406–409)
  define all four.
- **Filters get the compositor's timers.** `StarfishKeyFilter.qml` hands every
  filter `genericTimer` (`set(ms, callback)`, `cancel`, `isRunning`), as LG's
  `appLaunch.js` uses it. On a change to the key it cancels every
  `genericTimer`, destroys the filters and loads them again, running each
  `init()`. On a G3 (webOS 9.2.2), a 90 s timer set in Glasshouse's `init()`
  ended its hold on Home: with `starting` set and nothing mounted, Home 5 s
  and 30 s after a reload showed the toast and stayed where it was, and 96 s
  after it opened LG's Home. `Date.now()` cannot time this: the system log starts at
  2023-01-01 and jumps when the TV sets its clock.
- **Home sent over the network does nothing.** On the G3, `sendKeyCode` with
  773 (`IR_KEY_HOME` 781 less 8) neither opened Home nor reached the hold,
  while Search (217) and Settings (139) did. Writing 773 to the remote's own
  input device (`LGE RCU` in `/proc/bus/input/devices`, `event0`) acted like
  the remote's Home.
- **configd takes any name and cannot forget one.** `setConfigs` stores a key
  it has never heard of (`glasshouse.remoteKeys`) in
  `/mnt/lg/cmn_data/var/preferences/configd_factory_db.json`, kept across
  reboots. There is no delete method, and setting `null` is ignored.

## A refused start copy of Home (OLED65C66LB, webOS 11.0.0)

- With Glasshouse Home's copy in `/media/system/apps/usr/palm/applications/com.webos.app.home`, `sam` ran it as Home, but every launch stopped at prelaunch: `APP_LAUNCH_ERR ... "where":"handle_drm_status"`, `-302 Failed to identify a proper DRM file` (#2242).
- While it ran the copy, `sam` refused the reread: `blockSystemApp` answered "this app is not system app: com.webos.app.home". The copy's type is `web`, as Glasshouse Home's is, so a check by type alone passes. `getAppInfo` kept `folderPath` at the copy and `version` `99.0.0` after the copy was retired and the bind mount was in place, and Home still answered `-302` until the TV restarted.
- At the next start, `getAppInfo` gave `/usr/palm/applications/com.webos.app.home`, `1.0.0`, `vendor: tvweb`, and Home opened.
- A 55QNED82B (webOS 11.0.0, firmware 43.02.94) refused it the same way on Glasshouse 0.180.0 and on a 0.196.0 test build (#2310): first at 29 s, from bootd's own launch, then at every launch checked in that start. The screen stayed black until Live TV opened at about 120 s. So the setting is not offered on 11.0.0. A G4 on webOS 11.2 opens the copy.
- There the first refusal was missed: by the file times, `/var/log/messages` had rotated twice before the server read it at about 45 s, and the refusal at 68 s was acted on instead. Older lines are in `messages.*.gz`. Reading them would not have saved that start, as `sam` keeps the copy until a restart.

## Glasshouse Home opened while LG's Home closes (55QNED82B, webOS 11.0.0)

From the system log of one cold start, firmware 43.02.94, reported by rp1231 in
#2310. Times are seconds since power-on.

- LG's Home was open from a Home press. The boot hook sent it SIGTERM and
  launched `com.webos.app.home`, by then the web app, at 51.73. sam logged
  `unexpected transition`.
- LG's process went at 53.06: `Exiting loop` at 52.0, `Terminator thread:
  reached timeout!` at 52.98. sam then logged `APP_CLOSED` for
  `com.webos.app.home`, although WebAppMgr was running its page (pid 5673).
- WebAppMgr's `showWindow()` came at 53.23, and no window was mapped for it up to
  96 s. Each later launch was an `APP_RELAUNCH` that only raised the page.
- `closeByAppId` answered "app is not running", and sam's `running` list had no
  Home about three minutes in, with the page's process still there.
- "Hide LG's Home while the TV starts" failed there on 0.180.0 with
  `handle_drm_status` -302, as on a C6 (above).
- **Not tried:** whether WebAppMgr's `killApp` ends such a page on webOS 11.

## LG's Home started again behind Glasshouse Home (G3, webOS 11.2.0)

Reported in #1042 by BlueSink from an OLED77G3PUA, firmware 43.21.71. A minute
or two after the takeover stopped LG's Home, with sam already reporting
`com.webos.app.home` as `web` in the `home` category, new `flutter-client -i
com.webos.app.home` processes appeared, launched by
`com.webos.service.preloadmanager`. Home presses then logged five or six `SAM
NL_APP_LAUNCH_BEGIN` for `com.webos.app.home` (caller
`com.webos.starfish.keyfilters`) with no `LSM NL_VSC` after them, while launches
by luna-send still drew the view. Stopping LG's Home every few seconds and
`preloadmanager/setPreloadPolicy` with `{"application":{"id":"com.webos.app.home",
"isEnabled":false}}`, sent again about once a minute, kept Home opening through
reboots.

## The preload manager launching Home during playback (B4, webOS 10.3.2)

Reported in #1372 from an OLED77B46LA, with Glasshouse Home in LG's Home's
place. While Jellyfin played a 4K Dolby Vision file at 94 Mbps, with
`MemAvailable` under 200 MB, `com.webos.service.preloadmanager` launched
`com.webos.app.home` three times in 90 s (`preloadType` `periodic`,
`preloadMode` `criu`). After the third, surface-manager hid Jellyfin's window
and showed Home's, and under four minutes later Jellyfin was no longer running.
With `setPreloadPolicy` `isEnabled: false` for `com.webos.app.home` the preload
manager launched only HDMI 4 in nine minutes of the same file, and set back to
`true` it launched Home 8 s later.

## `setPreloadPolicy` holds calls without replying outside `ACTIVE` (C4, webOS 11.2.0)

In `/usr/bin/webos-preload-manager` on an OLED65C45LA (webOS 11.2.0, firmware
43.21.96), `PreloadManager` subscribes to
`luna://com.webos.service.tvpower/power2/getPowerState` with
`{"subscribe":true,"names":["preloadApp"]}` and keeps a readiness flag
(initialized to `false`). `onPowerStatusChange` sets it to `true` on `"ACTIVE"`,
replaying any queued calls, and back to `false` on `"POWER OFF"` (which
`power2/getPowerState` reports during `Active Standby`). While the flag is
`false`, `setPreloadPolicy` logs `Pending-setPreloadPolicy`, queues the
`LSMessage`, and sends no reply — so `luna-send -w 2000` times out after 2 s.
Once `"ACTIVE"`, the same call answers `{"returnValue":true}` in ~20 ms.
`/etc/systemd/system/preload-manager.service` also runs as `Type=idle` with
`Requires=surface-manager.service` and `After=surface-manager.service`, so it
starts late in boot and restarts whenever the compositor restarts, resetting
the flag and its in-memory policy until `"ACTIVE"` arrives again.

## Promoted stub apps (G3, webOS 9.2.2; C2, webOS 9.2)

On 18 October 2026, with a network-wide ad blocker in the house switched off,
two apps appeared within 3 s of each other: `webos.day` (LG Streaming Week)
and `com.miniclip.eightballpool` (8 Ball Pool). Both have `type: "stub"`,
`internalInstallationOnly: true`, `requiredEULA: "generalTerms"` and vendor
`lgmtv.app@lgepartner.com`, are removable, and are in
`/media/cryptofs/apps/usr/palm/applications`. Their image files were dated
14 September and 6 October, their `appinfo.json` the minute they arrived. The
notification list showed "Some apps are available for update" the same
minute. Neither name is on Glasshouse's ad-blocking list.

On 4 December 2026 at 16:45:09 UTC, during a background `rebootByOnRegular`
reboot on an OLED42C24LA (webOS 9.2, fw 23.25.55), LG pushed `com.fvp.uktv`
(`U`, `type: "stub"`, `internalInstallationOnly: true`, `removable: true`,
vendor `tech-smart@digitaluk.co.uk`) into
`/media/cryptofs/apps/usr/palm/applications/com.fvp.uktv` even though
`appUpdateMode` was `"manual"` and `contentminer.service` was inactive;
`appinstalld` downloads and installs stubs from the configured SDP server
(`GB.nextlgsdp.com` in `/var/palm/data/com.webos.appInstallService/serverInfo`,
`&stub=Y`). Calling `com.webos.appInstallService/remove` removed
`com.fvp.uktv` cleanly from both `listApps` and disk.

## LG's placeholder for YouTube (UM7290, webOS 4.10.2)

A 55UM7290PTD has `/mnt/otncabi/usr/palm/applications/youtube.leanback.v4`:
an `appinfo.json` with `type: "stub"`, version 0.0.1 and vendor `LG Electronics,
Inc.`, the placeholder for the store's YouTube. The installer's check for an
id that is already part of the TV system found it, so YouTube Foxtended
(`youtube.leanback.v4`, a Homebrew Channel app that replaces YouTube on these
TVs) was refused with "already part of the TV system". Installing it with
`com.webos.appInstallService/dev/install` works, and puts the real app under
`/media/developer/apps`, next to the placeholder. The installer now skips an
id whose folder holds only a stub.

## Home screen (webOS 10 and 11)

From layout dumps in #612 (a C2 on 10.3.1, a B4 on 10.3.2, a C4 on 11.2.0)
and others' work on webOS 10
(github.com/mareklarek/webos10-homescreen-customization and its issue 2).

- **The home app is Flutter.** Its layout is
  `/usr/palm/applications/com.webos.app.home/data/flutter_assets/assets/home.xml`,
  a vertical list of items by `id`: `margin` (spacing, with a height),
  `container` holding `globalline` (the side buttons) and `herobanner`,
  `qcardList`, `appList` and `recommendedShelf`. The files were identical on
  the two webOS 10 TVs, US and EU.
- **webOS 11 differs**: `home.xml` has two pages (`pageCount="2"
  defaultPage="1"`), page 0 holding a full-screen `mypage` item (with a new
  `home_widget_template.xml`) and page 1 holding `herobanner` (`3840x936`),
  `margin` (`60`), `qcardList` (`180`), `margin` (`72`), `appList` (`252`),
  `margin` (`72`), and `recommendedShelf` (`531`, `autoFocus="true"`). It drops
  `globalline` and `container`. The banner images are ASTC textures
  (`images/{hd,2k,4k}/bg_banner_img*.astc`, 4K header `5x4` block, `3492x900`).
  Verified on an OLED65C45LA (webOS 11.2.0, `43.21.96`): removing `qcardList`
  (+ its top margin) and `recommendedShelf` while growing `herobanner` to 1707
  and moving `autoFocus="true"` onto `appList`, dropping page 0 (`pageCount="1"
  defaultPage="0"`), blanking the two banner strings in `i18n`, replacing the
  `.astc` files with a 32-byte 5×4 solid-black ASTC block, and replacing them
  with a plain JPEG all rendered cleanly without crashes or artefacts.
- **No writable layout path.** On the 11.2.0 C4, `lib/libapp.so` names
  `home.xml`, `home_layoutShelfView.xml` and `home_wee.xml`, and the only
  `/mnt/lg/` path in it is the Gallery's AI Art folder. So unlike webOS 9 the
  layout can only be changed by mounting over the folder.
- **What works, from others on webOS 10:** taking out `qcardList` and
  `recommendedShelf`; replacing the banner image (`images/{hd,2k,4k}/bg_banner_img.png`)
  and its text (in `i18n`, a symlink to `/mnt/lg/wee/ui_l10n/...`); shrinking
  `globalline` to 0 by 0, placed after `herobanner`. Taking `globalline` out
  left the screen black. Icon size is in `libapp.so` and the clock item works
  only in the senior layout.
- **The home app runs as `flutter-client`.** On a C2 (webOS 10.3.1) its
  command line is `/usr/bin/flutter-client -i com.webos.app.home`, so
  `pidof com.webos.app.home` finds nothing. Other Flutter apps run as
  `flutter-client` too; the `-i` argument names the app. Killed with SIGTERM,
  the TV started it again with the changed layout.
- **Rows are stacked from their heights.** With `qcardList` and
  `recommendedShelf` only taken out, the apps row sat in the middle of the
  screen on a C2 (webOS 10). mareklarek's layout keeps it at the bottom by
  growing `container` and `herobanner` to 1803 (from 900), so the removed
  height has to go to the banner.
- **An overlay mount is enough.** The kernel has overlayfs: LG's folder as
  `lowerdir` and a small folder with the changed files as `upperdir` applied
  in 0.08 s on a G5 (10.3.1), against 0.54 s for copying the whole folder
  (28.7 MB, 525 files) and bind-mounting the copy. Restarting the home app
  (killing it) reads the new layout; no black picture was reported from it.
  Mounted from a webosbrew `init.d` hook, the home app was running with the
  changed layout about 29 s after power-on.

## The apps' recommendations (50QNED87T6B, webOS 10.2.2)

- **The cards come from the apps, not LG's servers.** Netflix, Prime Video,
  Disney+, HBO Max and YouTube each give the application manager a list of
  titles. `luna://com.webos.service.applicationmanager/getAllContents` with
  `{}` answers with all of them, read on the TV: `allContents`, one entry per
  launch point (`netflix_default`), each with `contents`. A `type: 'title'`
  entry heads each list and is empty; the cards are `type: 'content'` with
  `titleText`, `category` (Netflix: "Continue watching for …", "Top picks
  for you today"), `image.url` (480 x 270, on the app's own servers) and
  `onClick: { targetAppId, contentId, launchParam }`. 70 cards across the five
  apps on this TV; the browser's list was empty.
- **LG's Home reads them as its `NowStreamingProvider`.** `libapp.so` names
  `applicationmanager/getAllContents` there, and `applicationManager/getContents`
  (which refuses `{}` as invalid parameters). The `recommendedShelf` itself is
  LG's: `[SDP Shelf Data]` and `[ContentMinorShelf]` ask
  `com.webos.service.admanager/requestBannerInfoWithoutContextIndex` and
  `com.webos.service.sdx`.
- **A card opens through `contentTarget`.** `contentId` is the app's
  `contentTarget` launch parameter, the convention `libapp.so` names beside
  `targetAppId`. Each card also has an `onShow` (`{ method: 'invoke', service:
  'amazon.service', contentId }`) that tells the app it was seen.
- `com.webos.service.discovery/getRecommendationData` and
  `com.webos.service.prs/listRecommendations` gave no answer within 10 s.

### On webOS 4.10.2 (43UM7100PLB, webOS TV Lite)

- `getAllContents` answers in the same shape under both
  `com.webos.service.applicationmanager` and `com.webos.applicationManager`:
  54 cards, from Prime Video and YouTube (16 each), Netflix and Disney+ (11
  each). Pictures are 390 x 219 to 480 x 270, with an `image_4k` of 960 x 540
  except on Netflix. Only Netflix's cards carry `onShow`.
- **LG's Home here is `com.webos.app.fullhome`**, the one running.
  `PreviewInterfaces.qml` reads `getAllContents`, keeps at most 16 cards an app,
  and shows only the apps in `contentPreviewMenu`, which `ShelfList.js` takes
  from the shelf data's `parameter.appId`. `com.webos.app.home` is on the TV too
  and not running; it asks `getContents` per `launchPointId`.
- **Opening a card:** LG's Home uses `onClick.launchParam` if set, otherwise the
  app's `deeplinkingParams` with `$CONTENTID` replaced, and bare `contentTarget`
  for a stub app. No card here set `launchParam`. Netflix, Prime Video and
  YouTube's `deeplinkingParams` are `{"contentTarget":"$CONTENTID"}`; Disney+
  adds `"handledBy":"app"`.
- Launched with only `contentTarget`, as Glasshouse Home does, a Netflix card
  opens that title's page and a YouTube card plays that video, after YouTube's
  account picker where it shows one. The cards are listed with no account signed
  in to YouTube, Prime Video or Disney+.

### On webOS 11.2.0 (OLED65C45LA, firmware 43.21.96)

Verified on 27 December 2026: `com.webos.service.applicationmanager/getAllContents`
works natively (`netflix_default`, `pl.cda_default`, `com.webos.app.browser_default`),
and apps such as `pl.cda_default` include `image_4k: { url, width, height }`
(960×540) alongside `image` (444×250).

## Home's snapshot (webOS 5.6.2, CX)

The webOS 9 entries above describe the home app's CRIU checkpoint. On a CX:

- sam restores only apps listed in `CRIUSupportApps` in
  `/etc/palm/sam-conf-tv.json` (Home and fullhome among them), and only while
  `/tmp/criu_enable` exists. `criu.sh` creates that flag at boot; with it
  moved aside, a killed Home starts fresh. The flag is not per app, so the
  other snapshot apps (the inputs and Live TV) are not restored either until
  it is back.
- Deleting `/tmp/checkpoint/com.webos.app.home` is not enough: the next
  restore copies it again from `/mnt/lg/cmn_data/checkpoint`. An `invalid_img`
  marker in the tmpfs copy means "refresh from flash", not "skip".
- Setting Home's `preloadMode` to `full` in configd's preload list made no
  difference: Home was still restored (`parameters.snapshot: true`).
- With no image in either place, sam logs `criu dump image is not exist`,
  starts the app normally and dumps it about 0.25 s later. The dump comes
  after QML loads and before `appLaunched`, so a luna connection made at load
  time is dead after a restore (`Denied method call`).
- A restore whose saved pid is taken still worked: libcriu restored with a
  new pid (`enable_zygote:1`).
- `/etc` is a read-only overlay on a full squashfs, sam reads
  `sam-conf-tv.json` once about 5 s into boot, and `sam.service`'s
  `ExecStartPre` script kills every native app when sam is respawned, so the
  list cannot be changed without a mount and a sam restart at every boot.

## Which app the Home key opens (webOS 5.6.2, CX)

- `general.defaultApps.home` is `com.webos.app.fullhome`, LG's full-screen
  Home, a separate native app (`appCategory: ["home"]`, window type `home`)
  from `com.webos.app.home`. surfacemanager launches it for a Home press
  (`NL_APP_LAUNCH_BEGIN`, caller `com.webos.surfacemanager`, then `NL_VSC` with
  `_WEBOS_WINDOW_TYPE_HOME`). With Glasshouse Home in `com.webos.app.home`'s
  place, the first press showed LG's Home and only the second the view.
- Releasing the overlay to open `com.webos.app.home` again restarts sam, and
  about 1 s after the launch `last_input_handler` (mode `last_input`)
  launched the input, then eim again at 4.8 s; LG's Home was hidden under it
  (the LG Home tile, 01:33 UTC), and the same when Home was held. Launching
  `com.webos.app.fullhome` needs no release.
- Home was the same web process (pid unchanged) across both presses and
  `getForegroundAppInfo` kept naming the input, so a Home window is not
  visible in the foreground app; `/var/log/messages` shows which one is.
- Woken from Active Standby by the remote key, with Home opened 1.4 s in
  (`com.webos.app.home`, caller `lunasend`), Home showed for about 2 s: eim
  launched the input (`com.webos.app.hdmi2`) again 2.9 s after the wake, twice,
  and it came back in front.
- `homeAutoLaunch` and `checkHomeAutoLaunchValue` are in category `general`;
  asked for under `option` they come back as `errorKey`.

## Home's launch events (webOS 5.6.2, CX)

- At power-on, `com.webos.app.inputcommon` launches the default home app with
  `activateType: powerOn` when the TV was switched on by a key and
  `general.homeAutoLaunch` is on (it is the Home Auto Launch switch in LG's
  settings). LG's home app closes itself about 9 s later on its own timer;
  nothing in the system does it.
- Home gets `relaunch` with `launchType: homeKey` for a Home press and
  `activateType: recent` for a long press. The My Apps key sends the same
  launch as Home. Launching another app sends Home `pause` with reason
  `keepAlive`; it never gets `close`.
- Home is an overlay window (`_WEBOS_WINDOW_TYPE_HOME`), so the app beneath
  stays the foreground app and keeps playing. A Home window that sets
  `_WEBOS_WINDOW_TYPE_CARD` before it shows becomes the foreground app, and
  the app beneath gets `background` and gives up its media pipelines.

## The default home app (webOS 10.3.1, C5)

- Which app the Home key opens is settings `general.defaultApps` (`home`), set
  with `applicationManager/setDefaultApp { category: "home", appId }`. The
  surface manager calls `launchDefaultApp` with
  `{ activateType: "home"|"myapps", launchType: "homeKey" }`.
- If that app is gone, the Home key does nothing ("no default app is set for
  the category"), while power-on still opens LG's home.
- A developer-mode QML app runs under `qml-runner` with only `public`
  permissions, and its luna calls never reach the bus, so a separate app
  cannot stand in for Home.

## Glasshouse Home on webOS 10 (G5, webOS 10.3.1)

- LG's Home's `appinfo.json` declares `"appCategory": ["home"]`. sam answers
  `launchDefaultApp { category: "home" }` with the app that declares it, with
  `defaultApps.home` unset too. A web app mounted under the same id without
  it gets "no default app is set for the category", whatever
  `defaultApps.home` names, and the Home button does nothing: surface-manager
  logs the press (`NL_RCU_CONTROL_USE`, key 773) and launches nothing. With
  the field, Home from live TV had the app on screen 0.09 s after the press.
- `systemUi.js`'s `handleHomeKeys` keeps the press, sets a 2.5 s long-press
  timer, and on a release before it sends Home to the focused window again
  and launches the default home app on that pass. Held for the 2.5 s, it opens
  the screen magnifier (`KEY_SCREEN_MAGNIFICATION`, zoom 150) instead.
- sam took the changed manifest on a block and release of
  `com.webos.app.home` within the second; the blocked-app list nudge never
  took ("sam had not caught up").
- The TV has no `/etc/issue`. `/etc/starfish-release` has
  `Rockhopper release 10.3.1-3006`, and `/etc/os-release` `VERSION_ID=10.3.1`.

## The first Home press after a reboot (CX, webOS 5.6.2)

Reported on 26 October 2026 from an OLED55CXPUA (firmware 4.64.00), with
Glasshouse Home on behind `allowExperimentalHome`.

- **The view took up to 13 s to answer** the first Home press after a reboot,
  with WebAppMgr running: its page was loading from cold. A 5 s wait for its
  first heartbeat gave LG's Home the place every time, so Glasshouse Home
  never opened. With the wait at 20 s it opened.

## Glasshouse Home without the remote after a wake (C5, webOS 11.2.0)

On an OLED65C5PSA (firmware 43.21.77) with an MR25GA, after every wake from
standby Glasshouse Home was drawn and kept beating, but arrows, OK and the
pointer did nothing, while `lginput2` logged each press as `NL_BUTTON_CLICK`
(#1122). It happened after a full restart too. Stuck, surface-manager's
`getFocusedWindowInfo` named `com.webos.app.home` (`fullscreen`) and
`getForegroundWindowInfo` it alone as the card; LG's Flutter Home was not
running, WebAppMgr was, and `com.webos.app.starfish_flutter_systemui` was. So
the compositor gave the view the keys and they were lost in the web engine.
`closeByAppId` on `com.webos.app.home`, 2 s, then `launch` brought them back
every time. On that TV `preloadmanager/setPreloadPolicy` failed each time it
was asked.

The same wake on an OLED48C31LA (C3, webOS 11.2.0, firmware 44.00.92) kept the
remote working with Glasshouse Home left as it was, so the close and open
shown as Home going and coming back after each wake was only a cost there.
LG numbers firmware per model year, so no number tells which TVs need it.
The Home tab's Unresponsive remote control after a wake choice picks Refocus
Home, Reopen Home or Off.

On the C5, stuck that way, the Home Assistant bar (`com.tvweb.habar`),
launched and closed with `closeByAppId` about 2 s later, brought the keys
back without closing Home; `getFocusedWindowInfo` named it
(`overlaySurface`) while it was open. There a web app's first launch gave
sam's `NL_APP_LAUNCH_BEGIN` and no window, and a second launch while it ran
gave surface-manager's `NL_VSC` (`visible: true`,
`_WEBOS_WINDOW_TYPE_OVERLAY`). The bar is kept loaded with `preload: 'full'`,
so each launch of it is a second one. A blank overlay loaded the same way as
the TV goes to standby, launched 0.25 s after the wake and closed 0.25 s
later, brought the keys back too; its window showed 46 to 115 ms after the
launch.

## WebAppMgr stopped (G4, webOS 11.2.0)

Seen on 23 October 2026 on an OLED65G4KNA with Glasshouse Home switched on.

- **WebAppMgr can stop for good.** `webapp-mgr.service` (in
  `/etc/systemd/system`, `Type=simple`, `Restart=on-failure`,
  `OOMScoreAdjust=-1000`, `PartOf=surface-manager.service`) ended with
  `code=killed, signal=TERM`, `Result=success`, `NRestarts=0`, and stayed
  inactive. What sent the signal was not found: nothing in
  `/var/log/messages` at that second, no crash report, and the TV has no
  systemd journal.
- **Every web app then opens nothing.** Each Home press logged
  `NL_BUTTON_CLICK` `KEY_HOME` (`lginput2`, remote `LGE MR24N`) and sam's
  `NL_APP_LAUNCH_BEGIN` for `com.webos.app.home` (caller
  `com.webos.starfish.keyfilters`), with no `NL_VSC` window after it, for
  40 minutes. LG's own Flutter Home, put back in its place, did not show
  either: launched by the server and then by a Home press 21 s later, it got
  no window.
- **sam goes on naming the dead view in front.** With WebAppMgr stopped while
  the view was in front (under the screen saver), Glasshouse's foreground
  stayed `com.webos.app.home` through later presses, so only the view's
  heartbeat tells whether a press opened it.
- **`systemctl start webapp-mgr.service` brings it back** without a restart.
- **The remote's Home reaches `/dev/input` on this TV.** Unlike the C5's
  MR25GA (above), Glasshouse's reader saw Home go down on the MR24N and
  held it past its 1.2 s; LG's filter opened the screen magnifier at 2.5 s,
  as on webOS 10.

## Home's button does not change the foreground app (webOS 4.10.2, 55UM7100PLB)

`supported()` already refuses Glasshouse Home on webOS 4 and nothing here
changes that; this is what was found trying anyway, for whoever looks at
webOS 4 next.

- `com.webos.app.home`'s `appinfo.json` is laid out the same as on webOS 9:
  `"type": "native"`, `"main": "file:///usr/bin/com.webos.app.home"`,
  `"visible": false`, `"defaultWindowType": "home"`.
- Neither of `lib/samrescan.js`'s two rescan mechanisms exists here. configd
  has no `profile.blockedAppList` (`"no profile.blockedAppList on this TV, so
  sam cannot be nudged"`, matching the B8 the file's header already names),
  and `blockSystemApp`/`releaseBlockSystemApp` are not registered methods at
  all: `blockSystemApp for com.webos.app.home refused: Unknown method
  "blockSystemApp" for category "/" (-1)"`. `home-takeover.js`'s `reread()`
  has no third path for this - the project-wide retreat from restarting sam
  for a rescan (`#366`) was not re-added for Home specifically, so `take()`
  fails clean through `giveBack()`/`release()` rather than leaving anything
  mounted.
- **The Home button does not make `com.webos.app.home` (or anything else)
  foreground.** A real press, and a direct
  `applicationManager/launch {"id":"com.webos.app.home"}` (`returnValue:
  true`), both left `getForegroundAppInfo` answering whatever was in front
  before the press, unchanged, while the TV visibly showed a translucent
  overlay bar over the running app. Whatever draws that bar is not tracked as
  a foreground app on this firmware, so neither sam-level app-identity
  swapping nor foreground polling can detect it; any Home-button interception
  here has to watch the physical key itself (`remotebuttons.js`'s evdev
  `HOME_CODE` 773 route already does, for the hold-Home gesture) rather than
  app state.
- **`getForegroundAppInfo`'s `subscribe: true` only ever answers once here.**
  It returns its first reply and then never pushes a second one - the pipe
  does not close either, so a caller waiting on it (rather than on a
  timeout) blocks indefinitely. Confirmed over several minutes and across
  both a real press and a synthetic `launch`.
- **A second, heavier Home app exists:** `com.webos.app.fullhome`, already
  named `"Home"` at 40 MB in `lib/preload.js`'s own catalog, distinct from
  `com.webos.app.home` (the overlay). Not tried as a takeover target - it may
  be the more promising one for a pre-webOS-9 Home replacement, since it is
  apparently a real, substantial, separately-preloaded app rather than an
  overlay LG keeps out of the foreground-app API.
- Device: 55UM7100PLB (2019 LCD), webOS 4.10.2, firmware 05.40.97,
  `core_os_kernel_version` `4.4.84-p.649.grampians.k5lp.1`, `core_os_name`
  `Rockhopper`, `webos_imagename` `starfish-dvb-secured`.

## Glasshouse Home on webOS 4 (webOS 4.4.3, B8)

Tested on an OLED65B8SLC (webOS 4.4.3, firmware 05.50.70) in October 2026.

- **Standalone app rather than takeover:** On webOS 4 LG's launcher is an in-compositor ribbon rendered directly by LSM, triggered by Linux evdev 125 (`Qt.Key_Super_L`). Rather than mounting over an app, Glasshouse Home runs as a standalone web app `com.tvweb.home`.
- **Compositor key filter:** Directing the remote's Home button to Glasshouse Home sets `glasshouse.remoteKeys.home` in configd. LSM's key filter (`remotekeys-filter.js`) intercepts `Qt.Key_Super_L` and launches `com.tvweb.home`.
- **Escaping to LG ribbon:** Escaping to LG's native launcher (via the "LG Home" tile or holding Home) clears `glasshouse.remoteKeys.home` in configd and injects evdev key 125 after a 300 ms delay, and the ribbon opens over `com.tvweb.home`. If key 125 is injected while the filter is active, LSM catches it and relaunches `com.tvweb.home`. The app is not closed from outside: on 22 September 2026, closing the app in front from outside made this B8 relaunch the last input mid-teardown, after which HDMI opened no more until a reboot.
- **Rearming:** the ribbon opens over the view, so sam's foreground stays `com.tvweb.home` while it is open, and whatever is picked from it, an input included, comes to the front after it. That change rearms the key filter, so the next Home press opens Glasshouse Home.
- **Switching off:** the view closes itself with `window.close()` when its heartbeat answers `enabled: false`, as Back closes it.
- **Under the screen saver:** it opens over the standalone view without hiding it, so the page went on drawing its drifting wallpaper: the web app manager at 22% and the page at 12%, the screen saver's `qml-runner` at 2% and stuttering. With the page resting while covered (wallpaper hidden and paused), they read 0.7%, 0.3% and 9.2%. With the view in front and idle, the two took about 40% between them.
- **After a boot:** the remote key filter holds the Home key for 90 s while its `starting` notice is set, until `com.webos.app.home` is Glasshouse Home's web app, which on webOS 4 it never is; Home only showed the notice. The server then took the unanswered press for a stopped WebAppMgr, found no `systemctl` to start it with (webOS 4 runs upstart), and gave LG's ribbon the Home key. The notice is not set on webOS 4, and a press the view does not answer opens it once more before LG's ribbon is used. The boot hook opens the page before the server, which takes about a minute to answer on a B8 (4.4.3): the page's first load failed, it showed "not answering" and asked for LG's ribbon, which came up over it once the server did. On webOS 4 that request is ignored, and the page shows the fault only after a minute without the server.
- **Which ports are plugged in:** `eim/getAllInputStatus` gives each HDMI port `activate`, `chosen`, `subCount` and `lastUniqueId`, but neither `hdmiPlugIn` nor `connected`, so Glasshouse Home showed all four as Connected with only HDMI 2 in use. The Metrics tab's reading, a CEC device behind the port (`lastUniqueId` other than 255, or `subCount`) or a link on its receiver, is used instead.
- **Dismissal on Back:** `window.PalmSystem.platformBack()` is a no-op on standalone web apps on webOS 4; `window.close()` cleanly dismisses the app.
- **Chromium 53 ICU locale:** `Date#toLocaleDateString(undefined, ...)` defaults to Korean (`ko`) in Chromium 53 on webOS 4; passing `'en-US'` explicitly produces English date strings.

## Overlay web apps and the input bar (webOS 6.5.3, C1)

Measured on an OLED77C1PUB with webOS 6.5.3, building the input bar, with
HDMI 3 in front.

- A developer web app with `"defaultWindowType": "overlay"` and
  `"transparent": true` in its `appinfo.json` opens as
  `_WEBOS_WINDOW_TYPE_OVERLAY` over the input: the picture shows through
  where the page draws nothing, `getForegroundAppInfo` goes on naming
  `com.webos.app.hdmi3`, and the remote's keys reach the page
  (`WaylandKeyboard::OnKeyNotify` in WebAppMgr). LG's own overlays, Settings
  and `com.webos.app.adhdmi1` to `4` among them, declare the same.
- Without `"noSplashOnLaunch": true` and `"spinnerOnLaunch": false`, sam shows
  its grey splash with a spinner over the picture until the page draws.
- A page that goes on to another with `location.replace` (the
  `http://localhost` page Glasshouse serves, as Glasshouse Home's app does)
  was suspended after that load (`handleLoadFinished; m_suspendAtLoad : true`),
  and its window was mapped 4.1 s later. The app's own page was mapped 0.3 to
  0.4 s after it loaded, with its first frame: one that drew nothing until its
  data came waited 1.4 s, one drawing what it had kept from before none.
- `"keepAlive": true` in `appinfo.json`, and `PalmSystem.keepAlive = true`,
  did not keep it: `window.close()` still ended it (`WEBAPP_CLOSED`).
  WebAppMgr has `setKeepAlive`, apparently for LG's own apps only.
- `PalmSystem.hide()` left the overlay on screen and holding the remote's
  focus: no `NL_VSC` with `visible:false`, and focus stayed with
  `overlaySurface`.
- `applicationManager/launch` with `"preload": "full"` starts the app with no
  window: `PalmSystem.launchParams` is `{"preload":"full"}` and
  `document.hidden` true. A later launch reaches it as a relaunch
  (`APP_RELAUNCH`), and the window was shown 0.35 s after it. WebAppMgr waits
  for a new frame first (`Not PageFrameSwapped; Pending Show()`): a page with
  nothing new to draw was shown 2.1 s later. On a B8 (webOS 4.4.3), a normal
  `launch` arriving 50–250 ms into a `"preload": "full"` start—or a preload
  arriving 40–100 ms into a normal cold launch—leaves the app hidden with
  `PalmSystem.launchParams` set to `{"preload":"full"}`; once running in front,
  a `"preload": "full"` launch emits no `webOSRelaunch`. On the same B8, a single
  relaunch with `params` dispatches duplicate `webOSRelaunch` events 1–19 ms
  apart, each carrying `ev.detail` populated from `params`.
- On an OLED65C17LB (webOS 6.5.3), an overlay preloaded that way and then
  launched sometimes got no window: 17 of about 270 openings of the input bar had
  none 1 s later. The page had drawn, `document.hidden` was false, and sam
  listed the app as running. The window came about 0.1 s after the next change on
  the page. With `activate()` and one small change 0.35 s after it was drawn, all
  182 openings got their window, 9 of them only then. A page changing every 50 ms
  as it opened never got one (0 of 40), and its `requestAnimationFrame` ran
  once a second.
- On the same C1, one preloaded for about 2 minutes or more got its window only
  2.06 s after the launch, 6 of 6 times at 150 s and over and none of 42 at 110 s
  and under. The page was visible within 20 ms and its timers ran on time, but
  its first two `requestAnimationFrame` calls came 1 and 2 s after the launch,
  and the window with the second. Calling `activate()` and drawing again in
  between brought it up no sooner.
- On an OLED65CX9LA (webOS 5.6.2), the Home Assistant bar opened by LG's Quick
  Access was often on screen with nothing drawn: `PalmSystem.launchParams`
  empty, `document.hidden` false and the page focused, but still waiting for a
  `webOSRelaunch`. So `habar.html` also opens when it is shown. Whether the app
  had been preloaded each time was not recorded.
- Launching a card window already on screen, as Glasshouse Home is, redraws
  it, which shows as a flash on each press.
- In the compositor's key filters, `global.isForegroundApp(id)` is true for
  the overlay while it is up, and `global.sendKeyToFocusWindow(Qt.Key_Right,
  pressed, 106)` reaches its page as `keyCode` 39. LG's `appLaunch.js` names
  the Input key `WebOS.Key_webOS_InputSource` and opens
  `com.webos.app.quickinputpicker` through `systemUIManager/launch`; the IR
  remote (`LGE RCU`) sends it as key code 241.
- From the app's `file://` page, a GET to `http://localhost:8080` reads its
  answer; Glasshouse's POSTs refuse it on its `Origin` (`null`).
  `PalmServiceBridge` calls `applicationManager/launch` for
  `com.webos.app.hdmiN` with the app's default trust level.
- `applicationManager/running` with `"subscribe": true` answers at once and
  on every change to the running apps.

## An overlay window that takes no keys (webOS 11.2.0, C3)

Measured on an OLED42C34LA with the input bar's app over Glasshouse Home.

- `webOSSystem.setWindowProperty('needFocus', 'false')`, called by the page
  while it is still preloaded or once its window is up, leaves the remote's
  keys and `getFocusedWindowInfo` with the app under it; `'true'` takes them
  again. A later launch of the app does not change it.
- A preloaded page cannot show its own window: `webOSSystem.activate()` left
  `document.hidden` true. `webOSSystem.deactivate()` ended the page.
- `applicationManager/launch` through luna-send reached a page already up after
  about 40 ms, and one still hidden after 40 to 63 ms, drawn 13 to 90 ms later;
  one launch of 15 took 360 ms. The same level over an `EventSource` from the
  TV itself was drawn after 4 to 27 ms.
- Another app or Glasshouse Home coming to the front hides an overlay window
  already up (`NL_VSC` with `visible:false`), one that takes no keys too. So do
  the screen saver starting and the compositor's 120 s timer after the last key
  (`userActivityTimeout`), which ends the page with no event in it. Opened
  again after that timer, the window stays.
- A window the page has made `_WEBOS_WINDOW_TYPE_FLOATING` (`setWindowProperty`,
  as [Webos-EARC-Volume-Overlay](https://github.com/Nikolay1243/Webos-EARC-Volume-Overlay)
  does) is not closed by any of the three. It shows over Home and YouTube, and
  is still up after a screen saver, which showed nothing of it while it drew
  nothing. With `needFocus` set back to `'true'` it takes the keys, still
  floating. Made `_WEBOS_WINDOW_TYPE_OVERLAY` again and then closed, it crashed
  surface-manager in `starfish_services.so` both times, and every app with it.
- A page newly loaded that draws nothing has its window shown 8 s after the
  launch, and one with a coloured dot as well. With a character of text, at 1 %
  opacity, it is shown after 0.2 to 0.45 s.
- The window up with nothing drawn took about 15 MB, and no more processor time
  in surface-manager or WebAppMgr than none.

## AirPlay's app without a tile (C2, webOS 9.2.2)

LG's AirPlay app, `airplay`, has `"visible": false` in its appinfo, and on the C2
no launch point at all, as on a B4 with webOS 10.3.2 (#1435); on a B8 with
webOS 4.4.3 its tile is a bookmark that `airplay-adaptor` adds, and its
`AirPlay_Icon-115x115.png` (8-bit gray+alpha) draws pure black (`0`) on a
transparent background with `iconColor` and `bgColor` empty on its launch
point. Home Hub opens
it with `airplay.service/showAirplayPage`, which is in the public group. On the
C2 that call and a plain `applicationManager/launch` of `airplay` open the same
page: the Wi-Fi network, the TV's AirPlay name, How to Use AirPlay, and AirPlay
and Apple Home, which holds its settings.

## Screen Share without a phone (C2, webOS 9.2.2)

`com.webos.app.miracast` ("Screen Share", a web app, `visible: false`) is
LG's Miracast receiver. Launched on its own it came to the front and closed
itself within 3 s, as owners saw from Glasshouse's tiles on a CX (webOS 5.6.2,
#1500) and a C5 (webOS 10.3.1, #1502): its script closes the window when no
connection comes. LG's Home Hub (`com.webos.app.homeconnect`) does not launch
it either; its Screen Share entry is its own mobile guide panel, which a
launch with `{ "actionType": "mobileGuide" }` opens (`onParamsCall` in its
`main.js`, beside `iotConnectionGuide` and `iotPanel`). Launched that way, Home
Hub stayed in front.

## AV and Component inputs (32LM637B, webOS 4.5)

eim's `getAllInputStatus` lists them beside HDMI as `AV_1` and `COMP_1`, each
with `port: 1`, `connected` saying whether anything is plugged in, the label
the owner gave it, and an app of its own: `com.webos.app.externalinput.av1`
and `com.webos.app.externalinput.component`, not `com.webos.app.av1` (#1468).
There is no `hdmiPlugIn` and no `subList` for them.

## Quick Access defaults (C2, webOS 9.2.2)

LG's settings screen offers no way to change Quick Access key 9, which opens
Quick Help: `magicNum9` holds `{ "override": true, "id":
"com.webos.app.self-diagnosis", "params": { "from": "magicNum" } }`. Once
written empty, as Glasshouse's None does, nothing offered puts it back (#1539).
`settingsservice/resetSystemSettings` with `{ "category": "option", "keys":
["magicNum9"] }` does: the key read back as that same value at once.

LG's compositor handler
(`/usr/lib/qt5/qml/WebOSCompositor/controllers/base/StarfishMagicNumber.qml`,
checked on the same C2) resolves Quick Access apps through
`launchPointsModel.appList`, `externalInputAppList`, `livetv`, `self-diagnosis`
and a four-app fallback list (`livetv`, `homeconnect`, `scheduler`, `recordings`).
An installed app with `"visible": false` has no launch point, so setting a key
to it raises no confirmation toast, leaves it greyed out in the `hold 0` Quick
Access list, and does not launch it when held (`#1786`).

## LG Guide covering Glasshouse Home (C3, webOS 10.2.2)

On 16 November 2026, LG's broadcast Guide was visible while
`applicationManager/getForegroundAppInfo` still named `com.webos.app.home`,
with category `home`. `surfacemanager/getForegroundWindowInfo` listed Home as
`_WEBOS_WINDOW_TYPE_CARD`, `com.webos.app.livemenu` as
`_WEBOS_WINDOW_TYPE_OVERLAY`, and the volume window as
`_WEBOS_WINDOW_TYPE_VOLUME`. `getFocusedWindowInfo` named `livemenu`, with
`type: overlaySurface`.

That evening's Glasshouse log recorded three “view not answering” recoveries
which gave LG's Home its place. Checking only for a different foreground card
does not recognise this Guide state. Recovery checks match a focused overlay
to the foreground window list and keep checking after it closes; an unfocused
or merely cached overlay does not exempt a stopped Home view.

With the correction installed, navigating Guide for at least 30 s kept it
open. Successive watchdog checks logged that the view was behind
`com.webos.app.livemenu`, rather than restoring LG's Home.

## An HDMI input across a compositor restart (G3, webOS 11.2.0)

Seen on 25 and 26 December 2026 on an OLED65G33LA, firmware 43.21.71, started
on HDMI 3, as `surface-manager-daemon.service` was restarted 45 to 52 s after
the TV came on.

- Four starts left the screen black, with sam naming the input. In the three
  where it was read, `com.webos.service.videooutput/getStatus` gave the `MAIN`
  sink `connected: false`, and `true` once the input had been opened again.
- In one start sam named nothing 8 s after the restart. LG's Home, opened
  then, took the screen and played the input behind it.

## Launching an app while it updates (B4, webOS 10.3.2)

Observed on an OLED65B4AUA (webOS 10.3.2) while the Chromium port updated from
1.1.25 to 1.1.26: the install closed the running app, and
`com.webos.applicationManager/launch` for it answered `returnValue: false`,
`errorCode: -102`, `errorText: "app is locked"`, still so 10 seconds later.
Three minutes later, with the install done, the same launch opened it. An app
that is not installed answers -101 "not exist", so -102 says the app is still
there.

## A launch that answers late (B4, webOS 10.3.2)

`com.webos.applicationManager/launch` does not always answer within the 2 s
Glasshouse waits, though the app is starting. On an OLED65B4AUA (webOS 10.3.2)
with the Chromium port, 8 of 21 launches over nine days gave no answer in time.
In the TV's log (`/var/log/messages`), sam had begun all four of those it still
held (`NL_APP_LAUNCH_BEGIN`) before the wait ran out. In two, Chromium's window
came up 16 and 18 s later (`NL_VSC`), though LG's browser had been launched 2 s
after it; in the others LG's browser kept the screen. A second launch while the
first is under way answers `returnValue: false`, `errorCode: -203`,
`errorText: "<id> is already launching"`. So neither silence nor -203 says the
app won't open.

## Hiding apps (49UF850V, webOS 2.2.3)

LG's Home lists sam's launch points, not `listApps`. sam ignores
`"visible": false` in a bind-mounted `appinfo.json`, whether mounted before or
after an `initctl restart sam`, and has no `blockSystemApp` (its schemas in
`/etc/palm/schemas/sam/` have `removeLaunchPoint` and `deletedSystemAppList`).
`applicationManager/removeLaunchPoint` with `<id>_default` removes a removable
preinstalled app's tile (Netflix, Amazon, BBC iPlayer, Wuaki.tv from the
read-only `/mnt/otncabi`) and adds the id to
`/var/preferences/com.webos.applicationManager/deletedSystemAppList.json`
(`{"deletedList": [...]}`), which holds across reboots. Taking the id out of
that file and restarting sam brings the tile back. LG's built-in apps answer
"It's not removable"; an id already deleted answers "cannot find launch point
info". `appInstallService/remove` on those preinstalled apps is accepted and
does nothing.

Those schemas do not mean webOS 2: an OLED65B8SLC (webOS 4.4.3) has both and no
`blockSystemApp` schema either, and so does a 55NANO756PR (webOS 6.5.3, #2434),
where all six built-in apps offered were marked not removable. An OLED42C24LA
(webOS 9.2.2) has them beside `blockSystemApp`.

## An app as one of the TV's inputs (B8, webOS 4.4.3; C2, webOS 9.2.2)

Measured on 18 December 2026 on an OLED65B8SLC and an OLED42C24LA, for
Start on Glasshouse Home (`lib/homeinput.js`, discussion #2255).

- `com.webos.service.eim/addDevice` with `appId`, `pigImage: ""`,
  `mvpdIcon: ""`, `type: "MVPD_IP"`, `showPopup: false`, `label` and
  `description` adds the app as input `MVPD_IP-<app id>`, listed by
  `getAllInputStatus` and `getTotalDeviceList`. It answers
  `{"returnValue":true}` either way, and adds nothing until the app manager
  has read `"supportGIP": true` in the app's manifest (on the B8 only after
  sam restarted; on the C2 the developer install reads it).
- `deleteDevice` with `appId` takes it away. The C2 keeps the inputs in
  `/var/lib/eim/eim_mvpd_db.json` across restarts. An app removed takes its
  input with it at the next start, and the last input falls back to the last
  physical one: `com.tvweb.home` cannot be the input's app on webOS 7 and
  later, as Glasshouse removes it at each start as left over from older
  releases.
- Launching the input's app makes it the last input (`getLastInput`:
  `lastSourceId` `MVPD_IP`, `lastSourceAppId` the app), with
  `physicalLastSourceId` and `physicalLastSourceAppId` still the last HDMI
  input. `setLastInput` with `type` (stored as `lastSourceId`) and `appId`
  sets it without switching to it; without `type` it answers
  `EIM.101 No match field : [type]`.
- Cold start with the input as the last input: on the C2, LG's boot cover
  (`com.webos.app.cpcover`) launched the app at 18.6 s, its window was visible
  at 20.8 s, and LG's Home was never visible (it ran from 5 s, out of sight).
  On the B8, sam's `last_input_handler` launched it (`mode: last_input`), in
  front by 32 s. A restart from Active Standby came back in Active Standby,
  and a wake from there opened the input.
- An input whose app closes itself is opened again by `last_input_handler`
  about 2.5 s later, over and over: the B8's view closed itself while
  Glasshouse Home was switched off.
- An OLED65C17LB (webOS 6.5.3) opens the input too: 27 s into a cold start,
  with the server answering at 51 s, and at each wake from Quick Start+. A
  launch of Live TV over `PalmServiceBridge` from the input's page works there.
- On the same C1, eim listed an input whose app had just been
  installed and dropped it about 1 s later, in 1 of 3 tries. Added again, it
  stayed. `setDeviceInfo` answered `EIM.102` at first and was taken a few
  seconds later.
- On the same C1, removing the input's app (`appInstallService/dev/remove`)
  emptied the `localStorage` of `http://localhost:8080`, which Glasshouse's
  other apps' pages use. Taking away only the input left it.
- On the same C1, a launch from the input's page can be answered before the TV
  has brought that page to the front, and the page coming to the front makes it
  the last input. `setLastInput` sent as the launch was answered did not last in
  at least 4 of 9 wakes; the new app coming to the front is the time to send it.
- eim lists the input under the app's title, whatever `label` `addDevice`
  is given (it keeps the `description`). `setDeviceInfo` with `id` and
  `label` names it, as LG's own Edit inputs does, and leaves `modified`
  false; the B8's eim has it too. LG's Home Hub
  (`com.webos.app.homeconnect`, the C2's input list) shows the input as a
  tile with the app's icon and that name, ticked while it is the current
  input.

## What sam opens after an app closes (C2, webOS 9.2.2)

`general.lastAppHandlerPolicy` decides what sam's `last_input_handler` opens
once the app in front closes. `/etc/palm/description.json` lists two values:
`idleApp`, LG's Home and the default in `defaultSettings.json`, and
`lastInputApp`. sam subscribes to it, so a write took effect with no restart.

- On `idleApp`, Back out of AirPlay over HDMI 2 launched
  `com.webos.app.home` 24 ms after the press, with `lastInputApp` at
  `com.webos.app.hdmi2`. There is no 1 s wait as on webOS 6.5.3.
- On `lastInputApp`, the same launched `com.webos.app.hdmi2` 25 ms after the
  press, with HDMI 2 on screen 47 ms after that. LG's Home was not launched.
  In another try, with Back pressed 0.8 s after AirPlay appeared, it took
  1.4 s.
- LG's first-use setup app (`com.webos.app.installation`) also writes the key,
  choosing between the two.
- On an OLED65C17LB (webOS 6.5.3), after a cold start a closed app led to LG's
  Home, 6 of 6 times over two starts, with the key still at `lastInputApp`.
  Writing the same value again had sam follow it, through standby too, until the
  next cold start. The TV starts from a snapshot (`resume=` on the kernel's
  command line, `Snapshot=YES` in `bootd.log`) with sam already running in it:
  its first log lines carry the same time at each start. It may have read the
  key before the snapshot was made.
- On the same TV, a write 0.7 s after the server came up on a cold start got no
  answer, and sam still opened LG's Home, 3 of 3 times. Written again a minute
  later, it was followed at once.
- A CX (OLED65CX9LA, webOS 5.6.2) has no such key: `getSystemSettings` answers
  `There is no matched result from DB`, and a closed app goes back to the last
  input. Netflix and YouTube open the input themselves as they close: sam's
  `NL_APP_LAUNCH_BEGIN` line has the app's own id as `caller_id`, and
  `com.webos.service.eim` then launches it once more.

## The device type of an HDMI input (C2, webOS 9.2.2; B8, webOS 4.4.3)

Tried on HDMI 3 of both TVs with nothing plugged in, 24 December 2026:

- `com.webos.service.eim/setDeviceInfo` with `id`, `icon` and `label` sets the
  type. With `pc.png`, `other.hdmiPcMode` turned true for that port alone within
  1.5 s; with `gameconsole.png`, `settopbox.png`, `bluray.png` or the plain
  `HDMI_3.png` it turned false. Sending the label it had left the name and
  `modified` as they were.
- The C2 hands `hdmiPcMode` over as text holding JSON and `gameMode` as an
  object; the B8 has `hdmiPcMode` as an object and no `gameMode` or
  `444BypassHDMI1` to `4`. The C2 describes `444BypassHDMI1` as not visible.
- On the C2 neither `gameMode` nor `444BypassHDMI1` to `4` changed. On an OLED
  C4 (webOS 10) they go back to the icon's defaults (#904).
- `getAllInputStatus` with `subscribe` reports each change, though it answers
  without `subscribed`.
- The icons are in `/usr/palm/plugins/inputapps/assets/small/`.

## Fullscreen focus on the LG CX (OLED55CX6LA, webOS 5.6.2)

On firmware 04.64.00, shortening the fullscreen transition from 500 ms to
25 ms reduced the median wait for Home to receive system focus from 569 ms
to 109 ms. Browser focus alone was a poor predictor of when a remote key
would reach Home.

On this build the surface manager reads `fullscreen.wiperTime` under
`com.webos.surfacemanager` from WebOSCompositor's `settings.json`. The test
overlaid a temporary file in RAM and triggered a settings reload with
SIGHUP. The running compositor kept the same process ID. Restoring the
original file and reloading returned Home focus to 565 and 566 ms in two
checks.

Each row shows median times in milliseconds from an injected Home press
or an app launch request to the surface manager's focus notification.
Each setting had six warm returns to fullscreen Glasshouse Home and three
warm launches each of Dashboard and LG User Guide. The last column uses
the browser's focus event on those same Home returns.

| Transition (ms) | Home | Dashboard | LG User Guide | Home browser focus |
| ---: | ---: | ---: | ---: | ---: |
| 500 | 569 | 601 | 587 | 159 |
| 150 | 221 | 233 | 261 | 148 |
| 100 | 173.5 | 202 | 219 | 163.5 |
| 25 | 109 | 156 | 187 | 166.5 |

Direct switches between Dashboard and User Guide also changed, from
560–615 ms at the default to 174–184 ms at 100 ms, four switches each.
These switches bypassed Home entirely.

With the default transition, none of four Right presses injected at 300
and 450 ms moved the selected tile. At 25 ms all four did. Both settings
accepted both presses at 700 ms. These small samples measure input routing
on one TV. Physical handset latency, panel timing and other firmware
versions remain unmeasured.

## A Home press sent over the network (OLED55C24LA, webOS 10.3.1, firmware 33.31.68)

Reported in #2713, logged from a copy of Glasshouse's key filter:

- Home Assistant's `webostv.button` with `HOME`, and key code 125 through
  `com.webos.service.networkinput/test/sendKeyCode`, reach the filters as
  `Qt.Key_Meta` (16777250). The remote's Home is `Qt.Key_Super_L` (16777299).
- LG's filters open Home for either. A filter that keeps the Home key has to
  name both.

## When LG shows a new app's window (OLED42C24LA, webOS 9.2.2, and OLED65B8SLC, webOS 4.4.3, 1 January 2027)

Measured with TV & Radio opened from nothing: the page's own events beside screen
captures about 35 ms apart (C2) or 260 ms apart (B8).

- **webOS 9.2.2 waits for something painted that can be seen.** With everything at
  `opacity: 0` the window came up only 8.1 s after the launch (`NL_APP_LAUNCH_BEGIN` to
  `NL_VSC` with `visible: true`), though the page had loaded by 1.5 s and had then
  faded itself in. At `opacity: .0015`, which is still black on screen, it came up
  after 1.1 to 1.2 s. Usual for the page undimmed: 1.2 to 1.4 s.
- **The page runs well before that.** Its guide was drawn at about 1.0 s. A 0.3 s fade
  started there was over before the window showed, and no capture caught it.
- **The signal for it differs.** On webOS 9 `document.hasFocus()` is false until the
  window shows, and the window's `focus` event comes with it. On webOS 4 it is true
  from the start, and the window shows at about the page's `load` event.
- `document.hidden` is false throughout on both, so it says nothing here.
