# TV research: Screen savers, display and picture settings

Screen saver runners, timing, idle holds and panel care, No Signal screen, LG picture settings, calibration files, HDR/QMS, Hue Sync, light sensor, WebKit/Qt quirks and app draw sizes.

Back to the [TV research index](../TV-RESEARCH.md).

## Homebrew Channel screen saver apps

Read from their sources on 28 October 2026 (#1067). Custom Screensaver
(webosbrew), Aerial Screensaver (aabytt), Aerial webOS screensaver (rchalaaa)
and Idlegif each ship one QML file and bind-mount it over
`/usr/palm/applications/com.webos.app.screensaver/qml/main.qml`, from their
app or an `init.d` hook. On webOS 10.3.2 that file does not exist, as LG's
screen saver is Flutter, so Custom Screensaver's script stops with "Target file
does not exist". Each QML loads everything else by its full path: its app
folder under `/media/developer/apps`, or `/var/lib/webosbrew/idlegif` for
Idlegif's GIFs. Custom Screensaver's DVD logo is inside the QML. They use
QtQuick 2.4, with QtMultimedia, `WebOSServices` and `iLib` for the Aerial
ones. aabytt's also takes over `com.webos.app.videoads` on webOS 11.

On a B4 (webOS 10.3.2) with Aerial Screensaver 3.0.4, its boot hook runs
before Glasshouse's and bind-mounts its whole `assets` folder over
`com.webos.app.screensaver`, in the same shared peer group (`shared:40`) as
the `/media/developer` and `/mnt/lg/appstore` mounts of the developer apps.
A mount made on top of it propagates to that group, so it also lands over
Aerial's own
`/media/developer/apps/usr/palm/applications/org.aabytt.webos.custom-screensaver-aerial/assets`
and hides the QML there (#1378). Taking Aerial's mount off first, and then
mounting, leaves its folder as it was.

On a G5 (OLED65G56LS, webOS 11.2.0) with Aerial Screensaver 3.0.4's
`screensaver-main.qml` as the screen saver, tvpower went from `Screen Saver`
back to `Active` 1.0 to 1.4 s after the screen saver's window showed, as its
first video (3840x2160 HEVC) started. The same QML started with `qml-runner`
by hand, outside tvpower's screen saver state, went on playing. After

    luna-send -n 1 luna://com.webos.service.screenmanager/setScreenSaverMode \
      '{"appId":"com.webos.app.screensaver","mode":"manual"}'

the screen saver stayed up with its video playing, 15 minutes when left.
screenmanager's strings give `mode` as `auto` or `manual`, and have "full
screen playing" and "appId(%s) is manual mode" beside them. Aerial's web page
for these TVs sends `manual` at every start, and its source says why:
screenmanager ends the screen saver when it sees full-screen video, except for
an app in manual mode, and keeps the mode in memory until it restarts. Its QML
does not send it. Whether the mode outlasts a reboot was not seen: Glasshouse
sent it again 43 s after each of two boots, and the screen saver stayed up
after both.

webOS 9.2.2 does the same, with LG's screen saver still QML. A C3 went back to
`Active` 0.5 to 0.9 s after Aerial started (#3068), and an OLED42C24LA 0.3 to
0.4 s after a test screen saver looping a 1080p HEVC clip, twice in two starts.
With `manual` sent at staging both starts on the C2 were still up after 12 s,
and no pipeline of the screen saver's was left once the screen was woken.

## Broadcast HDR and preview metadata (G3, webOS 9.2.2)

Read on 29 October 2026 from the office OLED55G36LA, during an existing
Glasshouse Home preview run. These probes did not open a pipeline or tune.

LG's Live TV badge reads `com.webos.service.utp.broadcast/getVideoInfo`
with the app's `broadcastId`. In inputcommon's
`Interfaces/ChannelBannerInterfaces/`, `responseGetVideoInfo` takes
`response.videoInfo.video`; `ChannelDetailBannerController.qml` reads
`HDRType || hdrType`. It displays `HLG` as HLG HDR, `HDR10` as HDR, `Prime`
as Advanced HDR by Technicolor, and `DOLBY` or `DolbyVision` as Dolby Vision.
`IsBT2020` controls a separate colour-space badge.

The no-ID method also works while the page owns the preview:

```sh
sleep 4 | luna-send -n 1 -f \
  luna://com.webos.service.utp.broadcast/getCurrentVideoInfo '{}'
```

During a BBC ONE Lon HD preview it returned `appId: com.webos.app.home`,
`videoInfo.content: dtv` and `videoInfo.video` with `width: 1920`,
`height: 1080`, `frameRate: 25`, `hdrType: none`, `IsBT2020: false`.
`videoInfo.context` matched videooutput's MAIN sink `context`. Unlike
videooutput's broadcast rate of `2500`, this method reports hertz.
`getCurrentVideoInfo` selects the active broadcast internally, as confirmed
in `utp-dvb`'s `cb_getCurrentVideoInfo`; it does not select by a supplied
app ID. A transition can return `No resource` or zero dimensions. Match
the app and content, and wait for non-zero dimensions before using it.
The observed `getChannelState` replies contained `videoSignalState` and
`channelScreensaverType`, without an HDR field.

The ID from `com.webos.media/getActivePipelines` (`type: tv`) is not a UTP
`broadcastId`: passing it to `getVideoInfo` returned error `-106`.
`ls-monitor -j -f com.webos.service.utp.broadcast` showed the page's
`open` reply returning a UTP UUID, for example
`000008df-9f29-5b3d-97e2-063de2a3770b`. UTP translates it to a different
legacy-broadcast ID, which is also the decoder context. The service's
private introspection lists no broadcast-ID enumeration method. The no-ID
video read avoids needing either ID for the picture format.

Do not repeat `ls-monitor` on this G3. Claude-HDMI-preview reported a
15:02 entry in `/tmp/faultmanager/kernel` on 29 October 2026:
`fd leak is happened on "process = ls-hubd(1750) ... max = 1024"`,
coinciding with these monitor probes. `ps -ef` at 15:11 showed no monitor
remaining. The [C5 monitor fault](privacy-and-services.md#ls-monitor-restarts-the-tv-webos-1031-c5)
was already known; the G3's leak mechanism was not independently measured.

During the same SDR previews, `/proc/lg/pe/hdr_status` contained
`VPQ_PQ_MODE_INFO` with `[0]{hdrStatus:sdr(sdr),colorimetry:bt709,...}`
for HD and `bt601` for SD. The picture settings read still returned
`dimension: {input: default, dynamicRange: sdr}`. The engine status describes
the current display processing; settings with an explicit `dtv` dimension
read a stored picture preset. Neither is a per-channel HDR declaration.
Named `dtv` reads returned `filmMaker` for `sdr`, `hdrStandard` for `hdr`
and `dolbyHdrCinemaBright` for `dolbyHdr`, without an HDR broadcast playing.
Another read on 29 October 2026 returned `technicolorHdrTechnicolor` for
`dynamicRange: technicolorHdr`. A broadcast reporting `Prime` needs that
settings range rather than `sdr`; this is a stored preset read, not a
Technicolor broadcast reception test.

The API adapter's `tv/getChannelList` returned 183 terrestrial services,
including data and radio, with no HDR/UHD field. Their DVB `serviceType`
counts were `1: 96`, `2: 24`, `12: 37`, `22: 13`, `25: 13`. The HD entries
were AVC (`25`, hexadecimal `0x19`); none declared HEVC (`0x1f` or
`0x20`; [DVB service-type definitions](https://www.etsi.org/deliver/etsi_en/300400_300499/300468/01.18.00_20/en_300468v011800a.pdf),
table 89). `iepg/getChannelList` additionally returned 354 IP services, all
type 0, also without an HDR field. No catalogue entry had UHD, HDR or 4K
in its name. A BBC ONE HD current-channel response reported
`isHEVCChannel: false`. These results provide no known HDR broadcast
test source; the IP catalogue does not establish its streams' live formats.

For DVB signalling, VUI `transfer_characteristics: 16` identifies PQ.
HLG10 can instead use VUI value `14` with
`alternative_transfer_characteristics` SEI
`preferred_transfer_characteristics: 18`. See DVB TS 101 154,
[clauses 5.14.4.4.2.1 and 5.14.4.4.3.2](https://dvb.org/wp-content/uploads/2021/02/A001r18_Use-of-Video-and-Audio-Coding-in-Broadcast-and-Broadband-Applications_Draft_TS_101-154-v271_Nov-2021.pdf).
Checking only `videoInfo.vui.transferCharacteristics === 18` would miss
that signalling. Prefer LG's effective `hdrType`; BT.2020 or UHD alone
does not establish HDR. Positive HLG/HDR10 broadcast detection in the page
was not tested because no such source was identified.

## LG's picture settings (G3, webOS 9.2.2)

`getSystemSettings {category: 'picture'}` without a dimension answers the
picture on screen, with `dimension: {pictureMode, dynamicRange, input}`, and
`setSystemSettings` without one writes there; LG's Settings app
(`com.palm.app.settings`, `main.js`) does the same. With Home on screen the
input is `default`. `getSystemSettingDesc` describes a number as
`values.range: {min, max, interval}` (webOS 4's rows used `values.min` and
`max`), a choice as `values.arrayExt`, each value with `visible` and `active`,
and the key itself with `ui.visible` and `ui.active`. A list of keys some of
which have no description answers `returnValue: false` with the others in
`results`.

LG's app hides a setting whose `ui.visible` is false and greys one whose
`ui.active` is false, and the G3's own menu matched the flags: in Cinema and
Filmmaker, with Home on screen, Gamma, Colour Temperature and Colour Gamut
were inactive in both. Dynamic Tone Mapping, Expression Enhancer, Local
Dimming and Precision Detail were not visible.

Each write from LG's app also sets `pictureSettingModified`, a map of picture
mode to true, for the mode on screen when it is not already true; LG's menu
then shows the mode as "Cinema (User Settings)" and offers Reset.

`blackLevel` (Video Range: `low` Limited, `high` Full, `auto`) is a string on
an HDMI input and, for `default`, an object with a value per colour system
(`ntsc`, `pal` and others). A C2 (webOS 9.2.2) and a B8 (4.4.3) keep the
object on HDMI too, `unknown` among its keys. LG's Settings app on both shows
and changes the entry named by `colorSystem` in `getSystemSettings
{category:'dimensionInfo'}`, which was `unknown` on HDMI on both: it copies
the object, sets that entry and writes the whole object back.
`getSystemSettingFactoryValue` answers the default in the same form (all
`auto` on the C2's HDMI 3; `unknown: 'low'` on the B8's HDMI 2, where `auto`
is not visible). `colorTemperature` is -50 (Warm 50) to 50 (Cool
50) and `tint` -50 (R50) to 50 (G50). `skinColor`, `skyColor` and
`grassColor` are stored as text, -5 to 5.

A picture mode never adjusted answers its numbers as text (`contrast: '95'`
in Standard); one adjusted from LG's menu, as numbers. Keys the TV keeps but
does not describe, such as `edgeEnhancer`, `hSharpness` and `xvycc`, are not
in its menu, and a write to `edgeEnhancer` answered `ERROR!! sending a request
to DB`.

On this European G3, setting `energySaving` to any step but `auto`, from
outside LG's menu, put LG's "may increase energy consumption of this TV"
prompt on screen. The new value held while the prompt waited (a minute and
more), OK kept it, and Cancel set `auto`. No other picture setting raised it.

Aspect ratio, Just Scan and TruMotion are kept for each app, an HDMI input
included (`com.webos.app.hdmi4`). LG's app reads them with the foreground app:
`{category: 'aspectRatio', app_id, keys: ['arcPerApp', 'justScan']}` and
`{category: 'picture', app_id, keys: ['truMotionMode']}`, and writes them with
`current_app: true`. Asked without `app_id`, `aspectRatio` answered only
`arcMenuBySystem` and `truMotionMode` was an `errorKey`. On HDMI 4 the TV
offered aspect ratios 16:9, Original, 4:3, Vertical Zoom and 4-Way Zoom, and
TruMotion Off, Cinematic Movement, Natural, Smooth Movement and User
Selection. `picture.aspectRatio` reads `16x9` with Home on screen while LG's
menu shows Original, greyed; it is not what the menu uses.

On a C2 (webOS 9.2.2), `dynamicColor` offers `off`, `low`, `medium`, `high`
and `user`, and LG's menu calls it Colour adjustment, under Fine Tune. The
`colorManagement{Saturation,Hue,Luminance}{Colour}` keys, -30 to 30, are kept
for each input and mode, and LG's menu shows them, for the colour picked in
`colorManagementColorSystem`, only under User Selection. In Game mode the TV
describes them as visible and active and keeps written values, yet green at
+30 on all three changed nothing on screen with User Selection on; in ISF
Expert the same adjustment did. A B8 (webOS 4.4.3) offers `dynamicColor` only
`off` to `high`.

### The two colour temperatures (B8, webOS 4.4.3; C2, webOS 9.2.2; CX, webOS 5)

The `picture` category has `colorTemperature`, the slider (-50 to 50), and
`whiteBalanceColorTemperature`, a list (`cool`, `medium`, `warm1`, `warm2`,
`warm3`). Both TVs here report both keys, described as visible and active in
every mode, so the flags do not say which one LG's menu shows.

- **B8:** LG's Settings app hides the slider by picture mode, from a list in
  its own code: `expert1`, `expert2`, `cinema`, `photo`, `hdrExternal`,
  `hdrCinema`, `dolbyHdrCinema`, `dolbyHdrDarkAmazon`, `dolbyHdrCinemaBright`,
  `technicolorHdrCinema`, `technicolor`, `hdrTechnicolor` and
  `technicolorHdrTechnicolor`. The list is under White Balance in Expert
  Controls, which these modes have instead of Advanced Controls. In Expert
  (Dark Room) the slider read 0 while the list read `warm2`.
- **C2:** its Settings app draws only the slider; nothing in it draws the list.
- **CX:** LG's menu has the list in Game too (issue #3133, and a published CX
  settings guide for SDR and HDR Game). Its other modes, Filmmaker included,
  have not been checked, and neither has webOS 6 to 8.

### Picture mode Reset and LG's defaults (C2, webOS 9.2.2; B8, webOS 4.4.3)

LG's Settings app (`com.palm.app.settings/main.js`, read on an OLED42C24LA
and an OLED65B8SLC) resets a picture mode the same way on both:

1. `com.webos.settingsservice/resetSystemSettings` with `{ "category":
   "picture", "dimension": { "input", "_3dStatus", "pictureMode" } }` and no
   `keys`, the dimension taken from its own `getSystemSettings` read. The C2
   reports no `_3dStatus` (asked for it as a key, it lands in `errorKey`); the
   B8 reports `"2d"`.
2. `setSystemSettings` with `pictureSettingModified` for that mode set to
   false, and, where the mode has an ISF calibration (`isfMode` for it not
   `none`), `isfMode` for it set to `none`. On the C2 the Reset item is
   disabled for an ISF mode until the calibrator's PIN has been given.

The White Balance and Colour Management Resets call the same method with
`keys` (`keyListForCopyWb`, `keyListForCopyCms`) and no dimension; Sound's
Reset uses `category: "sound"` with `audioBalance`, `userEqualizerValues` and
`soundModeModified`. A separate "Apply to all inputs" writes
`applyToAllInput: "picture"`.

`getSystemSettingFactoryValue` with `{ "category": "picture", "keys": [...] }`
answers LG's defaults for the picture on screen, with the same `dimension` as a
read (less `dynamicRange`), and changes nothing. Keys with no default (such as
`pictureMode`, `filmMakerMode`, `edgeEnhancer`, `arcPerApp`, `justScan`) come
back in `errorKey`, with `returnValue: false` and the others still in
`settings`. Numbers come back as text, as a mode never adjusted reads them.
On the C2 in Eco on Live TV, never adjusted, every default matched the
current value; on the B8 in Expert (Dark Room) on HDMI 2, marked adjusted,
`sharpness` read 0 against a default of `"10"`.

Both TVs list `getSystemSettingFactoryValue`, `resetSystemSettings`,
`resetSystemSettingDesc` and `resetAll` among the strings of
`/usr/sbin/SettingsService`.

### Writing many picture settings at once (C2, webOS 9.2.2; B8, webOS 4.4.3)

One `setSystemSettings` for the `picture` category takes sliders, choices,
white balance point lists and colour management together, for the mode on
screen, and a second one put every key back as it was. Writing back the three
keys that differed took 28 ms on the C2 and 56 ms on the B8. After
`pictureMode` is written, `getSystemSettings` reports the new mode in its
`dimension` within 136 ms on the C2 and 41 ms on the B8.

A key neither TV knows is named in `errorKey` with `returnValue: false`, and
the others are written (`completed` lists them). A value the B8 does not offer
(`whiteBalanceMethod: '10'`) refuses the whole write: `errorKey` names it,
`errorText` is `There is No matched extended item: whiteBalanceMethod`, and no
key changes.

### Multipoint white balance (C2, webOS 9.2.2; B8, webOS 4.4.3)

`whiteBalanceMethod` picks what LG's White Balance menu edits. The C2
describes `2`, `10` and `22` as visible and `10code`, `22code` as not; the B8
`2` and `20`, with `20code` not visible. Both TVs read `2` and LG's factory
value is `2`.

Each colour's points are lists in the `picture` category, kept for the input
and picture mode like the rest. 22 and 20 points use `whiteBalanceRed`,
`whiteBalanceGreen`, `whiteBalanceBlue` and `adjustingLuminance` (22 entries
on the C2, 20 on the B8); the C2's 10 points use the same names with `10pt`
on the end, which the B8 does not have. Each entry is -50 to 50. The factory
values are lists of zeros of the same length.

The signal level of each entry comes from the description of
`whiteBalanceIre` (`whiteBalanceIre10pt` for 10 points): on the C2 a list,
2.5, 5, 7.5, then 10 to 100 in steps of 5, the entry being the level's place
in it; on the B8 a range, 5 to 100 in steps of 5, the entry being level / 5 -
1. `whiteBalanceIre` itself is only the point LG's menu has selected.

To change a point, LG's app copies the list, sets the one entry and writes
the whole list with `pictureSettingModified`. With 2 points it shows
`whiteBalancePoint` (`high` gain, `low` offset) and the gain and offset keys
instead of the lists. A reporter with an OLED65C1PTB (webOS 6) measured that
a 22-point red change moved grey at the matching level, and that a two-point
gain change still moved every level with 22 points selected (issue #1938).

On the B8 a list written this way changes the picture straight away: red at
+50 on all 20 points with Apple TV on HDMI 2 visibly reddened it, and 0 put it
back, with LG's `setWbAdjustMode` (`com.webos.service.tv.display`) on or off
and `whiteBalanceIre` at 50 or 100. `setSystemSettings` takes
`whiteBalanceIre` only as a number; `"50"` is refused as out of range, though
the TV first reported `"100"`. The TV's own screen capture does not show white
balance (it is taken before it), so the change was checked by eye.

The code value methods (`10code`, `22code`) are the ones LG's menu offers in
HDR (an OLED65C1PTB, webOS 6, issue #1968). LG's Settings app on the C2
edits the same lists for them as for `10` and `22`, and names each point by a
10-bit code value instead of a signal level: `getSystemSettingValues` with
`category: 'picture'` and `key: 'whiteBalanceCodeValue'`
(`whiteBalanceCodeValue10pt` for 10 points) answers a list for each mastering
level, `540nit`, `1000nit` and `4000nit`, read from
`/mnt/lg/cmn_data/hdrCodeValue.json` and `hdrCodeValue10pt.json`, and the app
uses the one named by `masterLuminanceLevel` in the `other` category (the
C2 reads `540nit`). Entry i of a colour's list is the point at entry i of
that list; LG's menu only shows them in reverse. The C2's 22 points at 540 nit
run 15, 48, 135, ... 669, 1023, and its 10 run 321, 420, ... 652, 1023, so
they differ from model to model and are read from the TV. In HDR (an HDR10
video in YouTube, HDR Standard) the C2 turns this round: it describes `2`,
`10code` and `22code` as visible and `10` and `22` as not, and luminance is
not offered for the points. A point written there as above landed in the
list and marked the mode adjusted, as in SDR.

LG's White Balance Reset (both TVs) is `resetSystemSettings` with
`category: picture` and `keys` set to the TV's `keyListForCopyWb`, with no
dimension, and it leaves `pictureSettingModified` alone. That list is the
method, `whiteBalancePoint`, the gain and offset keys, `whiteBalanceCodeValue`,
`whiteBalanceIre`, `whiteBalanceLuminance` and the four point lists; the C2
adds the `10pt` keys and `colorTemperature`.

### Picture settings act on video, not on pages (C2, webOS 9.2.2; B8, webOS 4.4.3)

Measured on 2 January 2027 on an OLED42C24LA and an OLED65B8SLC. A web app
showed the same colours twice: on the left in a 1080p H.264 video, on the right
drawn by the page over it. LG's capture service was read with `method: VIDEO`
and, for the page, `GRAPHIC`, while one setting at a time was changed in the
app's picture mode (Expert, Dark Room).

| Setting | Video, mid grey (C2 / B8) | Page, mid grey |
|---|---|---|
| Contrast 85, Black level 50 | 117 / 117 | 128 |
| Contrast 60 | 95 / 89 | 128 |
| Black level 60 | 123 / 123 | 128 |

Colour depth at 20 took the red of the video from 147 to 77 on the C2, and from
166 to 85 on the B8, and left the page's at 191. So a test picture drawn on a
page says nothing about these settings. Changes to sharpness do not show in
these flat areas. With `DISPLAY`, the C2's capture has both layers and the B8's
only the page.

About still pictures as video, on both TVs:

- An H.264 file made by macOS's VideoToolbox at quality 1.0 played as a broken
  grey picture, though it decoded correctly on a Mac. At 0.95 it was right.
- A looping 10 second clip restarts in 45 to 70 ms with no gap in the captures,
  and does not keep the screen saver away: it came on after two minutes.
- HEVC Main 10 with PQ, BT.2020 and HDR10 metadata in a page's `<video>` puts
  the TV in HDR, with LG's HDR badge. `getSystemSettings` for the picture then
  answers for input `default`, dynamic range `hdr`, in the mode last used there,
  and goes back to `sdr` with the next SDR clip.
- `tv.model.supportHDR` in `com.webos.service.config/getConfigs` is `true` on
  both.

### Driver files that must not be read (B8, webOS 4.4.3)

On an OLED65B8SLC, reading `/proc/lg/de/win0/status` while the picture mode
or dynamic range changed logged `DE_IO_GetLowDelay` -> `DE_KIPC_GetData`
`Wrong msgCnt` errors on `mcu[0]`, left `tvservice` blocked on
`sema(kadp-de-mtx)` (`__futex_lock ... blocked!!`) and blanked the picture
until a reboot. `/proc/lg/be/frc/status` returned a different `fw_ver` on each
read. Similar `DE_KIPC_SetData` and `DE_KIPC_GetData` errors appeared in an
OLED42C24LA's `dmesg` (webOS 9.2.2) while such files were read. Glasshouse
reads none of `/proc/lg/{be,de,pe}/*`; the HDMI status files
(`/proc/lg/hdmi20/port*/status`, `/proc/lgtv-driver/hdmi_status/hdmi.p*`)
showed no such errors.

## The screen saver app's QML locale (C6, webOS 11.1)

QML screen savers run inside LG's `com.webos.app.screensaver`, whose QML
locale stays `en_US` whatever the TV's menu language: on an OLED77C64LA
(webOS 11.1.0) set to Swedish, `Qt.formatDate(now, "dddd d MMMM")` gave
"Sunday 22 November". The menu language is read from
`com.webos.settingsservice/getSystemSettings` with `keys: ["localeInfo"]`, as
`settings.localeInfo.locales.UI` (`sv-SE`): on that TV, adding
`category: "option"` gave an answer without `localeInfo`, and the dates stayed
English until the key was asked for without a category.

## The screen saver's runner (OLED55A19LA, webOS 6.5.3)

- `qml-runner` runs a QML screen saver with its standard output and error on
  `/dev/null`: `console.log` from the saver is lost, and nothing of it
  reaches `/var/log/messages`. A saver that ends shows there only as the
  window going invisible, then tvpowerd going back to Active.
- The GPU is a single-core Mali-G52 (`/sys/class/misc/mali0/device/gpuinfo`:
  `Mali-G52 1 cores r1p0 0x7402`), with no utilisation figure under sysfs.
- With Spotify playing behind the screen saver, WebAppMgr kept using about
  42% of one core and the compositor 21%; the load average stayed near 38.

## The screen saver and the Magic Remote's pointer (webOS 9.2, C2)

Checked on an OLED42C24LA, webOS 9.2.2, with the screen saver started by tvpower over an app (#1364):

- LG's own screen saver (`com.webos.app.screensaver`, QML) ends when the pointer moves. Its `UIController` handles every key, including the `webOS.Key_webOS_CursorShow` the pointer appearing sends, by calling `com.webos.service.tvpower/power/turnOnScreen` through `WebOSServices`' `Service`; it has no `MouseArea`.
- A screen saver mounted in its place with no key handler is not ended by the pointer moving. tvpower ends it on a remote key and, on this TV, on a click; on a C3 with webOS 11.2.0 a click did not end it either.
- The pointer device (`ClickableMouse`, `/dev/input/event8` here) sends `EV_REL` movement and `BTN_LEFT` (272), which an evdev reader such as `remotebuttons.py` sees whatever is in front.

## Idle time when opening the IPTV guide (C2, webOS 9.2.2)

From HDMI 2, a dashboard guide request was followed 1.31 s later by
tvpower launching LG’s screen saver, 185 ms before the guide became visible.
tvpower resets the timer as the app changes, but on a measured launch
that came 1.15 s after the request. With the timer due during launch,
surface-manager sent `notifyExpireTimer` after 431 ms and tvpower started
the saver 23 ms later.

`com.webos.service.nop/getTimerInfo` with `{"subscribe":true}` lists
`[TIMER]ScreenSaver:180` as a repeating 180 s timer. On this firmware
tvpower calls `com.webos.service.nop/removeNopTimer` with
`{"timerId":"[TIMER]ScreenSaver:180","option":"reset"}`. The option matters.
Without support for it the call could remove the timer. A reset immediately
before launch left the timer registered. With no further input, LG started
the saver 177.5 s after the guide launch.

## Holding the screen saver off (tvpower)

tvpower starts the screen saver after a time without a button press. Live video
in a web app, such as a camera's picture, does not reset it, and an audio-only
stream does not either.

- A program registers with `com.webos.service.tvpower/power/registerScreenSaverRequest`
  (`{ clientName, subscribe: true }`) and is asked before the screen saver
  starts. Answering `power/responseScreenSaverRequest` with
  `{ clientName, ack: false, timestamp }` refuses it.
- The answer has to come from the Luna bus connection that subscribed: a
  `luna-send -i` subscription answered by a separate `luna-send` returns
  `returnValue: true` and is ignored.

## Picture settings after a sam restart (OLED55A26LA, webOS 7.3.0)

- `sam` on this A2 can be made to read its apps again only by restarting it: `grep -c -a 'profile.blockedAppList' /usr/sbin/sam` gives 0, and `/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema` is missing, although `blockedAppList/AUT.json` is present (#1698).
- After Glasshouse Home took LG's Home's place through that restart, each input's own picture settings were no longer applied: HDMI inputs and Live TV kept the settings in use before the restart, whether opened from Home or by a Quick Access key, until a reboot. Glasshouse Bar, which never restarts `sam`, left them working.
- That fits LG's video output service following the app in front through a subscription to `sam` made at boot and not made again when `sam` restarts. Glasshouse Home therefore runs as its own app on webOS 7 where `sam` has neither way to reread, as on webOS 2 to 6.

## Screen saver timing (webOS 5.6.2, CX; webOS 10.3.1, C5)

Both TVs were timed from the last key press to tvpower's `Screen Saver`
state, with a blank browser page (`com.webos.app.browser`, `target:
about:blank`) in front.

- **The idle time is screenmanager's**, not the compositor's.
  `com.webos.surfacemanager.userActivityTimeout` (120000 ms) runs a timer in
  `StarfishScreenSaverView.qml`; when it ends, `StarfishViewStateController.qml`
  closes overlays, alerts, the keyboard, PIN prompts and the spinner. It does
  not start the screen saver.
- **An overlay showing live video is closed too** (webOS 10): the close's
  reason is `userTimeout` (`onUserActivityExpired`). The limit is read and
  written through `com.webos.service.config`'s `getConfigs` and `setConfigs`,
  and a written value is kept over a restart.
- **CX:** `/usr/sbin/screenmanager` reads configd's
  `com.webos.service.nop.screenSaverTimeout`, in seconds. The base layer has
  1800; the `tvoverlay` layer sets 130 for OLED, and the screen saver came on
  123 s after the blank page opened. Whether a value written there is used
  was not tried on the CX.
- **C2 (webOS 9.2.2):** `option.screenSaverTimer` is absent (`There is no
  matched result from DB`). `com.webos.service.nop.screenSaverTimeout` reads
  `180`, and `screenmanager` queries it once via `config/getConfigs` without
  `subscribe`. Writing `30` via `com.webos.service.config/setConfigs` returned
  `returnValue: true` and read back `30`, but with `com.tvweb.dashboard` in
  front no screen saver started within 40 s either live or after
  `systemctl restart screenmanager`.
- **C5:** screenmanager does not read that key (its value there is 180, and
  60 written to it changed nothing, live or after a reboot). It subscribes to
  settings `option.screenSaverTimer`, in minutes, with
  `checkChangedScreenSaverTimerByUser` beside it (`default`, or `user` once
  LG's menu has set it). The allowed values are 3, 10, 20 and 30, and 3 timed
  at 176 to 181 s. 2 and 4 were stored (with `valueCheck: false`, and again
  after adding them to the allowed list with `setSystemSettingDesc`), but with
  either one stored no screen saver came at all, live, after
  `systemctl restart screenmanager`, or after a reboot. So only LG's four
  values work, and anything else switches the screen saver off.
  `resetSystemSettingDesc` puts LG's list back.
- **`com.webos.service.screenmanager.screenSaverProperties`** (OLED layer:
  `preferredType` 2 and 3, `screenSaverDelay` 30) is per kind of screen saver
  request, not the idle time.
- **An input with no signal blocks it.** Over HDMI 1 with nothing connected
  (CX), or Live TV with no antenna (C5), no screen saver came in over 200 s.
  On the CX the input shows its own No Signal picture instead, LG's No Signal
  Image (settings `general.noSignalScreenSaver`, on on that CX, off on the
  C5).
- **On the C5 the TV falls back to Live TV** after a reboot, and when the
  compositor's 120 s timer closes a Home window with nothing under it, sam
  launches the last app (`LAUNCH_LASTAPP on_foreground_null`). A Home that
  comes back that way closes the screen saver as it opens.
- **G3 (webOS 10.3):** with `option.screenSaverTimer` at 10, Glasshouse
  Home's video background let go 5 s before 10 minutes after the last key
  brought no screen saver in the minute after: the timer had not run while
  the video played. Started from Home at that time instead, the screen saver
  came at once.
- **G3 (webOS 10.3): a video screen saver started by tvpower is ended as
  its video starts.** tvpower went from Screen Saver back to Active 2.4 to
  2.6 s after `turnOnScreenSaver`, in the same millisecond as the Video
  screen saver's first clip (4K Dolby Vision) reached the media pipeline,
  from Home and from the Homebrew Channel alike, and with screenmanager's
  `setScreenSaverMode` `manual` sent just before. The same app launched
  through sam, with tvpower left Active, played on until a key.

## sam losing the screen saver app (webOS 9.2.2, C2)

On 2026-10-17 a C2 with a custom screen saver mounted over
`com.webos.app.screensaver` stopped starting it: tvpower's
`turnOnScreenSaver` returned true, nothing came up, and sam's `getAppInfo` for
the app answered `errorCode` 1, "Invalid appId specified OR Unsupported
Application Type", although its `appinfo.json` (QML) and files were in place,
nothing in `profile.blockedAppList` or `blockedSystemAppList` named it, and
`listApps` left it out. One configd nudge (`profile.blockedAppList`) brought it
back at once, and the screen saver then started. That morning had several
deploys, sam rereads after hiding and showing tiles, a remote keys filter
reload and a screen saver switch; none of these, repeated, lost it again, so
the cause is not known. Start screensaver now checks `getAppInfo` first and
rereads the apps where sam has lost it.

## A second request during a direct launch (C1)

In the [C1 log from #3017](https://github.com/rorygallagher2024/glasshouse/issues/3017)
on 0.202.92, tvpower returned to Screen On and Glasshouse launched the saver
app directly at 09:28:06 UTC. At 09:30:08 tvpower reported Request Screen Saver.
There was no observed transition to Screen Saver before a key closed the app
at 09:31:42. Both subsequent starts found Screen Saver Ready, still there after
three seconds. This is consistent with a second idle start while the app is
already showing. The log cannot establish when Ready began or what blocked it.

## tvpower dropping a screen saver request (webOS 9.2.2, G3)

On 18 October 2026 a G3 answered `turnOnScreenSaver` with `returnValue` true and
started nothing. A `getPowerState` subscription showed `processing: "Request
Screen Saver"` and then `"Screen On"` 10 to 30 ms later, back to plain Active.
LG's own idle screen saver was refused the same way, at 180 s and again at
360 s with no key pressed. tvpower asks the clients in `getClientList`'s
`ListScreenSaverRequests` before it starts one; on that G3 they were
`com.webos.service.oledepl` and `com.webos.app.browser` on `/power`, and
`com.webos.service.screenmanager` and `netflix` on `/power2`. A C2 on the same
webOS, where the request works, has the same list without Netflix, which it
does not have installed.

It was still refused with the browser and Netflix closed and gone from that
list, leaving only oledepl and screenmanager, and with:

- every other app closed and nothing in `com.webos.media/getActivePipelines`
  or `getForegroundVideoWindow`,
- screenmanager restarted (`systemctl restart screenmanager`),
- LG's own Home back in its place and Glasshouse stopped,
- Glasshouse's ad blocking off and screenmanager restarted after it,
- settings `general.screenSaverEnabled` written off and on again,
- oledepl's `setPcScreenSaverResponse` set to `ack: true` (its
  `getPcScreenSaverResponse` had read false).

screenmanager's strings name a server-sent app blacklist, full-screen playback,
a per-app manual mode (`setScreenSaverMode`), store mode, an unfinished first
use and a Hall sensor as reasons. Store mode was `home`,
`/var/luna/preferences/ran-firstuse` was in place, and nothing was playing.
Which client refused, and why, was not found: their debug logs do not reach
`/var/log/messages`, which PmLogDaemon filters by
`/etc/PmLogDaemon/whitelist.txt`, nor `/var/log/legacy-log`.
It was eplmanager: see the next section.

Launching `com.webos.app.screensaver` through sam still brought LG's screen
saver up, and `closeByAppId` closed it. tvpower stayed Active under it. The
app answers a key by calling tvpower's `turnOnScreen` and leaves closing it to
tvpower, which from Active refuses ("The current sub state must be 'screen
off'"), so the remote did not close it. Start screensaver launches the app
where tvpower drops the request, except over full-screen playback, tracks it
through sam's `running` list, and closes it on any key the remote-button
worker reads from `/dev/input`. On an LCD TV (or when Screen Saver is disabled
in LG's settings), tvpower refuses `turnOnScreenSaver` with `screenSaverEnabled value is off`;
falling back to launching the screensaver app directly allows the manual trigger to start it.

On an OLED65B8SLC (webOS 4.4.3), `tvpowerd` matches `responseScreenSaverRequest` against both `clientName` and the subscriber's own Luna bus connection (`clientID`). Subscribing with `luna-send -i` and replying with a separate `luna-send` process returns `returnValue: true` yet logs `clientID / clientName is not exist` and proceeds to `Screen Saver` (even when both pass the same `-a <appId>`). Subscribing and replying on the same `palmbus.Handle('', false)` vetoes the screen saver (`ack: false`) cleanly, and cancelling the subscription restores normal screen saver behaviour.

## Panel care holding the screen saver back (webOS 9.2.2, G3)

`ls-monitor -c` (`/usr/sbin/ls-monitor`, run as root with a terminal: over a
plain `ssh` command luna-send printed nothing) showed the answers to
tvpower's `responseScreenSaverRequest`: screenmanager and the browser `ack:
true`, `com.webos.service.oledepl` (`/usr/sbin/eplmanager`) `ack: false`.
From eplmanager's disassembly (32-bit Thumb, symbols exported):

- `PixelExtension::RequestScreenSaver` answers by a test policy (`1`
  always yes, `2` always no, set from its debug menu, "Set Screen Saver
  Policy (0:Default, 1:Forcely Enable, 2:Forcely Disable)"), and by default
  answers no while its screen saver timer runs.
- screenmanager calls `setEplAppInfo { appId, supportScreenSaverPolicy }` at
  each change of foreground app, with `false` for every app seen (Home, the
  browser, YouTube, Netflix). For those, on a TV where
  `mw_isSupportOSDCapture` is true, `applyEplAppPolicy` sets the delay to 30
  minutes (`movs r3, #0x1e`), starts the timer and the OSD capture dimming
  (the `com.webos.service.capture/executeOneShot` calls seen while idle).
  `onInputKey` (by `restoreEplCondition`, at most once per 3 s) starts it
  again on every key.
- With `supportScreenSaverPolicy: true`, `screenSaverDelay` (minutes) is the
  timer instead, and `createScreenSaverTimer` starts none at 3 or less; 0
  reads as not set. That path uses `brightnessDropRatio` and
  `brightnessDropPeriod` rather than the OSD capture dimming. screenmanager's
  `screenSaverProperties` in configd give 30 minutes for both kinds
  (`preferredType` 2 with a 33 % drop after 300 s, and 3).

Timed live: with Home handed over at a 4-minute delay, LG's idle requests at
0:36 and 3:36 were refused and the one at 6:36 started the screen saver. At a
1-minute delay a `turnOnScreenSaver` straight after started it, and handing
Home back with `false` made the next one refused again. screenmanager did not
call `setEplAppInfo` when the screen saver closed, only at the next change of
app. eplmanager has no getter for the app info it holds. The C2 on the same
webOS starts its screen saver; whether it reports no OSD capture support was
not checked.

A B4 (webOS 10.3.2) refused the same way, 3 minutes after an app was opened
from a custom launcher on Home and Home came back. Home handed over at a
1-minute delay, `turnOnScreenSaver` still left it Active 1.5 s later. With Home
in front and no app change logged, no screen saver came for the next 72
minutes; after a later app change, the idle request 3 minutes on (tvpower's
`[TIMER]ScreenSaver:180` expiring) went through. Why the lifted request and
the idle requests in between were refused was not found.

## WebKit 538.2 requires -webkit- prefixes for flexbox and transforms (webOS 2.2.3, 55UH600V)

webOS 2 runs WebKit 538.2. Unprefixed CSS `display: flex`, `flex`, `align-items`,
and `justify-content` are ignored; flex containers and items fall back to block
layout unless given `-webkit-flex` and `-webkit-` prefixes. Without them, an
item with `position: absolute` children and no in-flow height collapses to 0 px.
CSS transitions and transforms similarly require `-webkit-transition`,
`-webkit-transform`, and `element.style.webkitTransform` in script (#746).

`height: 100%` on that flex item does not rescue it. Chromium 53 (webOS 4, a
B8 and a C9) and WebKit 538.2 (the 55UH600V on 0.122.1) both count it as no
height, so the TV app's row list collapsed to 0 px: on webOS 4 nothing showed
in 0.121.0 and 0.122.0, and on webOS 2 only the right-hand explainer. The list
now has no height of its own and is stretched to its row, and the page sets
it in pixels where an engine still leaves it at 0.

On the B8 the TV app's page, kept in memory, went on showing the old layout
after the server was updated, until the TV restarted: it came back without the
`webOSRelaunch` event that reloads it. The page now also reloads when
`/api/caps` reports a server version other than the one it loaded with.

## Separate screen saver previews (OLED55CX6LA, webOS 5.6.2)

The developer install service accepts a hidden `type: qml` app. SAM runs its
`main.qml` through `qml-runner`. A `Loader` can load a packaged screen saver's
window from that app's own folder. With the preview app's ID and window type
`_WEBOS_WINDOW_TYPE_OVERLAY`, the window appears over Glasshouse Home while
the foreground app remains Home. A hidden Web app with `defaultWindowType:
overlay` behaves the same way. Closing either app removes its overlay
without a change to the foreground app or the system screen saver's mount.

On an OLED65B8SLC (webOS 4.4.3), `appInstallService/dev/install` writes the
`type: qml` preview app to `/media/developer/apps/`, but SAM rejects it as
`Unsupported Application Type` (`launch` answers `not exist`). Launching
`/usr/bin/qml-runner --main <preview-app>/main.qml` directly with
`XDG_RUNTIME_DIR=/tmp/xdg`, `QT_QPA_PLATFORM=wayland`,
`QT_WAYLAND_SHELL_INTEGRATION=webos`, and
`QT_WAYLAND_HARDWARE_INTEGRATION=wayland-egl` draws the `_WEBOS_WINDOW_TYPE_OVERLAY`
window above the active source cleanly, and `SIGTERM` closes it.

## A web app as the screen saver (OLED65C5PUA, webOS 10.3.1)

Measured on 5 November 2026, with LG's screen saver app's folder bind-mounted
over by Glasshouse's staged copy, its `appinfo.json` changed from `type: qml`
to `type: web` and `main` to `web/index.html`, `defaultWindowType:
screenSaver` kept.

- **sam takes the type change.** The block and release of the one app that
  moves it between Flutter and QML (`blockSystemApp`, `releaseBlockSystemApp`)
  also moved it to `web`, without restarting sam.
- **The web app manager runs it as the screen saver.** Launched through
  `com.webos.applicationManager/launch`, the page drew full screen over Home,
  `getPowerState` answered `Screen Saver`, and the app in front stayed
  `com.webos.app.home`. A 1.3 MB single-file page with WebGL and WebAssembly ran
  there.
- **A key ends it, as it ends LG's.** One remote key (Down, sent through the
  network input service) took the TV back to `Active` and Home; the page did
  nothing to end itself.
- **sam keeps the main file as well as the type.** Moving between two web
  pages of different names (`web/index.html` to `web/probe.html`) left sam
  opening the first, as `getAppInfo` still named it, until the block and
  release; the type alone had not changed.
- **A page in it can use the TV's services.** `PalmServiceBridge` is there,
  and a page could read `com.webos.service.settings/getSystemSettings`,
  `com.webos.applicationManager/running`, `getForegroundAppInfo` and
  `listApps`, and `com.webos.service.tvpower/power/getPowerState`, from
  `file://` and from a page loaded over `http://` alike. With
  `requiredPermissions` staged as `[]` instead of LG's `["all"]`, and sam
  having read it again, every one was still answered: the access comes with
  the app being LG's own, not with its manifest.
- **A frame does not shut it out.** A page loaded over `http://` in an
  `<iframe sandbox="allow-scripts">` of a local page had `PalmServiceBridge`
  too, and `running`, `listApps` and `getPowerState` were answered. The
  bridge is put into every frame, so a website cannot be shown in the screen
  saver without what it runs being able to use the TV's services. A frame
  without `sandbox` kept the screen saver up as well.
- **Rereading the app under a showing screen saver breaks tvpower.** A
  block and release of `com.webos.app.screensaver` while one was on screen
  killed it (`Screen Saver` to `Active` at once), and a `turnOnScreenSaver`
  about 3 s later, from the Back, close and request Glasshouse then made,
  launched the new one, whose window showed for under half a second. tvpower
  then read `Active` with `processing: "Screen Saver Ready"` and answered
  every `turnOnScreenSaver` with `Invalid State change Request` and
  `turnOnScreen` with `power is busy`; nothing short of a reboot cleared it.
  Reproduced on the first try from Clock to a web one; from a web one to
  Clock the TV rebooted itself. In "Screen Saver Ready" tvpower waits on its
  own `applicationManager/launch` of the app. Closing the showing one with
  Back first, waiting for `Active`, then switching and asking 3 s later
  worked in both directions, QML to QML and to and from web, every time.

## Hue Sync settings service

A supplied Luna bus capture of retail Hue Sync 1.10.189 shows `/get` values
as JSON encoded strings: brightness `50.000000`, intensity `2`, sync_mode `1`,
current_ec as a quoted ID, and ec_list as an array containing Name and Id.
Observed `/set` calls carry numeric brightness (40, 50, 60), numeric intensity
(0, 1, 2), string sync_mode (`0`, `1`), and a plain entertainment-area ID.
The capture also shows boolean reads for background_lightning_video,
background_lightning_games and auto_start. Their setters were absent from that initial capture.
The supplied follow-up confirms brightness 0–100, intensity 0–3 as Subtle,
Moderate, High, Extreme, and mode 0 Video / 1 Game. Background-light and
auto-start boolean write payloads were initially inferred. A subsequent full
setup/settings capture confirms `/set` boolean data for both background-light
keys, auto_start and auto_start_notification, each in both directions. `/sub`
with `{"subscribe":true}` supplies `{returnValue,key,value}` deltas. Values may
be native booleans/numbers or JSON-encoded strings. Area changes report busy
and can take approximately 1–1.24 seconds before completion. Bridge reads expose
Connected/Authorized independently of the service's ready/supported flags.
Only these status fields belong in diagnostics; the other bridge fields and
pairing/support/device data must not be copied into fixtures or logs.

## The No Signal screen (B8, webOS 4.4.3; C2, webOS 9.2.2)

- On a C2 (webOS 9.2.2) each input (`com.webos.app.hdmi2`, `livetv`, ...) runs in its own `com.webos.app.inputcommon` process, restored by sam from the input app's CRIU checkpoint (`/tmp/checkpoint/com.webos.app.inputcommon`, from the copy in `/mnt/lg/cmn_data/checkpoint`). The checkpoint is of the launch about 5 s into boot (`parameters: {"snapshot": true}`, still in each restored process's `/proc/<pid>/cmdline`), before anything is mounted, so it holds LG's `Screensaver.qml`. A restore's `/proc/<pid>/stat` start time is when it was restored, so a process restored after the mount looks newer than it but draws LG's No Signal screen. A killed input is restored from the checkpoint again (seen for live TV: same pid, `stats-restore` touched). Going to Home and back to the input showed the mounted screen.
- A MacBook asleep on a C2's HDMI 2 keeps the HDMI link up (`/proc/lg/hdmi20/port2/status`: PHY Lock 1, signal 0x0), so `com.webos.service.eim/getAllInputStatus` reports HDMI 2 with `activate: true` while the TV draws No Signal. `hdmiSignalExist` is false then, and true while the MacBook sends a picture. `com.webos.service.videooutput/getStatus` agrees: source 0x0, frame rate 0, muted.

An input with nothing coming in shows a screen drawn by the input app,
`com.webos.app.inputcommon`, a native QML app, in `Screensaver.qml`: under
`qml/UserInterfaceLayer/Containers/BgViewLayer/` on the C2 and
`qml/TvComponent/ScreenSaver/` on the B8. The same file draws the other
messages an input shows there, keyed by `currentKey` (`"noSignal"` for No
Signal). The animated picture above the heading is an `AnimatedImage`
(`screensaver12frame.gif`) with
`visible: element.isDynamic && (headerText.text || bodyText.text)`, and the line
of advice under the heading a `ScreensaverSubText` with
`visible: text.length > 0`; both lines are the same on the two TVs. A copy
bind-mounted over the file takes effect once the input app is restarted
(`killall com.webos.app.inputcommon`): it starts again at the next input
launch. With an input in front, the B8 keeps the input and draws it again after
a moment; the C2 closes the input and opens Home.

On webOS 9.2.2 (and 10.3.1), when LG's **No Signal Image** setting
(`general.noSignalScreenSaver`, `"on"` by default) is enabled,
`noSignalPhotoModel.enabled` is true: `PhotoSlide` (`photoModel:
noSignalPhotoModel`) displays LG's gallery photos together with
`textBoxOverPhoto`, while `RandomMoveItem` is hidden by
`visible: visibleScreensaver && noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opend`.

A TV boots onto its last input, and the input app is started early in the boot
(5 s in on the C2, 7 s on the B8), before the Homebrew Channel's start-up runs.
`com.webos.service.eim/getAllInputStatus` lists each input with `activate`:
false for an empty HDMI port on both TVs, and on the C2 for a port with a device
connected (`connected: true`, a field the B8 does not have) that sends nothing.

## Stored calibration files (rooted LG OLED)

A 1D LUT, 3D LUT, 3x3 gamut matrix or enable flag written to the picture
service is stored in `/mnt/lg/cmn_data/external_pqldb/<mode>_<profileN>_<RECORD>`
(for example `hdr_filmMaker_profile0_...`). Sizes: the 1D file is 3072
little-endian 16-bit values (6144 bytes); the 3D file is 33 x 33 x 33 x 3 of
them (215622 bytes).

* This is the stored state. A write sent with `dataOpt` 0 stays in RAM and does
  not appear in these files.
* The file follows the picture mode a calibration session was started in, not
  the mode on screen.
* `getTemporalPeakControl` and `getGlobalStressReduction` report the stored
  switch, not the live panel value.

Not yet confirmed on a TV: that a stored upload changes the file each time.
The prefix is the mode name for SDR (`filmMaker`) and snake case for HDR
(`hdr_cinema`, while the app sends `hdrCinema`).

### Calibration storage on the C9 (webOS 4.10.2, firmware 05.50.00)

On OLED65C9PUA, the picture settings service reads the selected picture mode
using `input` and `dynamicRange`. Read its adjustment values with `input`,
`pictureMode` and `_3dStatus` (`2d` in the tested modes). The settings service
uses names such as `hdrCinema` and `dolbyHdrCinema`, while stored calibration
files use underscore names such as `hdr_cinema`. A request that named an
unavailable key failed as a whole. Reading the picture category and checking
the dimensions echoed in the reply returned 30 contexts across the default
input and HDMI 1–4, covering two modes each for SDR, HDR10 and Dolby Vision.

The capture found LUTs, matrices and flags in
`/mnt/lg/cmn_data/external_pqldb` and a Dolby Vision user display configuration
in `/mnt/lg/cmn_data/dolby`. These files are separate from the picture settings
returned by the settings service and the factory white balance returned by the
system property service.

Two reads of the software-declared 32 KiB physical EEPROM extent matched byte
for byte, and all 18 factory white-balance values agreed with that image. Two
reads of the 8 MiB eMMC NVM partition also matched each other. A read-only
comparison before and after capture found the stored calibration files, factory
white balance and OLED protection settings unchanged.

Recovery after a factory reset remains untested. A restore would need to
identify the TV and panel, determine which records survive a reset, and verify
the order in which values and calibration files are reapplied and reloaded.
Repeated reads establish that those bytes were captured consistently. A
restore still needs measurement on a separate C9 with its own calibration.

## Qt 5 image format plugins on webOS 4 vs webOS 9 (B8, C2)

Checked `/usr/lib/qt5/plugins/imageformats/` on an OLED65B8SLC (webOS 4.4) and
an OLED42C24LA (webOS 9.2):

- **webOS 4.4 (B8):** ships only `libqgif.so`, `libqico.so` and `libqjpeg.so`
  (plus Qt's built-in PNG and BMP decoders). There is no `libqwebp.so`, so QML
  `Image` elements pointing at `.webp` files fail silently and draw nothing.
- **webOS 9.2 (C2):** ships `libqgif.so`, `libqicns.so`, `libqjpeg.so`,
  `libqtga.so`, `libqtiff.so`, `libqwbmp.so` and `libqwebp.so`.

Web launchers are unaffected because Chromium/WebKit decodes WebP itself.

## Custom screen savers (49UF850V, webOS 2.2.3)

LG's screen saver is `com.webos.app.screensaver` with `"type": "native_builtin"`
and `"main": "screensaver"`, a 228 KB native program. sam has no
`blockSystemApp` or `releaseBlockSystemApp` and no configd to nudge it, and
reads a bind-mounted `appinfo.json` only after `initctl restart sam`; the
restart took each time it was tried, with no loss of picture, sound or inputs.
After it, with `"type": "qml"` and `"main": "qml/main.qml"`, a launch runs
`/usr/bin/qml-runner` (`QmlRunnerPath` in `/etc/palm/sam-conf.json`).

- The window must be a `WebOSWindow` from `Eos.Window 0.1` with
  `windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"` and the app's `appId`: a
  plain `Rectangle` root was shown for 2.3 s with an empty app id and then
  minimized behind Live TV.
- Qt is 5.2.1: `import QtQuick 2.4` makes qml-runner exit at once, and with
  2.2 every built-in screen saver loaded. A property the version lacks fails
  the whole file even when set to its default, as `Image.autoTransform`
  (Qt 5.5) did in Art's `Frame.qml` until it was set from script.
- qml-runner writes nothing to stderr or `/var/log/messages`; a load error
  shows only as the process ending. `Qt.createComponent(...).errorString()`
  posted over `XMLHttpRequest` to a listener on the TV gave the reasons above.
- Launched with `applicationManager/launch`, the screen saver closed on the
  remote's OK button and not on Back. Started by the TV after its idle delay,
  LG's own and a custom one both closed on Back.
- A saver that fails to load still leaves tvpower in `Screen Saver`, with
  nothing drawn: the app under it stays on screen as it was until a key is
  pressed. A `main.qml` importing only QtQuick 2.0 that loads the saver with
  `Qt.createComponent` and `createObject(null)` showed the saver's own window
  when it loaded, and stayed running to show its own when it did not.
- The idle start is tvpowerd's no-operation policy `[POLICY]ScreenSaver` in
  `/etc/palm/nop-conf.json`: after `screenSaverTimeout` minutes without a key,
  read from `com.webos.service.tv.systemproperty/getSystemInfo` (60 on this
  TV), it calls `tvpower/power/turnOnScreenSaver`. tvpowerd reads both when it
  starts. With that timer bind-mounted to a 2-minute constant and
  `initctl restart tvpowerd`, the TV started the chosen custom saver by itself
  2 minutes after the last key, and LG's the same way. The settings service's
  `screenSaverTimeout` is not the one it reads. Past the 15-minute no-input
  switch-off (`autoOff15Min` in the `time` category), when that is on, the
  screen saver never comes.

## Accessibility settings

Read and written on a C2 (webOS 9.2.2) and a B8 (webOS 4.4.3), each put back.

| Setting | Category and key | Values |
| --- | --- | --- |
| Audio guidance | `option.audioGuidance` | `on`, `off` |
| Its speed | `option.audioGuidanceSpeed` | `verySlow`, `slow`, `medium`, `fast`, `veryFast` |
| Its pitch and volume | `option.audioGuidancePitch`, `audioGuidanceVolume` | `veryLow`, `low`, `medium`, `high`, `veryHigh` |
| Audio description | `sound.audioDescription` | `on`, `off` |
| Its volume | `sound.audioDescriptionVolume` | -15 to 15, kept as text |
| High contrast | `option.highContrast` | `on`, `off` |
| Screen zoom | `option.screenMagnification` | `on`, `off`; the B8 has no such key |

- Screen zoom applies as soon as it is written, over whatever is on screen.
- LG's menu on the C2 greys out high contrast while `option.adjustments` has
  `blackAndWhite` or `colorInversion` on, and writes both `off` with it.

## Subtitles, equaliser, HbbTV and AI Picture settings

Read and written on a C2 (webOS 9.2.2) and a B8 (webOS 4.4.3), each put back.

| Setting | Category and key | Values |
| --- | --- | --- |
| Subtitles | `caption.captionEnable`, `caption.hardOfHearing` | `on`, `off` |
| Their languages | `option.subtitleLanguageFirst`, `subtitleLanguageSecond` | three-letter codes, 34 on both |
| Equaliser | `sound.userEqualizerValues` | five numbers, -10 to 10, for 100 Hz, 300 Hz, 1, 3 and 10 kHz |
| Its switch | `sound.userEqualizer` | `on`, `off`; only the B8's menu shows it |
| HbbTV | `option.hbbTV` | `on`, `off`; on the C2 also `onByUser`, `offByUser`, which its menu writes |
| Do not track | `option.hbbTvDnt` | `on`, `off`; `getSystemSettingDesc` has no entry for it on either |
| Distinctive ID | `option.hbbTvDeviceId` | as `hbbTV`; C2 only |
| AI Picture | `aiPicture.ai_Picture`, `ai_Brightness`, `ai_Genre` | `on`, `off`; the B8 has no such category |
| No signal, 15 minutes | `time.autoOff15Min` | `on`, `off` |
| After the On Timer | `time.autoOff2HourOnTimer` | `on`, `off` |

- `time.noSignalAutoOff` is described as not visible on both. The switch LG's
  menu calls No Signal Auto Off is `autoOff15Min`.
- The equaliser is one list, written whole. LG's menu greys it out unless
  `soundMode` is `standard` and sound is on the TV's speakers (the C2 also
  allows ARC), and writes `soundModeModified` `"true"` with it.
- In Game picture mode the C2 describes `ai_Picture` and `ai_Genre` as not
  active, and `ai_Brightness` as active.

## The light sensor (B8, webOS 4.4.3; C2, webOS 9.2.2)

- `com.webos.service.tv.display/getLightSensorData` on the B8 answers
  `luminance` and `visibleLuminance`. With `picture.energySaving` on `auto` it
  followed the room at dusk (147 to 132 over 100 s, read every 10 s). On `max`
  ten reads over the same time all gave 132, the last value from `auto`, and
  back on `auto` it moved again within 10 s. It keeps reading with the screen
  off. Until the TV has first read it, the value is 65535.
- On an LG 75SM8670 (webOS 4.10.2) it answered 65535 for about 15 minutes
  after a deploy, and again after a wake or a Glasshouse restart.
- No call that starts the sensor without `auto` was found on the B8.
- The C2 has no `com.webos.service.tv.display`.
  `com.webos.service.pqcontroller/getEyeqSensorData` answers
  `{"Eyeqsensorcheck":true,"backlightValue":100}` with no level, the same with
  `energySaving` on `auto` for 55 s (Game mode, HDMI). Other picture modes and
  `aiPicture.ai_Brightness` were not tried.

## Refresh rate under QMS (C4, webOS 9, firmware 23.20.35)

From #565: a Google TV Streamer on an OLED55C4PUA, stepped through 4K rates
with QMS on. `QMSMode[1]` and the QMS target followed each step; the video code
(97), the pixel clock and the totals did not change.

| Source | `cvi_vfreq` | `Sig:` | `getVRRInfo` |
| :----- | :---------- | :----- | :----------- |
| 60 Hz | 5999 | 59 | 60, `off` |
| 59.94 Hz | 5994 | 59 | 60, `off` |
| 50 Hz | 4999 | 59 | 60, `off` |
| 24 Hz | 2399 | 59 | 60, `off` |

- `cvi_vfreq`, in hundredths of a hertz, is the only field that follows the
  rate. It reads about 0.01 Hz low on that C4 and exactly 12000 for 120 Hz on a
  C2 (webOS 9.2.2).
- It keeps its last value with no signal: 5999 on a C4's sleeping and empty
  ports, whose `PHY Lock` is 0.
- How it behaves with VRR on, and whether webOS 5 writes it, is not known.

## Volume and loading rings on smaller panels

On a 32LQ630BPSA (webOS 7, 1366×768, [#2895](https://github.com/rorygallagher2024/glasshouse/issues/2895)),
the volume pill's outline, dial and spinner drawn with Qt Quick Canvas were
offset from the native items behind them. Restoring the web app size fixed
Quick Settings and Glasshouse Bar. It left these compositor items offset.

In a standalone Qt Quick preview on an OLED65B8SLC (webOS 4.4.3), rotating
the speaker's clipped wave items 45 degrees around their bottom left corner
terminated `qml-runner` with signal 11. Keep those clips axis-aligned.
The OLED42C24LA (webOS 9.2.2) drew both versions. A preview sized to
1366×768 on these TVs checks geometry but still uses their own pixel ratio.

On an OLED55C14LB (webOS 6.5.3, firmware `03.53.45`, [#3160](https://github.com/rorygallagher2024/glasshouse/issues/3160)),
rotating the clipped `overlayring.js` items inside `barspinner.js`'s
`RotationAnimation` terminated `surface-manager-daemon.service` with signal 11
3.4 to 3.9 s after pressing Settings while `com.apple.appletv` was playing
(where `com.tvweb.settingsbar` takes ~2.1 s to appear, past the 400 ms spinner
delay). Drawing the loading ring without `clip: true` showed the rotating
spinner and opened `com.tvweb.settingsbar` over Apple TV with no crash.

The volume dial also rotates a clipped item, but only when the level changes.
In isolated `qml-runner` windows on the B8 and C2 above, a sweep from 0 to
100 and back in half steps, including mute, completed without a crash. The
dial drew correctly at 0, 37.5 and 100 in 1280×720, 1366×768 and 1920×1080
previews. Neither TV runs the C1's Qt build. A successful standalone test
cannot establish that the same geometry is safe in the compositor.

## The size a TV draws web apps at (49LH630V, webOS 3.0; 55EG910V, webOS 2.2.3)

- LG gives web apps a 1280x720 surface on Full HD models and 1920x1080 on 4K ones
  ([LG's page](https://webostv.developer.lge.com/develop/specifications/app-resolution)).
  An app whose `appinfo.json` asks for 1920x1080 on a Full HD model is cut off, not
  scaled: only its top left two thirds show. With `"resolution": "1280x720"` it
  fills the screen (a 49LH630V, webOS 3.0,
  [#1675](https://github.com/rorygallagher2024/glasshouse/issues/1675); a 28MT49S,
  webOS 3.9.3, [free-my-tv#402](https://github.com/simbasjungles/free-my-tv/issues/402)).
- A 55EG910V (webOS 2.2.3) is Full HD too and shows a 1920x1080 app whole.
- A 32LQ630BPSA (webOS 7, 1366x768, `UHD: "false"`, `#2895`) scales 1920x1080
  apps to fill the screen; asking for `"resolution": "1280x720"` puts overlay
  apps (Quick Settings, Glasshouse Bar) in the top-left two thirds instead. So
  `lib/appsize.js` switches non-4K TVs to 1280x720 only on webOS 3 to 6, and
  removes any stale `app-size` file on webOS 7 and later.
- **The framebuffer does not tell them apart.** Both have a `virtual_size` of
  `1920,2160` and a 1920x1080 mode in `/sys/class/graphics/fb0`.
- `com.webos.service.tv.systemproperty/getSystemInfo` with `{"keys":["UHD"]}`
  answers `"true"` or `"false"`, as text. The 55EG910V answers `"false"`, so the
  webOS version is needed as well.
- A page is not always told: comparing `window.screen` with the window did not
  notice it on an LM5600
  ([NuvioTVSmart#2365](https://github.com/NuvioMedia/NuvioTVSmart/issues/2365)).
- The app manager reads `resolution` when an app is installed and when the TV
  starts, so a change to the installed file waits for a restart.
- Not known: whether other Full HD models on webOS 2 are like the 55EG910V, and
  what an 8K model answers.
