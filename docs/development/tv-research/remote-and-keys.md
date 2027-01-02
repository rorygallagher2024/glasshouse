# TV research: Remote controls, key filters and voice

JavaScript, native C++ and Weston key filters, Magic Remote models, battery, wheel and pointer, USB F-keys, voice/microphone services and typing.

Back to the [TV research index](../TV-RESEARCH.md).

## Which window has the remote (webOS 6.4.0, C1)

- `com.webos.applicationManager/getForegroundAppInfo` names only the app
  beneath LG's own windows: with Settings, User Guide, Home or Quick Settings
  open over HDMI 3 it still reports `com.webos.app.hdmi3`.
- `com.webos.surfacemanager/getForegroundAppInfo` lists the windows on screen,
  each with `appId`, `displayId` and `windowType`: HDMI 3 as
  `_WEBOS_WINDOW_TYPE_CARD`, Settings (`com.palm.app.settings`) as
  `_WEBOS_WINDOW_TYPE_OVERLAY`, and Home (`com.webos.app.home`) as
  `_WEBOS_WINDOW_TYPE_HOME`, not as an overlay. Opening User Guide from
  Settings replaces the overlay with `com.webos.app.tvuserguide`.
- Quick Settings (`com.webos.app.quicksettings`) is not in that list. It is in
  `com.webos.surfacemanager/getFocusedWindowInfo` and
  `getForegroundWindowInfo`, as `SYSTEM_UI_TYPE_OVERLAY`. The focused window
  is the one the remote's keys reach.
- All three accept `subscribe: true`. SurfaceManager's replies are formatted
  JSON over several lines even without luna-send's `-f`.
- LG's on-screen keyboard is the MaliitServer surface
  `_WEBOS_WINDOW_TYPE_KEYBOARD`. `getForegroundWindowInfo` lists it while it
  is open, but it never takes focus, so `getFocusedWindowInfo` keeps naming
  the app typed into. With it up, keys sent through
  `networkinput/test/sendKeyCode` did not move it; the remote's own input
  device does.
- `com.webos.service.ime` has four methods: `registerRemoteKeyboard`
  (subscribe only; `currentWidget.focus` and the field's content type),
  `insertText` (`text`, optional `replace` and `replaceLength`),
  `deleteCharacters` (`count`, optional `mode` `backspace` or `direct`) and
  `sendEnterKey`. None checks that the caller registered as a remote keyboard.

## Disconnected input devices (webOS 6.4.0, C1)

A stale evdev descriptor can remain readable to `select` while reads fail or
return EOF. Retrying without closing it creates a busy loop. On 14 October
2026, the remote-button worker reached 8.16 million read calls with only
451 KB read, and a `top` sample showed 85% CPU. Reopening its devices stopped
the loop. The patched worker closes EOF/permanent-error descriptors, retains
EAGAIN/EINTR descriptors, and retries discovery every five seconds. Four
minutes after deployment it had 189 read calls and 0.1% lifetime CPU.

## The Magic Remote's battery (C4, webOS 10.3.1)

`/mnt/lg/cmn_data/mrcu/mrcu1.info` is written when the remote pairs and not
after: on a C4 its time and `Paired Time` were the same, a day old. Its
`Battery = 52(M) 35(L)` is not the charge. `/usr/sbin/lginput2`, which writes
it, logs the same pair as `Battery threshold : Mid %d, Low %d`, and an MR24 on
a C4, the remote on a C5 and the remotes in the test fixtures all read 52.
`mrcu1.scd` has `BA 35`, the Low threshold.

Swapping the batteries left `mrcu1.info` unchanged. The remote's reconnect
went out from `com.webos.service.mrcu` as `getConnectionStatus` replies, with
no battery in them, and the binary `.dcd` file beside it was rewritten. Nothing
else showed a level: `/sys/class/power_supply` is empty, the system log has
only button presses, and `getDiagnosisItem` stays empty. `getDeviceInfo`
answers "Invalid Parameter" to `{}`, `deviceId` 0 and 1, and `deviceType`
`mrcu`, `MRCU` and 0.

The remote has the standard Battery Service, and `com.webos.service.bluetooth2`
reads it. The remote is in `device/getStatus` (name `LGE MR24`, type `ble`), but
`gatt/getServices` answers "Device is not connected to profile" until
`gatt/connect` is called with its address, which returns a `clientId`. After
`gatt/discoverServices`, the remote lists `180f` among its services, and
`gatt/readCharacteristicValue` with that `clientId`, service
`0000180f-0000-1000-8000-00805f9b34fb` and characteristic
`00002a19-0000-1000-8000-00805f9b34fb` returned `"bytes": [61]` with old
batteries in it. The call takes no `address`. The characteristic also has
notify. `gatt/disconnect` with the `clientId` ended it, and the remote worked
after each of the two connections. How often this can be done
without disturbing lginput2's own connection, and whether webOS 9 and earlier
have these calls, is not yet known.

On a B8 (4.4.3) and a C2 (9.2.2), `getConnectionStatus` asked once answers
`isBleRemocon: false` even with the Magic Remote connected. Subscribed, the
update sent as the remote wakes has `connected: true, isBleRemocon: true`, and
the one as it sleeps keeps `isBleRemocon: true`.

On the B8, `getDeviceInfo` with `deviceName` `MagicRemote_1` answers
`batteryLevel` 49, and 63 once other batteries were put in: the charge, not a
threshold. Its `mrcu1.info` (in `/mnt/lg/cmn_data/btsvc`) has no battery line.
Its `gatt/connect` answers `appId` and no `clientId`. The C2 answers
`batteryLevel` `"-"`.

A user's webOS 5 TV, on v0.97.0, the first release whose read reached
`gatt/connect`, had a remote with no pointer and some buttons ignored after the
TV woke from standby, until a reboot. Not yet confirmed from its log; the read
over Bluetooth is held to webOS 9 and 10 meanwhile.

On the B8, lginput2 once started a diagnostic capture, a
`/tmp/var/log/<date>_MRCU.log` with columns for motion, RSSI, voltage,
temperature and gyro, beside a `ManualDevice-<remote MAC>-rawInput.dsf`. A new
`mrcu_LS2` thread started with it and used a whole core until the TV was
rebooted, through a night in standby. lginput2's luna methods include
`enableLoggingMotion`, `getSensorData` and `enablePrintRfStatus`, none of which
Glasshouse calls; `getConnectionStatus` and `getDeviceInfo` left it at 0%.

## Magic Remote input and firmware (webOS 10.3.1)

An MR24N and an MR25GA (`AKB76046605`) were tested on the same TV running
firmware 33.31.69.

### Pairing and button reports

LG documents a limit of one paired Magic Remote per TV.
[LG's pairing guide](https://www.lg.com/in/support/product-support/troubleshoot/help-library/cs-CT20150070-1429188161269/)
With the MR25GA paired, the MR24N sent **Down** as keycode `108` through
the generic IR device `LGE RCU` (`event0`). The IR events carry neither
the model nor the firmware version.

After 60 s idle, the paired MR25GA's Bluetooth link was down. A **Down** press
with the remote lying flat brought the link back. The HCI log showed the key
report 110 ms later, before the pointer appeared. That press and a second
after shaking both reached `LGE M-RCU - Builtin [0]` (`event2`).

With each remote paired in turn, the Bluetooth button bytes arrived on ATT
handle `0x0022` for the MR24N and `0x0034` for the MR25GA:

| Button | MR24N bytes → evdev | MR25GA bytes → evdev |
| --- | --- | --- |
| Mic / AI | `80 8b 00` → `428` | `80 8b 00` → `428` |
| Alexa | `80 0c 00` → `1086` | `80 8b 00` → `428` |

The MR25GA's AI and Alexa buttons also both logged as `KEY_VOICE` in
`lginput2` and `Key_webOS_Voice` in the compositor, including after re-pairing.
Glasshouse therefore runs the Microphone assignment for both. The
[webOS 11.2.0 trace](#native-key-filters-c5-webos-1120) recorded
`KEY_ALEXAVOICE` on another MR25GA whose part number and remote firmware are
unknown. LG sells multiple MR25GA part numbers. The cause of the difference
remains open.
[LG's AKB76046605 listing](https://www.lg.com/mx/accesorios/televisores/control-remoto/akb76046605/)
· [LG's AKB76046602 listing](https://www.lg.com/ca_en/care-accessories/tvs/remote-controller/akb76046602/)

The tested `AKB76046605` has **MOVIES** in the Sling TV button position.
The [MR25GA in the remote catalogue](../remotes.md#mr25ga) sent `IR_KEY_RAKUTENTV`
from that position.

On the same TV, **Right** on either unpaired remote reached `LGE RCU` as
keycode `106`. Two presses each of **Mic** and **Alexa** on the unpaired
MR24N produced no key events on the remote input devices. The same held for
**AI**, **Alexa** and **?** on the unpaired MR25GA. With the MR25GA paired,
**?** reached `event2` as `1124`. Covering the IR emitter stopped **Right**
from the unpaired MR24N. With the same cover in place on the paired MR25GA,
**AI** and **Alexa** still reached `event2` as `428`.

### Pointer movement with Wheel (OK) held

Both remotes sent the same Wheel (OK) marker, `0x8044`. The MR24N kept flag
`1` while held. In one trace, all 364 reports went to MotionEngine and webOS
emitted 466 X/Y events on `event2`. The MR25GA switched to flag `2`. Its
reports still contained changing sensor bytes, but `lginput2` decoded 359
reports as button-only and forwarded zero motion samples. X/Y events resumed
on release when the flag returned to `1`.

`com.webos.service.mrcu/cursor/setSlideMode` accepted `all` and passed
suppression mode `0` to MotionEngine. The cursor still froze during the hold
because `interpret_ble_motion_packet` selects the button-only path before
MotionEngine receives any samples. The decoder is native ARM code in
`/usr/sbin/lginput2` on the read-only `/usr` overlay. The binary calls it
directly, so `LD_PRELOAD` cannot intercept that call by symbol name.

### Firmware selection and comparison

Both remotes reported `23.51(H).02.1.0.192.7.1.0.62.1` while connected over
Bluetooth. The MR25GA's live `getDeviceInfo` showed an all-zero `fwVer`
while idle, then the saved version after waking. The live reply formats the
revision `02` as `2`.

The `lginput2` executable code and `.rodata` matched between the extracted
33.31.68 firmware and the installed 33.31.69 firmware. The newer 43.21.96
(webOS 11.2.0) binary retains the flag `1` motion and flag `2` button-only
paths. In both extracted builds, `F9 01` activates motion reporting. The
inspected pairing and setup paths request firmware and calibration data.
The effect of sending `F9 01` during an OK hold remains untested.

Firmware builds 33.31.69 and 33.31.68 shipped the same 28 MR25-family images
under `/usr/share/mrcu`. Build 43.21.96 kept 27 and replaced
`rtl8762ekAPP_mr25_24.209.03.bin` with revision `24.209.02`. `lginput2`
selects a family using the reported version bytes. The tested MR25GA's
`23.51(H).02` gives major `23` and zone `81` (`0x51`), so its lookup prefix
is `rtl8762ekAPP_mr24_23.81.`. Neither 33.31.69 nor 43.21.96 has a matching
image.
The normal Bluetooth updater checks battery level and requires a strictly
higher revision within the same family, so a remote already on `24.209.03`
would skip the bundled `24.209.02`.

## The ?, 123 and Home Hub buttons in the key filters (C5, webOS 10.3.0)

On an OLED48C56LB (webOS 10.3.0) with an MR25GA, LG's `appLaunch.js` in
`/usr/lib/qt5/qml/KeyFilters/` names the ? button as `WebOS.Key_webOS_Multikey`: a press calls
`launchAccessibility`, and a 2 s hold, timed by `longPressTimer`, `launchAccessibilityOverlay`,
unless `settingsService.disableAccessibilityLaunch`. The key reaches Linux as code 1124,
`IR_KEY_MULTIKEY`. The Home Hub button (`IR_KEY_INPUT_HUB`, Linux code 1023) reaches the filters
as `Qt.Key_Video` (`0x010000f3` in `/usr/share/X11/xkb/keycodes/lg`): `appLaunch.js` launches
`inputHubAction.appId` with the last input (`applicationManager.checkLaunch`), passing the key on
where that app is already full screen, or, where `inputHubAction.action` is `showInputPicker`,
shows `com.webos.app.quickinputpicker`.

The 123 button reaches the filters as `WebOS.Key_webOS_ScreenRemote` (Qt `0x01200032`; Linux
code 994, `IR_KEY_SCREEN_REMOTE`). `appLaunch.js` sends it on to YouTube's window, leaves it to a
foreground app whose info has `handleScreenRemoteKey` (the web browser shows its own menu) and to
the screen saver, opens `com.webos.app.multiviewsettings` in multi-view, and otherwise asks
`systemUIManager/launch` for `com.webos.app.screenremote`: LG's on-screen remote, here a list of
the user manual, Sport, Quick Help and the four colour keys. That id is not an app
(`getAppInfo` refuses it); `systemUi.js` closes it as `screenRemoteView`. Held, the button
toggles audio description, `AD/SAP` printed under it.

## Buttons a Magic Remote times itself (MR22N on a C2, webOS 9.2.2)

`lginput2` logs each press as `NL_BUTTON_CLICK` with a `button_type`. For some
buttons a hold is a key of its own, sent once the remote has been held long
enough, with no event of the button's own key before or after:

| Button | Pressed | Held |
| --- | --- | --- |
| Guide | `KEY_GUIDE` | `KEY_LIST`: opened `com.webos.app.livemenu` |
| Settings | `KEY_SETTINGS` | `KEY_ADVANCE_SETTING`: opened `com.palm.app.settings` |

`KEY_ADVANCE_SETTING` is `Qt.Key_Option` (1030, Linux 1022) in the xkb table,
and LG's `appLaunch.js` opens `livemenu` for `Key_webOS_ProgramList` (795,
Linux 787). A press written to `LGE RCU` and kept down does not show this, as
it skips the remote. `lginput2` names a table of long keys that varies by
country (Guide in Europe, Green and Yellow in Japan), but
`com.webos.service.mrcu/getLongpressKeyInfo` answered "No Info". Input was not
tried: `KEY_INPUTHUB` (`Qt.Key_Video`) is in the same list of names.

An MR21N on a C1 (webOS 6.5.3), whose button has List printed on it and Guide in
grey beside it, sends `KEY_LIST` pressed and `KEY_GUIDE` held. Its Input, held,
sends only `KEY_INPUTHUB`, the Home Hub key, though it has no such button, and its
Settings only `KEY_ADVANCE_SETTING`.

## Which Magic Remote model the TV knows (C5, webOS 10.3.0)

On an OLED48C56LB (webOS 10.3.0, firmware 33.30.80) with an MR25GA, by its label, the remote's
model is in every place that keeps its Bluetooth name: `bluetooth2/device/getStatus` lists it as
`LGE MR25GA` (`typeOfDevice` `ble`), `mrcu1.info` has `Name = LGE MR25GA` with `fwVer`, the
first line of `mrcu_info` beside it is `LGE MR25GA`, `pairing_history` there logs
`MR25GA <firmware> PAIR_OK(KEY_OK)` among other Bluetooth devices' events, and lginput2's
`NL_BUTTON_CLICK` lines in `/var/log/messages` carry `"remote_type":"LGE MR25GA"`. The input
devices carry no model: `LGE M-RCU - Builtin [0]` to `[2]`, vendor and product 0.
`mrcu/getDeviceInfo` with `MagicRemote_1` gives the slot, the address and, while the remote is
awake, its firmware, but no name. The name is the remote's own; nothing checks it against the
hardware.

## MR25GA battery (C5, webOS 11.2)

OLED77C5PUA.DUSQLJR, firmware 43.21.31, read on 3 November 2026:
`getDeviceInfo` with `deviceName: "MagicRemote_1"` returned `batteryLevel: "-"`
and a zero address while asleep, then `batteryLevel: "MID"` and the paired
address while awake. `lowStrength: false` is signal strength, not charge, and
the pairing file's `52(M) 35(L)` is the remote model's thresholds.

On the awake LGE MR25GA, bluetooth2 `gatt/connect` returned a `clientId`.
After `gatt/discoverServices`, `gatt/getServices` listed service `180f` with
characteristic `2a19` (`read: true, notify: true`), and
`gatt/readCharacteristicValue` with that `clientId` returned `bytes: [46]`
(and `[42]` on a later read). After `gatt/disconnect`, `gatt/getStatus`
reported `connected: false` and `discoveringServices: false`, while LG's
remote service still reported `connected: true`.

On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96) with an LGE MR24N
(firmware `23.52(H).04.1.0.192.7.1.0.62.1`), read on 25 December 2026:
`getDeviceInfo` answered `batteryLevel: "HIGH"` while awake, and GATT `180f` /
`2a19` returned `bytes: [63]`, followed by `gatt/disconnect` (`returnValue:
true`) and `gatt/getStatus` `connected: false`. Across repeated reads and
standby/wake cycles (both manual and via Glasshouse's `remotebattery`), the
pointer and all buttons kept working normally, so webOS 11 now reads the exact
percentage over GATT and falls back to `getDeviceInfo`'s coarse step if GATT
fails.

## The microphone and Google Assistant on the evdev device (C2, webOS 9.2.2)

Read on 28 October 2026 for #1088, with an MR22 Magic Remote. Both buttons
arrive on the remote's own input device (`LGE M-RCU - Builtin [0]`) as key
codes 428 (the microphone) and 1117 (Google Assistant), LG's xkb codes 436 and
1125 less 8, while `lginput2` logs `KEY_VOICE` and `KEY_GOOGLEVOICE`. A C9 on
webOS 4.10.2 reports 428 for the microphone too. With either set in Remote keys,
the compositor's filter keeps the press from LG and the device still delivers it.

## Typing into apps that ignore LG's input method (55UM7290PTD, webOS 4.10.2, Glasshouse 0.132.0)

The dashboard's keyboard box types through `com.webos.service.ime`
(`insertText`, `deleteCharacters`, `sendEnterKey`), which only reaches LG's own
text fields. `ime/registerRemoteKeyboard` with `{"subscribe":true}` answers at
once with `currentWidget`; on a screen with no LG field it was
`{"currentWidget":{"focus":false}}`. The answer on a focused LG field was not
read on this TV.

- **Native apps (Nuvio Legacy 2.0.8, SDL).** `networkinput/test/sendKeyCode`
  with Linux evdev codes typed letters, space and backspace into its search
  (`KEY_B` 48, `KEY_H` 35, `KEY_I` 23, `KEY_SPACE` 57, `KEY_M` 50,
  `KEY_BACKSPACE` 14). The call takes one code and no modifier, so there is no
  shift. Digits and unshifted punctuation were not tried. Nuvio treats `s`
  as a shortcut for its Saved panel even while its search has focus, so `s`
  cannot be typed this way; pressing OK on its search box opens LG's keyboard,
  where the input method types everything. Back to back, a letter was
  sometimes lost, so the keys go about 60 ms apart.
- **YouTube (`youtube.leanback.v4`), a web app.** IME, `sendKeyCode`, writes to
  the remote's evdev node and a uinput keyboard did nothing in its own
  on-screen-keyboard search. The web app debugger on 127.0.0.1:9998 lists its
  page in `/json` as type `page`, title "YouTube on TV", URL
  `https://www.youtube.com/tv?...`. Chrome DevTools Protocol over the page's
  `webSocketDebuggerUrl`, `Input.dispatchKeyEvent` with `{type: "keyDown",
  key: "a", code: "KeyA", text: "a", unmodifiedText: "a",
  windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65}` then the same as
  `keyUp`, typed "a" into the search. Sent back to back, the results matched the
  query but the box showed some letters missing; about 60 ms between keys
  keeps them. Backspace (`rawKeyDown`, code 8) deletes, and on an empty box it
  acts as Back. Chromium is 53 (WebKit 537.36), protocol
  1.1. `devtools.js` only drops port 9998 for traffic that is not on loopback,
  so this is not affected by closing the debugger to the network.

Glasshouse picks between these by the app in front; docs/IMPLEMENTATION.md has
the order.

## Streaming buttons with the screen off open LG's apps (OLED48C56LB, webOS 10.3.0)

With the screen off (`tvpowerd`: `Screen Off`, from `power/turnOffScreen`) a press of
a streaming button never reaches the JavaScript key filter. About 200 to 260 ms
after the press sam logs `NL_APP_LAUNCH_BEGIN` for the button's app, with
`caller_id: com.webos.platformstarfish` and `mode: hotKey`, in the same millisecond
as `tvpowerd` moves `Screen Off` to `Active`. A launch from the filter has
`com.webos.surfacemanager` as its caller. Netflix (`netflix`), Prime Video
(`amazon`), Disney+ (`com.disney.disneyplus-prod`), LG Channels
(`com.webos.app.lgchannels`) and Rakuten TV (`ui30`) all did it, with Glasshouse
holding the key as Nothing or as Screen off; with the screen on the same keys
opened nothing. The Alexa button (`KEY_ALEXAVOICE`) only woke the screen.

The apps are the ones in the settings service's `other.mapping_info`, LG's list of
streaming buttons (35 entries on this TV, each `{ name: { app_id, launch_param,
isActive } }`; the list webOS 11's key filters read). With the `lgchannels` entry
set to `isActive: false` (the rest of the list as it was), the press of LG
Channels with the screen off woke the TV and opened nothing, and no toast window
opened; with the entry as LG has it, the same press opened LG Channels five times
out of five. LG did not write the list back while the screen was off or when it
woke.

### The TV button of a standard remote

On a 32LM637BPLA the button marked TV, beside Netflix and Prime Video, sends Linux
1116 (#1471). LG's key table on an OLED42C24LA (webOS 9.2.2) has that as 1124,
`IR_KEY_NEW`, `Key_webOS_New`. The same TV's `appLaunch.js` handles it as a streaming
button, and `other.mapping_info` has an entry for it, `new`, which opens
`com.webos.app.lgchannels` and is active. `IR_KEY_TV` (385, `Key_webOS_InputTV`) is
another button, so setting that one does not change this one. A 55UT7570PUB
(webOS 10.2.1) with an AKB76040302 behaves the same way
(rorygallagher2024/glasshouse-android#36), its code not read.

## Drawing in the compositor from a key filter (C5, webOS 10.3.0)

A JavaScript key filter is loaded by `controllers/base/StarfishKeyFilterLoader.qml`
into `StarfishKeyFilterShell.js` with `Qt.include`, and is handed only wrapper
objects (`volume`, `overlayView` and the rest hold selected properties and bound
functions, never a view). The compositor's views are still reachable by name:
`views` is a property of the `StarfishKeyFilter.qml` item, the loader is made in
that file's context, and QML name lookup walks up to it. `views.starfishVolume`
is LG's volume view (`StarfishVolumeView.qml`), made once with
`StarfishViewsRoot.qml` and only shown and hidden; its `parent` is the layer the
system UI views share. `Qt.createQmlObject(qml, views.starfishVolume.parent)`
from the filter puts an item there, drawn over apps and video like the volume
bar, with no app window or launch (no `NL_APP_LAUNCH_BEGIN` or `NL_VSC` in
`/var/log/messages`). The item outlives the filter: configd handing the
compositor a new chain destroys the loader, not what it made.

## Native key filters (C5, webOS 11.2.0)

- **No JavaScript filters.** `surface-manager` runs on Weston
  (`/usr/share/weston/weston.ini` loads `starfish-keyfilters.so`), and the
  filter chain is `com.webos.surfacemanager.keyFiltersCpp`: `{ file, handler }`
  pairs naming `/usr/lib/libpreProcess.so`, `libsystemUI.so` and
  `libappLaunch.so`. `/usr/lib/qt5/qml/KeyFilters/` does not exist, though
  `com.webos.surfacemanager.keyFilters` still names its files.
- **Streaming buttons come from `other.mapping_info`.** `handleCPHotkeys` reads
  the settings service's `other.mapping_info` (37 entries, Netflix to YouTube,
  each `{ app_id, launch_param, isActive }`) at each press; LG's server sends it,
  and `libappLaunch.so` also keeps a copy in the microcontroller's database.
  With `netflix.app_id` changed, the next Netflix press (IR 1045, written to the
  remote's input device as 1037) launched the new app, caller
  `com.webos.starfish.keyfilters`, mode `hotKey`; a real press on an MR25GA did
  the same. With `isActive: false` it launched nothing and showed a toast.
- **Some keys come from `com.webos.keyaction.*`.** `libappLaunch.so` reads
  `tvGuide`, `inputHub`, `voice`, `muteX3`, `sleep`, `aspectRatio`,
  `pictureMode` and `localEnter`, at each press. Guide (IR 370) set to
  `{ action: "launch", id }` launched that app from Home; on HDMI 2 the input
  app took the key and opened its own guide, with or without
  `fgAppIdsForByPass`. Input Hub (IR 1031) followed its value on HDMI 2 too.
  Input (IR 249) opened `com.webos.app.quickinputpicker` and Red (IR 406) did
  nothing new, whatever `inputHub` and `colorRed` held.
- **Keys sent over the network still reach them.** `sendKeyCode` with 362
  (Guide) opened `com.webos.app.livemenu`, launched by
  `com.webos.starfish.keyfilters`. Codes above the remote's own input
  devices' range (Alexa 1086, the ? button 1124, 123 994) reached nothing,
  written to any of them.
- **`lginput2` logs every press by name.** `NL_BUTTON_CLICK` in
  `/var/log/messages` gives `remote_type` and `button_type`. On an MR25GA:
  `KEY_HOMEDASHBOARD` (the house in a circle; opens
  `com.webos.app.homeconnect-overlay` through `keyaction.inputHub`),
  `KEY_MULTIKEY` (?), `KEY_GUIDE`, `KEY_VOICE` (AI), `KEY_HOME`,
  `KEY_SCREEN_REMOTE` (123), `KEY_ALEXAVOICE`, `KEY_NETFLIX`, `KEY_AMAZON`.
  The line comes as the button goes down, not up: with Screen off on the
  Netflix button, 2 presses in 6 on a C5 (webOS 11.2.0) had the screen off
  and back to Active 21 and 92 ms later, a black blink, where the screen
  went off before the button was let go and its release woke the TV (#1143).
- **The ? button is LG's custom button.** A press launches
  `other.customShortPress` (`{ id, type: "app", params }`, LG's default the
  input picker) with mode `customkey`, a hold `other.customLongPress`
  (Accessibility). A change applies at the next press. With `type: "None"` a
  press opened `com.webos.app.accessibility`.
- **AI, Home, 123 and Alexa read no value.** AI goes to
  `com.webos.service.voiceconductor` whatever `keyaction.voice` holds; Home
  launches `com.webos.app.home` from the filter; 123 stays in the compositor
  (`NL_SCREEN_REMOTE_APP_USE`); Alexa is launched by
  `amazon.alexa.adapter.plugin`.
- **The AI button goes to the voice assistant alone.** `voiceconductor` reads
  no value for it: its `voiceframework` settings name none, and
  `keyaction.voice` did not change it. Raw events are not readable: a reader
  on every `/dev/input/event*` that opened saw none of the MR25GA's presses, as
  `lginput2` holds them. `mrcu/getButtonHistory` lists presses but sends no
  updates to a subscriber, and `voiceconductor/getVoiceUiEvents` answers
  `subscribed: false`. With `voiceconductor.service` stopped, presses were
  still logged as `NL_BUTTON_CLICK` and nothing started the service again; an
  app launched from that log line was in front 0.6 to 1 s after the press,
  with nothing of LG's on screen, before and after a switch off and on.
- **The Alexa button goes to Amazon's adapter.** `libappLaunch.so` names
  `amazon.alexa.adapter.plugin` and `cb_launchAlexaHotkey`; the adapter, a
  dynamic service (`Type=dynamic`, run through `jailer`), showed "Amazon Alexa
  est en cours de chargement" 1 to 1.5 s after the press and launched
  `amazon.alexa.view` 2.5 s after it, then the terms, with `voiceconductor`
  stopped as well as running. With the view blocked by
  `blockSystemApp { id, forceBlockSystemApp: false }`, sam logged the launch
  and nothing opened; `getAppInfo` on a blocked app returns `returnValue:
  false`, a second block `errorCode` 1 "already blocked: <id>", and a release
  of an app not blocked `returnValue: true`. The adapter launched the view up
  to 13 s after a press. A C3 (webOS 11.2.0) refused the block outright,
  `errorCode` 1 "exist in listLaunchPoint: amazon.alexa.view": the view has a
  launch point there (`hidden: false`), and sam will not block an app that
  has one (#1498). A G5 (OLED65G55LW, webOS 11.2.0, firmware 43.21.96) gave
  the same answer for a hidden launch point (`hidden: true`); its sam lists
  `amazon.alexa.view` in `DefaultBlockedAppList` in `/etc/palm/sam-conf-tv.json`.
  The same block with `forceBlockSystemApp: true` returned true, `getAppInfo`
  then answered "Invalid appId", and the launch point was gone from
  `listLaunchPoints`. `releaseBlockSystemApp` brought both back, the launch
  point with `hidden: false`; `updateLaunchPoint` with `hidden: true` hid it
  again.
- **Toasts can be refused, not closed.** `notification/closeToast` with a
  toast's id returned true and the toast stayed its 5 s. After
  `notification/disable` (`exceptions` optional), `createToast` was answered
  "Toast is blocked by [<caller>]" and nothing was shown, then or after
  `enable`. A subscriber to `getToastNotification` gets each toast with its
  `sourceId`.
- **`mapping_info` is written back at each switch off and on.** At Active
  Standby, 60 ms after `NL_POWER_STATE`, and twice more on power-on, the
  settings service's subscribers got LG's entries again, from the copy kept
  for the microcontroller (`com.webos.service.lowlevelstorage`, dbid `micom`).
  configd's key actions and the custom button kept their values. Not every
  write is announced: around another switch off and on the list was written
  back nine times, five of them with no message to the subscriber, the last
  60 s after power-on.

## The Guide key's launch, native key filters (OLED48C31LA, webOS 11.2.0, firmware 44.00.92)

- **The key's value is read for `id` and `fgAppIdsForByPass` alone.** With
  `com.webos.keyaction.tvGuide` set to `com.webos.app.livetv` the key opened Live
  TV at once, with no restart of anything. Set to `com.webos.app.home` with
  `params` `{ glasshouse: "guide" }`, or to `com.webos.app.tvhotkey` with
  `params` `{ activateType: "sleep" }` (the form LG's own entries for `sleep`,
  `aspectRatio` and `muteX3` take, whose handlers do read `params`), it opened the
  app and nothing of the parameters reached it.
- **The launch passes a fixed `{}`.** In `libappLaunch.so` (388,132 bytes, 32-bit
  ARM, Thumb-2, run by `surface-manager` as `surface-manager-daemon.service`) the
  Guide branch of `handleHotkeys`, which logs "handle TVGUide", reads `action` and
  `id` from the value kept for `tvGuide` and calls the launcher with the launch
  parameters as a literal `{}`, a string 57 places share, each through a literal
  of its own.
- **An app already in front is not launched again.** The same branch asks
  `isForegroundApp` for the app it opens and ends the key if it is in front, so
  with Glasshouse Home in front the key did nothing at all.
- **Two changes make the key work.** The literal of the Guide branch pointing at
  `{"glasshouse":"guide"}` in padding at the end of `.rodata` instead of `{}`, and
  the `bne` after `isForegroundApp` a `nop`. Glasshouse Home reads the parameter
  from `PalmSystem.launchParams` at a relaunch, closes its player, and opens its
  guide. A change to the file on disk is not needed: the library is read when
  `surface-manager` starts, and a copy bind mounted over it, with the service
  restarted, was in use after, and was gone after a restart of the TV.
- **The rootfs is read only.** `/` is squashfs `ro` and `/usr` an `ro` overlay.
  `mount --bind` of a file over `/usr/lib/libappLaunch.so.1` (a link to
  `libappLaunch.so.1.0.0`) worked, and a second one over the first, while an
  `umount` of the first answered "target is busy".
- **After the restart the screen shows LG's Home first.** Glasshouse Home had the
  place again 33 to 37 s after each of two restarts of the service.

## The Guide key on another build (OLED65C35LA, webOS 11.2.0, firmware 43.21.71)

- **The same code, 0x7c8 on.** `libappLaunch.so` is 392,300 bytes here. The
  `bne` after `isForegroundApp` is at 0x2fa6e and the Guide launch's `{}`
  literal at 0x30264, both with the same bytes as on the C3. `.rodata` ends
  with 11 zero bytes, too few for `{"glasshouse":"guide"}`, so the text is put
  in the 780 zero bytes after `.eh_frame` (0x5d3c8), which the first `PT_LOAD`
  maps with the rest of its last page (r-x up to 0x5e000).
- **An input in front takes the key.** The branch logs "handle TVGUide:
  fullscreen appId, activeFocus, keyfilter, isInput" and, where the app in
  front is an input, hands the key to it: on HDMI 3 `com.webos.app.hdmi3`
  launched `com.webos.app.livemenu`, which opened LG's guide, and the key
  handler launched nothing. The `bne` on `isInput` (0x2fa2c) made a `nop`, the
  key launched Glasshouse Home's guide from HDMI as well.
- **The guide opened only with a starred channel.** Home's guide asked for by
  the key needed a channel in Home's row; with a lineup and no favourite it
  launched Home and stayed on it.
- **The first compositor of a boot crashed as it was restarted.** A
  segmentation fault in `libweston-10.so.0` (`surface-manager`, the boot's pid)
  was in `/var/log/reports/librdx` after the restart that loaded the copy; the
  compositor came back and kept running.

## The Guide key on a C2 (webOS 11.2.0, firmware 11.2.0-3704)

- **The OLED65C35LA's code, 0x13c on.** From a copy of `libappLaunch.so.1`
  an owner shared (#1615), 392,300 bytes, SHA-256 `a4ebfa7d…`. The `bne` after
  `isForegroundApp` is at 0x2fbaa, the `bne` on `isInputAppId` at 0x2fb68 and
  the Guide launch's literal at 0x303a0, read by an `add r1, pc` at 0x2fc82, all
  with the C35's bytes. `.eh_frame` ends at 0x5d538, where the first `PT_LOAD`
  ends too, and the rest of its last page is zeros, so the text goes there.
- **Not yet tried on the TV.** The four changes are the C35's, found by its
  bytes and checked by disassembly, not run.

## The Input key's launch, native key filters (OLED48C31LA, webOS 11.2.0, firmware 44.00.92)

- **The Input key reads no value.** In `libappLaunch.so` its handler
  (`IR_KEY_INPUT_HUB`, then `showInputPicker`, and `IR_FRONTKEY_INPUT_SELECT` for
  the key on the TV) launches `com.webos.app.quickinputpicker` through
  `applicationManager/launch` with a text kept in `.rodata`,
  `{"id": "com.webos.app.quickinputpicker"}`, which only two places in
  `handleHotkeys` use. Nothing in configd or `other.mapping_info` names the key.
- **One text, both launches.** The text replaced, in a copy of the library, by
  `{"id": "com.tvweb.inputbar"}` (shorter, with zeros after it) made the Input key
  open Glasshouse's input bar, with the bar's app installed and nothing else
  changed. The text is 41 bytes with its end, so an id of up to 30 characters
  fits, which takes all but two of the 30 apps and inputs a C5 offers.
- **It is the picker's id, not the key's.** With the text changed the picker also
  opens the bar from the key on the TV and wherever else LG's code opens it, so the
  change is made only while the Input key is set to the bar.

## The Home key's launch, native key filters (OLED48C31LA, webOS 11.2.0, firmware 44.00.92)

- **Settings and category do not choose the app.** `general.defaultApps.home`
  set with `applicationManager/setDefaultApp` to another app was accepted and
  read back, an app declaring `appCategory: ["home"]` was installed, and the
  Home key still opened `com.webos.app.home` each time. sam keeps the default
  apps in the system profile (`OnSystemProfileDefaultAppsChanged`), whose
  `defaultApps.categories.home` is `com.webos.app.home` in
  `/etc/webos-profile/platform/dynamic/senior_normal/profile.json`. A profile of
  its own in that folder (a copy of the folder mounted over it, with
  `debug/rescan` and `enableProfile`, which answered true) was not found by
  `getProfiles` and changed nothing.
- **The id is not in the library.** `libsystemUI.so`'s `handleHomeKeys` calls
  `launchHomeApp`, which builds `{"launchType":"homeKey","activateType":...,
  "category":"home","params":...}` and passes it to the launcher's
  `launchDefaultApp`, slot 0x5c of an object's table. No text there names
  `com.webos.app.home`, and `ls-monitor` on the public bus shows nothing of the
  call.
- **A call that launches by id sits next to it.** The function after
  `launchHomeApp` launches LG's settings for an always-on display, through slot
  0xc0 with an id (`com.palm.app.settings`, 21 characters) and parameters
  (`{"target":"LightingSettings"}`, 29) it builds from literals. With the id and
  parameters made `com.tvweb.homebar` and `{"glasshouse":"bar"}` (their lengths
  set in the code and the literals pointed at padding after `.eh_frame`) and
  `launchHomeApp` made to call it and return, the Home key opened Glasshouse
  Bar from an app, and LG's Home showed when the app closed.
- **With the home app in front the key is not launched.** `handleHomeKeys`
  compares the id of the app in front with the home app's, and where they are
  the same sends the key to that app (LG's Home scrolled to the top) and does
  not call `launchHomeApp`. The branch is a `beq.w` after a `memcmp`, 4 bytes
  that a `nop.w` makes fall through, and then the Home key from LG's Home opens
  the bar too, 57 bytes changed in all. With Glasshouse Home in front the bar's
  own check closes it unseen.
- **The compositor's restart leaves no app.** With Glasshouse Home off nothing
  opens LG's Home after it, and the screen stays black until an app is launched.

## The Home key on another build (OLED65G33LA, webOS 11.2.0, firmware 43.21.71)

- **The same code, laid out differently.** `libsystemUI.so` is 192,228 bytes
  here, SHA-256 `5deaf102…`. The function that launches LG's settings for an
  always-on display is at 0xcdc0, before `launchHomeApp` (0xd594) and not after
  it, so the call that replaces the launch, at 0xd76e, goes backwards. Its jump
  to the end of `launchHomeApp` is as long as on the C3 (0xd772 to 0xd816).
- **The rest is the C3's.** The lengths of the id and the parameters are at
  0xcdee, 0xcdf9 and 0xce26, the literals that point at the text at 0xcf0c, and
  the `beq.w` for the home app in front at 0x193d2. `.eh_frame` ends at 0x2cd60,
  where the first `PT_LOAD` ends, and the rest of its last page is zeros, so the
  text goes at 0x2cd70 and 0x2cd90. 57 bytes change, as on the C3.
- **Run in a CPU emulator.** From the changed place in `launchHomeApp` the code
  called the launcher's slot 0xc0 with `com.tvweb.homebar` and
  `{"glasshouse":"bar"}` and returned with the stack and registers as it found
  them. LG's own function, run the same way, passed `com.palm.app.settings`.
- **An OLED65C45LA has the same file.** On webOS 11.2.0, firmware 43.21.96, its
  `libsystemUI.so.1` has the same SHA-256, `libappLaunch.so.1` is the
  OLED65C35LA's (firmware 43.21.71) and `libpreProcess.so.1` the OLED48C54LA's
  (firmware 43.21.77). The same change, with the text 16 bytes further on, opened
  Glasshouse Bar there from HDMI, from LG's Apps store and from LG's Home, with a
  black screen behind it on LG's Home. Choosing Glasshouse Home again put the
  Home key back. On the same TV and firmware, `libappLaunch.so.1` (`input` for
  Glasshouse Input bar and `guide` for the IPTV guide), `libpreProcess.so.1`
  (`channel` for Ch+/Ch-), and Glasshouse Settings (via a held button) all worked
  over HDMI and inside apps.
- **Settings key in `libappLaunch.so.1` (OLED65C45LA, 43.21.96; same SHA-256 as OLED65C35LA, 43.21.71).** `handleHotkeys` routes short-press Settings (`KEY_MENU` / `0x8b`, `0x2d1da` → `0x2eb56` → `0x2f246`) to `openSettings()` (`0x1273c`), which calls `com.webos.applicationManager/launch` with the fixed 36-byte (`0x24`) literal `{"id":"com.webos.app.quicksettings"}` at `0x4cfe0`. Replacing those 36 bytes with `{"id":      "com.tvweb.settingsbar"}` redirects short-press Settings to Glasshouse Settings with no code edits, while long-press Settings (`KEY_ADVANCE_SETTING`, `0x3fe`, `tbh` at `0x2d108` → `0x2e6b0`) still launches `com.palm.app.settings` (`0x4cfa8`) directly without calling `openSettings()`.
- **The same on an OLED48C31LA (firmware 44.00.92, SHA-256 `6a409d5c...`).** The `{"id":"com.webos.app.quicksettings"}` literal is at `0x4b9b4`, used only by `openSettings()` (`0x12b2c`), and `handleHotkeys` launches `com.palm.app.settings` (`0x4b97c`) itself without calling it.
- **Compositor restart during streaming playback (#2422).** On the same
  OLED65C45LA (43.21.96), restarting `surface-manager-daemon` while a streaming
  app (`ipla`, `connectedSource: "VDEC"` in `videooutput/getStatus`) or
  Glasshouse IPTV was playing left `lgadec` reporting `audio device is not
  opened` (`lgadec_stop` / `lgadec_decoder_close`), causing GStreamer
  (`lgaudiodec` / `lxvideodec`) to abort all subsequent video playback until a
  reboot. Deferring `guidepatch` restarts whenever `videooutput/getStatus`
  reports an active `VDEC` connection avoids this alongside the existing
  `com.webos.app.livetv` check.

## The channel keys, native key filters (OLED48C54LA, webOS 11.2.0, firmware 43.21.77)

- **Volume and channel reach the key filters.** `libsystemUI.so`'s
  `handleSystemKeys` names `KEY_CHANNELUP`, `KEY_CHANNELDOWN` and calls
  `master/volumeUp` itself. Nothing in `com.webos.keyaction.*` names the channel
  keys; `com.webos.keyaction.volume` is `{ action: "ignore" }`.
- **The first filter blocks what the profile lists.** `handleKeyBlockByApp`
  (`libpreProcess.so`, first in `keyFiltersCpp`) asks
  `systemprofile/getProfiles` for `blockedKeys` once, as it loads, and accepts
  every event of a key whose code is in it, after `createToast(0x2b)`, LG's
  "This button is not available" notice. The list is empty on this TV.
- **`blockedKeys` cannot be set from outside.** `profile_generator` reads each
  JSON file in `/var/webos-profile/override/` (`[override_directory] file:`)
  and copies a value it does not know into
  `/var/webos-profile/platform/profile.json` as it is, an array included, but
  recomputes `blockedKeys`, `blockedOrgKeys` and `blockedApps` from the feature
  files in `/etc/webos-profile/platform/configuration/` (`[process] ignore
  feature : blockedKeys`), each a list of key names that `profile_keymap.json`
  turns into codes (`IR_KEY_CH_UP` 402). No feature lists the channel keys, and
  a feature named only in an override is ignored too. `debug/rescan` runs the
  generator again; `getProfiles` returns the new value within a few seconds.
- **Two 11-character names make the list Glasshouse's.** The filter's request
  `{"names":["blockedKeys"]}` (at 0x1533f) and the name it reads in the answer
  (0x152a8, only used there) both made `tvwebBlocks`, an override value, and
  the filter took 402 and 403, nothing of LG's acting on them, Live TV
  included. The toast call (`blx` at 0xb7b8) has no result anyone reads.
- **Only whitelisted log lines reach `/var/log/messages`.** PmLogDaemon passes
  the context and message id pairs in `/etc/PmLogDaemon/whitelist.txt`; even
  `PmLogCtl logkv LSM info ...` with another id is dropped, as are the filters'
  own `[KEY_HANDLER]` lines. `LSM NL_INPUT_KEYFILTER_USE` and `lginput2
  NL_NON_LIST_BUTTON_CLICK` are on it.
- **`lginput2` logs presses, not holds.** It logs each press of a channel key as
  `NL_NON_LIST_BUTTON_CLICK`, quick presses 160 ms apart included, but a key
  held for 3 s logged once and another twice. It holds the remote's
  `/dev/input/event*` devices: reading them gave nothing.
- **The filter sees every event.** Code written into the zeros after
  `.eh_frame` (0x18854 to 0x18a20, mapped executable with the segment's last
  page) and called in place of the toast logged, for a 3 s hold, a press (`ev`
  0), 61 repeats (`ev` 2) 50 ms apart from 0.5 s after it, and the release (`ev`
  1). The compositor ran on it without a restart.
- **A word past `.bss` is free and writable.** The library's `.bss` ends at
  0x1a2b4; the loader zeroes the rest of that page, which the library does not
  use. A repeat counter at 0x1a2c0 let the code log the first repeat and every
  fourth after it: a 2.5 s hold logged 11 repeats, 200 ms apart from 0.5 s.
- **The panel follows OLED Light written every 0.2 s,** read before each write
  or not, and with a key held: five steps of 10 in a second were each seen.
- **After a restart of the compositor nothing is in front** until Home is
  pressed or an app opened: the screen stayed black after one, LG's Home showed
  after another.

## No remote key filters on webOS 3 (60UJ6519-ZA, webOS 3.9.3)

- Neither `/usr/lib/qml/KeyFilters`, `/usr/lib/qt5/qml/KeyFilters` nor any
  `KeyFilters` folder under `/usr/lib/qml` exists, and configd has no
  `com.webos.surfacemanager.keyFilters` (`missingConfigs`, "No Entry Found").
  Every Home press opens LG's ribbon (#1222).
- The remote's Home is `IR_KEY_HOME`, 781 in `/usr/share/X11/xkb/keycodes/lg`
  (773 as an evdev code), which LG maps to `Qt::Key_Super_L`, the key evdev's
  125 (`KEY_LEFTMETA`) also gives. The same table is on webOS 4 and 9.
- On a B8 (webOS 4.4.3), 773 written to the remote's input device
  (`LGE RCU`, `event1`) reaches a reader of that device but opens nothing in
  the compositor; 125 written there opens LG's ribbon.
- Read from the remote, a press opens Glasshouse Home about a second after
  LG's ribbon, which shows each time, Glasshouse Home open or not; its tiles
  were up 3.3 s after the ribbon (0.142.0, #1222).
- `surface-manager` holds `/dev/input/event0` to `event8` open, and
  `/dev/uinput` for writing. The input devices are `CHECK INPUT` (`event0`),
  `LGE RCU` (`event1`), `Bluetooth-manager` (`event2`) and `LGE M-RCU -
  Builtin [0]` (`event3`, also `mouse0` and `js0`, the Magic Remote's pointer).
  `/dev/uinput` is there (`crw-------`, root). Taking Home before the ribbon
  would need `EVIOCGRAB` on these and every other key written back through
  uinput; the TV's Python is a stripped 2.7 with no `fcntl` module, and node
  has no `ioctl`, so it would need a native program.
- The Magic Remote is two devices with the same capabilities, `LGE M-RCU -
  Builtin [0]` and `[1]` (a 60UJ6519-ZA and a 49UJ6200-UA, #1522; a B8 on
  webOS 4.4.3 too). Home Helper's relay holds `[0]` with `EVIOCGRAB` and
  writes every other event into `[1]`, with no `/dev/uinput`: on the
  60UJ6519-ZA, Home then opened Glasshouse Home with no ribbon, and the
  pointer, D-pad and volume kept working (#1222). `native/homerelay` is
  Glasshouse's adaptation of it.
- The standard IR remote (`LGE RCU`, Home = 773) has no sibling of its own, and
  `surface-manager` ignores both `CHECK INPUT` and newly created `/dev/uinput`
  devices. `LGE Simple Premium` (present on both the 60UJ6519-ZA and the
  49UJ6200-UA) is read by `surface-manager` from boot and carries nearly every
  IR key including OK (28), missing 33 keys (mostly teletext/service keys,
  `QMENU` 793, `FLASHBACK` 772 and `PIP` 794). Grabbing `LGE RCU` and writing
  supported events into `LGE Simple Premium` — briefly dropping the grab and
  re-injecting unsupported keys into `LGE RCU` until key-up — lets the IR
  remote open Glasshouse Home without LG's ribbon too (#1222).
- After waking from Quick Start+ suspend on webOS 3.9.3, `homerelay` could hit
  its 2 s keepalive timeout before Node sent the next `P` (`EXIT 20`), leaving
  Home ungrabbed for ~3 s until restarted; detecting a >1 s jump in
  `CLOCK_BOOTTIME` between loop turns grants a 10 s grace window (#1222).
- `/usr/lib/qml` does not exist; `/usr/lib/qt5/qml` has `WebOSCompositor`,
  `FavoriteChannels` (whose `SuperRibbon` names the ribbon) and LG's other QML
  modules.

## Network pointer input (C3, webOS 11.2.0)

Read on 11 November 2026 on an OLED77C3RLA, firmware 43.21.71.
`com.webos.service.networkinput/getPointerInputSocket`, called from the
Glasshouse server, returned `/tmp/netinput.pointer.sock`. Its interface declares
`LENGTH_PREFIX_32`; `InputSocketConnection::handleData` in the 32-bit ARM
`network-input-service` reads a four-byte big-endian payload length, rejects a
payload over 4096 bytes, then hands the bytes to the text-command parser. A move
is `type:move\ndx:N\ndy:N\ndown:0\n\n`, click is `type:click\n\n`, and scroll is
`type:scroll\ndx:N\ndy:N\n\n`. `down:drag` presses while moving and `down:0`
releases.

A batch of two moves followed by a click moved to YouTube's Play button and
started playback. Screen captures often omitted the pointer even when it was
visible on the TV, so a missing cursor in a capture is not evidence that no move
occurred. A direct write to `/dev/uinput` created a kernel input device, but was
not needed and was removed.

The same `/tmp/netinput.pointer.sock` Unix socket was subsequently observed working on a B8 (webOS 4.4.3) and a C2 (webOS 9.2.2).

## The channel keys reach the JavaScript key filter (OLED48C56LB, webOS 10.3.0)

On an OLED48C56LB (webOS 10.3.0, firmware 33.30.80), `appLaunch.js` and
`systemUi.js` name `WebOS.Key_webOS_ChannelUp` and `WebOS.Key_webOS_ChannelDown`,
so Glasshouse offers the channel keys on webOS 10 and below: a key that is set is
accepted by the filter, so LG's channel change no longer happens for it. On webOS
11 the filters no longer carry them (see the OLED48C54LA section above); they are
offered through `lib/guidepatch` instead.

On a B8 (OLED65B8SLC, webOS 4.4.3), no filter names a channel key (only
`Key_webOS_ChannelDash`), but the WebOS module
`/usr/lib/qt5/qml/WebOS/Global/libwebosglobalplugin.so` defines
`Key_webOS_ChannelUp` and `Key_webOS_ChannelDown`, so Glasshouse's own filter
can name them. With CH+ set to open the browser, a CH+ press written to the
remote's input device (`LGE RCU`, event1) brought the browser to the front over
HDMI 2; set back to As LG has it, the same press left HDMI 2 in front.

## A USB keyboard's F-keys (43UR78006LK, webOS 10.3.2)

The F-keys reach the key filter as Qt's own keys, `Qt.Key_F1` to
`Qt.Key_F12`: on this compact keyboard with Fn held, as a full-size keyboard's
top row sends them on its own. LG's `systemUi.js` answers eight of them in
`handleKeyboardKeys`, before any other handler:

- `Qt.Key_Escape`, `Qt.Key_F2`, `Qt.Key_F4` and `Qt.Key_F5` are mapped to
  native keys: Back, `WebOS.Key_webOS_InputSource` (the inputs panel), Meta with
  the Home scan code, and `WebOS.Key_webOS_Settings` (quick settings).
- `Qt.Key_F7` launches `com.webos.app.lgchannels`.
- `Qt.Key_F10` mutes, and a press or release of `Qt.Key_F11` and `Qt.Key_F12`
  turns the volume down or up.

F1, F3, F6, F8 and F9 have no case there. A filter placed first in
`com.webos.surfacemanager.keyFilters` therefore takes its own keys before LG
does, and a key it has no setting for returns `KeyPolicy.NextPolicy`, so LG's
handling still happens: a filter that sets F1 leaves Fn+F5 opening quick
settings.

On this compact keyboard, the top row without Fn is not these keys. It sends
browser and media codes, which the TV renames before the filter sees them: a bare F1 arrived at
the filter as `WebOS.Key_webOS_CursorHide`.

Ctrl chords do not reach the filter as chords. Measured on the same TV, Ctrl+F6
arrives as Meta followed by the letter D, and Ctrl+F5 as a single code of its
own, so the F-key is never there to take.

## Color-key observation on a C3 with webOS 11.2

An OLED65C31LA on webOS 11.2.0, firmware 43.21.71, reports physical Red, Green, Yellow and Blue presses to Glasshouse’s existing remote-button worker as Linux codes 398, 399, 400 and 401. `inputcommon` can repeat a press later as Qt codes 18874385–18874388; Red was observed again 685 ms after the physical event. A launch shortcut uses only the physical event so a delayed copy cannot reselect a previous input. Local shortcuts from those four events to HDMI 1–4 were confirmed with the physical remote. Reading the event does not consume it or suppress an app’s own use of the color key.

## The input banner holds the remote's keys (C6, webOS 11.1)

On an OLED77C64LA (webOS 11.1, firmware 43.11.77) with a Formuler Z11 Pro Max on HDMI 1, switching to the input showed LG's banner "HDMI 1 / Formuler Z11 P" and the remote did not reach the box until it went.

- **What `/var/log/cecmessages` showed:** the TV's Set Stream Path and the box's Active Source (`RX4F821000`) within a second of the switch, then no `<User Control Pressed>` (`TX0444..`) until about 5 s later, though keys were pressed throughout. From then on each press went out at once. The same held switching from Glasshouse Home and from LG's input picker.
- **Why:** `com.webos.app.inputcommon` (which every `com.webos.app.hdmiN` runs) hands a key to its SIMPLINK handler only when `inputEventHandler.simplinkEnabled && !isFocusableViewExist` (`UserInterfaceLayer/Containers/InputEventLayer.qml`), and the input banner is a focusable view. `Interfaces/Banner/BannerInterfaces.qml` hides it after `hideTimer`: 5 s for the launching banner, 10 s with audio guidance. No setting turns it off; `bannerPosition` only moves it. It is skipped only for an App View guest (`isAppViewLaunching`).
- **What closes it:** network input's `sendKeyCode` with 412 (LG's Back) 2 s after the launch closed the banner and the remote worked on the box at once. The same 412 with no banner up went to the box as one step back. Evdev's 158 did not close it.
- **Logs:** the app's own lines (`I_UICTRL`, `FR01_2_INBA_SHOW_LAUNCH`) were not written to `/var/log/messages` though its PmLog context was at info, and the TV has no journal, so when the banner goes cannot be read.
- **CRIU snapshot vs. lazy QML (C2, webOS 9.2.2):** `sam` snapshots `com.webos.app.inputcommon` in `/tmp/checkpoint/com.webos.app.inputcommon` after `InterfaceLayer.qml` (`InputBannerController.qml`) and `BannerMainView.qml` have already been parsed, so restarting an input process restores those files from the memory checkpoint rather than disk. `UserInterfaceLayer/Containers/MainViewLayer/InputBanner/InputBanner.qml` (like `Screensaver.qml` and `BannerListView.qml`) is absent from the checkpoint and loaded lazily after restore, so bind-mounting `InputBanner.qml` takes effect immediately on input restart without touching the checkpoint.
- **Capture:** `com.webos.service.capture/executeOneShot` on this TV included the HDMI picture under the banner, where webOS 5 and later had captured black on other TVs.

## The pointer, input splashes and the volume bar's colour (C2, webOS 9.2.2; B8, webOS 4.4.3)

Read on 6 December 2026 on an OLED42C24LA and an OLED65B8SLC.

**The pointer.** Both keep the same four settings in the settings service's
`option` category: `pointerSpeed` (slow, normal, fast), `pointerSize` (small,
medium, large), `pointerShape` (a to d) and `pointerAlignment` (on, off). LG's
Settings app (`com.palm.app.settings`) reads only speed and size; shape and
alignment are in no menu. The C2 also has `cursorAutoRemover` (`on`) in
`other`, which the B8 lacks. The cursor is drawn on a hardware plane by LG's
input manager, `libim`, which `lginput2` and the compositor's platform plugin
both load, from PNGs in `/usr/share/im/`: `cursorTypeAsz{S,M,L}stN.png` for
the three sizes (60 x 85 for medium), with pressed and animation frames and H,
Q and T turns of each (the B8 has the turns for medium only). An app's own
cursor goes through `IM_SetCustomCursor`, which writes `/tmp/customCursor.png`.
The cursor is never in a screen capture, even while it moves on screen
through `/tmp/netinput.pointer.sock`, and a change of size logs nothing.

`PalmSystem.setCursor` sets one cursor for the whole TV, not for the page that
calls it (B8, 27 December 2026). A page under another window still gets
`cursorStateChange`, so one that answers with `setCursor('blank')` hides the
pointer on the window above: TV & Radio did, 50 ms after Glasshouse Bar opened
over it. When a window opens the TV itself hides the pointer for a moment
(key 1537), and shows it again (key 1536) within about 40 ms if the remote is
moving. The C2 does the same.

**Splashes on switching inputs.** sam sends a `splash` life event with
`showSplash: true` and the app's `splashBackground` (`HDMI-N_splash.png`) only
when an input app starts cold; switching to one already running sends none,
and it is in front in about 0.1 s. A cold start is one after a boot, after
`closeByAppId`, or after the input app restarts. On the C2 no splash is
drawn: captures from 60 ms after the launch showed LG's No Signal screen.
On the B8 the compositor (`qrc:///YSM`, `ImageSplash.qml`) shows it as
`com.webos.app.splash`: in `/var/log/messages`, it was visible 0.09 s after
the launch, HDMI 1's surface went full screen at 0.44 s, and the splash went
at 0.79 s, so it held the picture back by about 0.35 s. On webOS 9 the splash
is `views/StarfishImageSplash.qml`, opened from `StarfishViewStateController.qml`;
`open` skips it when `Settings.local.imageSplash.disabled` is set, where the
default settings spell the key `disable`.

**The B8's pink volume bar.** On webOS 4 the compositor's QML is compiled
into `surface-manager-starfish`; its volume bar fills with
`colorToRgbString(defaultFocusColor)`, which the style module
`/usr/lib/qt5/qml/SystemUIAssets/StyleYSM.qml` sets to `#cf0652`. LG ships a
second style, `StyleYSMBlueGray.qml` (`#68819b`), loaded when configd's
`tv.model.supportBNO` is true; many of LG's apps read that key too. A key
filter's `init()` there has only `lunaCall`, `genericTimer`, `configdService`
(a QtObject with no parent) and `Qt` in scope, with no `views` or style, so
the colour cannot be changed from a filter. On the C2 the bar is drawn from
images (`vol_gage.png` is `#E6E6E6`), so it is not pink.

## A key filter's XMLHttpRequest is never answered (B8, webOS 4.4.3)

Read on an OLED65B8SLC (webOS 4.4.3, firmware 05.50.70) with a probe filter
first in `com.webos.surfacemanager.keyFilters`. An `XMLHttpRequest` made in
the filter, from `init()`, a key handler or a `genericTimer` callback, reaches
the server: GET and POST to `127.0.0.1` both arrive with their bodies. Its
`onreadystatechange` never runs, for any request, so the filter never learns
what the server answered. `lunaCall.send` cancels its request and never calls
back on this firmware (#1815), so the filter has no way to read a value it
asks for; `lunaCall.subscribe` does call back, but not where the service has no
such method: a subscription to `com.webos.media/getForegroundAppInfo` was silent.

- In `init()` the filter's scope holds only `lunaCall`, `genericTimer`,
  `configdService` and `Qt`. In a key handler `applicationManager` is there
  too. `views` and `properties` are never there, so the compositor's volume
  view cannot be reached and nothing can be drawn in the compositor.
- `genericTimer.set(ms, fn)` returns an id and fires, from `init()` and from a
  key handler; a bad interval returns -1.
- A held colour key (Green) sends one press and one
  release, with no auto-repeat; a tap's release follows its press by about
  12 ms.

So on webOS 4 a Brightness key is held by the server. The filter sends the
press and the release without waiting for an answer
(`/api/remotekeys/brightness/hold`), and the server writes each step, repeats
it while the key is held and opens the level bar's app. On webOS 5 to 10 the
filter keeps doing this itself.

## The remote's microphone on webOS 11 (C6, webOS 11.1, MR26GC)

Measured on 12 December 2026 on an OLED77C64LA with an LGE MR26GC Magic Remote, LG's voice assistants (ThinQ and Alexa) not activated.

- The AI button reaches the remote's input device (`LGE M-RCU - Builtin [0]`, event2) as code 428, going down and up, as the microphone button did on a C9; a hold of nearly 5 s gave one down and one up. Pressed over Glasshouse Home, it did nothing on screen.
- `com.webos.service.voiceinput` runs (`voiceinput.service` active, `voiceconductor.service` inactive). `startStreaming` with `{"deviceType":"remote","subscribe":true}`, as webOS 9 takes it, answers `errorCode` 10000, "unknown error"; so does `stopStreaming` with `deviceType`. `getDevices` lists the remote as `{"deviceType":"remote","id":"remote1","key":"<its Bluetooth address>","deviceName":"LGE MR26GC"}`, and `startStreaming` with `{"id":"remote1","subscribe":true}`, or `deviceType` with that `key`, answers `socketPath` `/var/voiceinput/voiceinput_remote1.soc` and `state` `voice start`. `deviceType` with `id`, or `deviceId`, answers 1000 "invalid key value".
- The socket carries 16 kHz, 16-bit mono PCM: 3.7 s in 4 s while the button was held, speech peaking at about half of full scale.
- `setting/getActivation` answers `activationState: false` and `micSwitchStatus: "high"`; the stream opens all the same.
- `tv.sh capture` over HDMI 1 captured the HDMI picture, not black.
- An overlay web app takes the remote's keys while it is up: Back pressed in YouTube with an overlay up reached the overlay, and YouTube saw nothing.
- A Sonos Beam on eARC reports the TV's mute in its `<Report Audio Status>`: muted from the dashboard it sent `RX507A8A` (the top bit set, level 10), and `RX507A0A` once unmuted.

Reported from a 75QNED85TUA on webOS 11.2.0 with an MR24 remote (#2675): the
10 seconds one stream may last are counted from when the microphone was turned
on, not from each `startStreaming`. A press within them is given the stream
already running, so its `voice stop` with the reason `timeout occurs` can come
a fraction of a second into that press. A stop and a start after it turn the
microphone on again, with a new 10 seconds.

## The remote's microphone on webOS 5 (CX, webOS 5.6.2)

Measured on an OLED55CX5LB (webOS 5.6.2, firmware 04.64.00, LGE MR20) with
`com.webos.service.voiceinput` running.

- `startStreaming` with `{"deviceType":"remote","subscribe":true}` answers
  `errorCode` 2000, "fail to find voice device", while the remote has slept.
  Asked again as the button is held, it opened about half a second after the
  press and gave a `socketPath` with 16 kHz mono PCM.
- `stopStreaming` only accepts the luna service name that called
  `startStreaming`. From another luna-send process it answers `errorCode` 4000,
  "permission fail", and the remote's microphone light stays on until LG's own
  stop. `deviceType`, `id`, `key` and extra fields make no difference; without
  a device field it answers 1000, "invalid key value". `-a` sets the message's
  app id, not the sender's service name.
- luna-send registers as `com.webos.lunasend-<pid>` by default, a new name in
  each process. `-m com.webos.lunasend-havoice` registers a fixed name that is
  allowed to call voiceinput's private API; start and stop both using it made
  `stopStreaming` answer true and the light went out on release.

## The speech output (QNED85, webOS 11.2)

Measured on 24 December 2026 on a 75QNED85TUA (webOS 11.2.0), sound out over HDMI ARC (`external_arc`).

- PulseAudio (`--system`) has `ptts` as a `module-alsa-sink` of its own, beside `pcm_output`; the other `p*` sinks are null sinks. `/usr/bin/mpg123` (with a `pulse` output), `paplay`, `pactl` and GStreamer are installed.
- An MP3 from Home Assistant's Piper (MPEG 2 layer III, 22.05 kHz mono) played with `mpg123 -q -o pulse -a ptts` was heard over Home and over YouTube at the TV's volume, through the ARC soundbar. YouTube's sound, which does not go through PulseAudio, kept playing and was lowered a little under it, enough for the speech to be clear over a loud part.
- An OLED65B8SLC (webOS 4.4.3) has the `ptts` sink and `paplay` but no `mpg123`, so it is sent a WAV for a reply. Home Assistant's `POST /api/tts_get_url` with `preferred_format` `wav` and `preferred_sample_bytes` 2 gave a 16-bit one, its sizes left at `0xFFFFFFFF`, which `paplay` played in full there and on an OLED42C24LA (webOS 9.2.2): recorded from the sink, it matched the file (2 January 2027). `paplay --device=ptts` plays 16-bit WAV and FLAC on it, over internet radio (2 January 2027). The null sinks such as `peffects` are heard there too, so they are no silent way to test. Its libsndfile lists no MP3. On both, `paplay` and `pactl` are in the same system package, `pulseaudio-misc`, so a TV with one should have the other. An OLED42C24LA (webOS 9.2.2) plays the 16-bit files exactly, recorded from `ptts.monitor` with `parec --latency-msec=40`. A 24-bit FLAC gives white noise instead, with no error: heard on the OLED65B8SLC, and recorded on the OLED42C24LA as a full-volume burst of 0.12 s, where the sound should last 2 s.
- `com.webos.service.tts`, LG's own engine (Cerence Vocalizer, en-US among its languages), has `speak`, `stop`, `pause` and `getAvailableLanguages`; with Audio Guidance off, `getStatus` answered 8001 "Service is not ready".
- The TV is a Cast receiver (8008, 8009) and an AirPlay target (7000).

A webOS 6.5.3 TV has the same `ptts` sink and `mpg123` (1.25.10). A 1.4 s MP3
played there with the command above was heard over iPlayer, sound out over
`external_arc`, and iPlayer stayed in front.

## Voice control services and dynamic helpers (C2, webOS 9.2.2)

Observed on an OLED42C24LA (webOS 9.2.2) when adding the Voice Control & Microphone
switch (#1797):

- Three `Type=static` Luna services run as standalone systemd units with no reverse
  dependencies beyond `webos-cbd.target` and `webos-mbd.target`:
  `voiceinput.service` (1.2 MB), `voiceconductor.service` (3.6 MB) and
  `com.webos.service.microphone.service` (0.5 MB; 2024 LG header, absent on older
  webOS versions). None of these units exist on a B8 (webOS 4.4.3).
- While running, the voice stack also launches `Type=dynamic` helper daemons under
  `ls-hubd`: `voiceinput_sound` (5.5 MB RSS), `voiceinput_preprocessor` (6.0 MB),
  `voiceinput_hidraw` (4.6 MB, holding `/dev/hidraw0` open) and `voiceclick`
  (8.4 MB), plus `voiceinput_network` when used.
- Masking and stopping only the three systemd units mid-session leaves those dynamic
  helpers running until reboot. Sending `SIGTERM` to them after masking the three
  units stops them cleanly and nothing else on the TV respawns them; unmasking and
  starting the three units restores them cleanly.

### Wake-word listeners (C4, webOS 10.3.1)

On an OLED77C46LA (webOS 10.3.1, firmware 33.31.68) with the three units masked,
`voiceinput_sound` came back within seconds of each stop. Its parent was `ls-hubd`:
`trigger_alexa` and `trigger_thinq` (`com.webos.service.trigger.alexa` and
`.thinq`, `Type=dynamic`, about 4 MB RSS each) were running and call
`com.webos.service.voiceinput.sound`. None of them had a capture device in
`/dev/snd` open. The hub starts dynamic services through `/usr/bin/run-service`
(`LauncherExePath` in `/etc/luna-service2/ls-hubd.conf`), which refuses any name in
`/var/preferences/servicemanager/blocked-services.json`. With both listeners on
that list and the three programs stopped, none of the voice programs was started
again in five minutes. `nlpmanager`, the search back end Glasshouse Home's search
uses, kept running.

With the three units stopped and started again mid-session, each press of the
microphone button showed "Audio processing is unstable" until a reboot, with the
listeners left running or not. `voiceinput` started again did not call its audio
helpers (`voiceinput_sound`, `voiceinput_preprocessor`, `voiceinput_hidraw`,
`Type=dynamic`), and none was running. A call to each, even to a method it does
not have, had the hub start them, and the next press worked. The same was seen
on a C2 (webOS 9.2.2), where all three answer `getDevices`. Ending LG's voice
app (`com.webos.app.voice`), which logged `interactor/register` `ServiceDown`
when `voiceconductor` stopped, did not help on its own.

## Magic Remote wheel on Glasshouse Home (B8, webOS 4.4.3)

On an OLED65B8SLC with the pointer off, the Magic Remote sent 237
`REL_WHEEL` events on `/dev/input/event3` while capture listeners on the
page's window counted zero `wheel` and zero `mousewheel` events. With the
pointer enabled and visible, the page handled 340 `wheel` events
(`deltaY` ±53, `wheelDelta` ∓120). A notch moved the highlight on a row
that fit the screen. The device count alone cannot establish whether
a web app received the events.

## Input banner and Weston key filters on webOS 11.2.0 (OLED65C45LA, firmware 43.21.96)

Verified on 27 December 2026 from disassembly of
`/usr/lib/weston/starfish-keyfilters.so` and `/usr/lib/libpreProcess.so.1`,
confirmed live via `config/setConfigs`:

- **Input launch banner:** `/usr/palm/applications/com.webos.app.inputcommon/qml/UserInterfaceLayer/Containers/MainViewLayer/InputBanner/InputBanner.qml`
  is present with a single `onVisibleChanged: {` block and no top-level
  `opacity:` or `Component.onCompleted:`.
- **Weston native C++ key filters (`starfish-keyfilters.so`):**
  `/usr/lib/weston/starfish-keyfilters.so` subscribes (`ServiceUser::subscribe`)
  to configd's `com.webos.surfacemanager.keyFiltersCpp`
  (`[{"handler":"...","file":"..."}]`). On each config update it locks its
  mutex, clears the loaded filter vector and reloads each entry live — without
  restarting `surface-manager-daemon`. Missing `.so` files or symbols are
  skipped.
- `dlopen(file, RTLD_LAZY)` handles are cached in a map keyed by file path, so
  replacing a library without restarting Weston needs a new filename (for
  example content-hashed `libglasshouse-keys-<hash>.so`).
- For each library it looks up optional `void init(StarfishKeyFilterInterface *)`
  (passing `WebOSInterfaceImpl::instance()`; logs an error if missing and
  continues) and each configured unmangled C handler symbol
  `int handler(KeyEvent *)` (ARM32 EABI soft-float Thumb-2, `e_flags`
  `0x05000200`).
- `KeyEvent` holds the `uint32_t` Linux evdev key code at `+0x24` and the
  `uint32_t` event state at `+0x28` (`0` press, `1` release, `2` repeat every
  50 ms). All physical remote keys reach the handler, including codes above 511
  that `networkinput/test/sendKeyCode` refuses: Netflix `1037`, Prime Video
  `1038`, Disney+ `1042`, Alexa `1086`, microphone/AI `428`, Guide `362`, Input
  `241`, CH+ `402`, colors `398`–`401`, and Home `773`. Magic Remote cursor
  show/hide arrive as `1198`/`1199` with press only.
- `libappLaunch.so` opens LG's guide on the release of Guide alone, where an
  earlier filter took its press (C2, webOS 11.2.0).
- Return values match `libpreProcess.so.1`'s `handleKeyBlockByApp`: `0` =
  `NotAccepted` (skip remaining filters, deliver to foreground app), `1` =
  `Accepted` (consume), `2` = `NextPolicy` (pass to next filter).
- `KEY_YOUTUBE` has no entry in `/usr/share/X11/xkb/keycodes/lg`, but all three
  56-byte key tables in `/usr/sbin/lginput2` (`0xbef0c`, `0xc2204`, `0xc54fc`)
  map it to Linux evdev `1137` (alongside `KEY_VKVIDEO` `1125`, `KEY_PREMIER`
  `1126`, `KEY_IPLAYER` `1130`, `KEY_ABEMA` `1132`, and `KEY_HAYSTACK` `1133`).
- `com.webos.app.tvhotkey` carries `freesync-info` inside native `lib/libapp.so`
  rather than QML/JS, so `util.signalInfoSupported()` returns `false` on
  webOS 11.

## MR18 STB Power and List (OLED65B8SLC, webOS 4.4.3)

The MR18 sends **STB Power** as Linux **1021** on the B8 (firmware
05.50.70). All three key maps in `lginput2` agree. The built-in Magic
Remote device reported 1021 down and up 200 ms apart. The XKB entry
`IR_KEY_STB_POWER` instead gives 1040 (Linux 1032), absent from both
built-in Magic Remote devices. The only JavaScript case for
`Key_webOS_STBPower` is in `handleEasyTvHotkeys`, outside the active chain.

In `m4_process`, `lginput2` requests the setup alert before sending
the button to Linux input. With a set-top box profile it can send power
by infrared instead. Neither an input listener nor the compositor filter
can prevent that decision. Reading the raw remote in parallel leaves LG’s
reader running too.

With no set-top box configured, a one-shot test paired 1021 down with
an opening modal from `com.webos.service.mrcu` on
`com.webos.notification/getAlertNotification`. The affirmative action
launches `com.webos.app.connectionwizard` with `type: "urcu"`. Closing
only that alert by its returned `alertId` with
`com.webos.notification/closeAlert` succeeded. The viewer saw no prompt,
though the compositor marked it visible for 237 ms. Back did not dismiss
it manually. The wizard action alone cannot identify STB Power, since
STB Menu shares the setup path. This test did not run a mapped action.

The button left of 0 logs `KEY_LIST`. Both built-in Magic Remote devices
advertise Linux 787 (`IR_KEY_PRLIST` at 795). The active `appLaunch.js`
handles `Key_webOS_ProgramList` separately from Guide.
