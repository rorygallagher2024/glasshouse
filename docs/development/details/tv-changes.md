---
search:
  exclude: true
---

# Changes on the TV in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Changes on the TV](../../TV-CHANGES.md).

## Overview

## Audio capabilities and DTS forwarding

The Audio tabs read LG's capability, settings and ARC services, the current
HDMI EDID and audio driver status, and the media-resource declaration file. LG's DTS decoder is inspected on demand, at most once every five minutes.
On HAWK2, the source-facing EDID is read through LG's native
`getEdidData` service for the selected HDMI input; channel metadata is read
from the mapped HDMI receiver's status file. A snapshot performs no EDID or
audio-setting write.

An add-on reading `GET /api/audio/now` asks only for the current sound
settings, ARC state and input signal alongside the driver readings. It
skips the device list, EDID, decoder inventory and helper checks.

LG's input-manager CEC records may identify a connected soundbar when newer
ARC services are unavailable. This adds only a detection label; it does not
change or infer the negotiated link or the receiver's formats. Native controls
use LG's ordinary settings service.

The Audio tabs read LG's WOWCAST connection status and show unavailable
reasons for paired soundbars. A WOWCAST output preference checks this status
when it is saved or restored.
Selecting WOWCAST can reconnect a registered soundbar through LG's WOWCAST
service. With a wireless soundbar already connected, Glasshouse sets the
requested output through LG's settings service.

The experimental override invokes `control.sh enable` or `disable` on an
already-installed, pinned lg-g5-dts helper, only on its exact supported target.
Enable requires matching runtime-file hashes, kernel and firmware plus a
DTS/DTS-HD-capable eARC receiver. The helper owns its enabled marker, service, kernel
hooks, capability override and audio restoration. Glasshouse installs no
decoder, firmware or kernel module. Unknown targets are refused; a matching
verified helper can still be disabled after a firmware mismatch.

The separately installed native-app package adds a shared GStreamer DTS
forwarder on OLED83G54LW.BEKYLJP firmware 33.31.68, with an exact boot-image
hash and kernel code guards. By default it forwards 48 kHz DTS core, including
the core from compatible DTS-HD tracks. An opt-in HD mode (`control.py mode
hd`, which writes `hd-rate` in the package directory) forwards complete DTS-HD
frames on an eight-channel 192 kHz eARC carrier. While an HD stream holds the
route, the kernel module changes LG's bypass sample-rate converter format, the
eARC output clock, the eARC format, channels and mute, and re-runs LG's eARC
link set-up. Playback starts and recovers muted until that is in place. On
release it restores the saved settings, or LG's current settings if another
source has taken the output.
Enabling sets the owned `TrueHD+dts` declaration, adds a volatile
`umediaserver.service` plugin-path drop-in, bind-mounts a checked copy of
`/etc/gst/gstcool.conf` that ranks the forwarder ahead of LG's DTS decoder
proxy, and restarts ARC and media playback. The bind mount does not survive a
reboot; the boot hook reapplies it while enabled.
The package lives under `/var/lib/lg-dts-native`; its boot hook reapplies the
registration while enabled. A kernel route exists only during DTS playback.
A producer lease restores the previous route within 20 seconds of a stalled
producer, and at once when another app takes the output; normal stop and
end-of-stream release it directly. A DTS stream that lost the output takes it
again when its app plays it again. Seeking retains
the route. While enabled, a DTS stream in a TV app without the eARC set-up is
refused rather than handed back to LG's decoder. Disabling removes the
registration and the bind mount, releases the route and restores the owned
declaration.
The declaration also affects HDMI capability reporting; this package qualifies
native playback only. The original HDMI helper retains its separate compatibility
checks.
Nothing on the read-only root filesystem is written. Everything below other
than the server's own files happens only when the owner switches it on, and the
riskier controls ask for confirmation in the dashboard first.

## LG Wi-Fi soundbar

Connecting an LG Wi-Fi soundbar in the web Audio tab saves its local address and device identifier under `soundbar` in Glasshouse’s `config.json`. Open soundbar panels share one connection from the TV to the bar on TCP port 9741. It carries live updates and checks the volume every 1.5 seconds. Once the last panel closes and any pending command finishes, the TV releases the connection. When the bar stops answering, an open panel tries again after 5 seconds, then waits twice as long each time, up to a minute. When a different device answers at the saved address, the panel stops trying until **Refresh** or **Connect**. A change applies to the selected soundbar, and **Remove** clears the saved connection.

## Bluetooth audio

The Audio tab lists the audio devices paired with the TV (LG's
`btaudiosrc` service) when it opens or on **Refresh**. **Connect** and
**Disconnect** ask that service to connect or drop one listed device, and
**Find devices** asks it to search for 20 seconds; **Pair** connects a device
the search found, which pairs it with the TV, as LG's own device selection
does, and **Remove** unpairs one. All of these happen only when the owner
presses the button. The TV's Bluetooth is not switched, and the dashboard does
not edit firmware or configuration files. LG's service handles the connection and
switches the sound output to Bluetooth; it may change the mute state, and on a
C2 (webOS 9.2.2) LG then changes the picture mode and hides Game Optimizer
until the device disconnects. Connecting while another device is
connected asks for confirmation.

## Number keys for navigation

The switch sets 2, 4, 5, 6 and 8 to Up, Left, OK, Right and Down through the existing key filter. The switch is saved in `remotekeys.json` alongside the original presses and holds. Switching it off brings back the saved choices, including any restored from a backup while navigation was on. The switch leaves LG's Quick Access destinations in place.

## Pointer input

An authenticated `POST /api/pointer` opens LG's network-input pointer socket on
demand and sends relative movement, button and scroll events through it. The
socket is reused for later requests and closed when the server stops. No input
device, setting or persistent file is created. Successful pointer input also
dismisses a Glasshouse screen saver, as movement of the Magic Remote does.

The existing remote reader forwards wheel turns over a local event
stream while Glasshouse Home is in front with the pointer off or a channel
playing full screen, or while Minimal or a launcher using
`Glasshouse.onWheel` is in front. It does not inject keys into other apps.

On webOS 11, LG persists hidden system-tile launch points across restarts.
Glasshouse keeps the IDs it hid in `/var/lib/tvweb/hidden_apps` and restores
them before its server state is removed; `tvwebctl restore-tiles` does the
same before a manual uninstall. If LG refuses a restore, automatic uninstall
keeps the server and the failed IDs for a retry.

## Files and startup

| Change | Where | Undone by |
| :----- | :---- | :-------- |
| The server, its config and state | `/var/lib/tvweb` | Uninstalling |
| Remotes seen | `/var/lib/tvweb/remotes-seen.json`: the names LG remotes reported (the paired remote's, and the `remote_type` of presses in `/var/log/messages`, read when the Remote tab asks) with the time each was last seen, at most 20, no addresses | Uninstalling |
| Boot hook that starts the server | `/var/lib/webosbrew/init.d/50-tvweb`, a link into the app when installed from the Homebrew Channel | Uninstalling |
| Temporary debug logging in Tools | Adds sampled service calls and remote key timings to `/var/lib/tvweb/tvweb.log`. The timer lives in memory. | Switch off, expiry or server restart. Existing lines remain until log rotation. |
| Boot log | `/var/lib/webosbrew/tvweb-boot.log`, kept under 32 KB | Uninstalling |
| The server's own systemd scope | Where the TV has systemd, the server and its watchdog run in a transient scope, `tvweb-<pid>.scope` (`systemd-run --scope`), not in the cgroup of the LG service whose start-up started them, which ended them whenever it restarted | Stopping the server, which ends the scope; it does not outlive a restart |
| Now playing card | While **Now playing** is on (Screensaver tab, kept in `/var/lib/tvweb/nowplaying.json`), the staged screen saver has `GlasshouseNowPlaying.qml` beside its `main.qml` and the card added as the last child of its root; a web screen saver has the card's script before `</body>`. The card asks the server for the song while the screen saver runs; nothing is read otherwise | Switching it off stages the screen saver again without it; deleting the file switches it off |
| Marker for this start of the TV | `/var/run/tvweb.start`, a random id that tells one start of the TV from the next | Restarting or unplugging the TV |
| Screen saver launched after a refused request | `/var/run/tvweb-screensaver-launched` records that Glasshouse opened it directly, so a server restart can resume remote dismissal without adopting a cached native screen saver. Remote keys are watched while it shows | Closing the screen saver, or restarting the TV |
| Video fallback screen saver | Chosen fallback ID is kept in `/var/lib/tvweb/screensaver-video-fallback.json`. While another app holds the video decoder, the chosen QML saver is staged into `/var/lib/tvweb/screensaver-fallback/` and run via `/usr/bin/qml-runner` as an overlay, with its PID in `/var/run/tvweb-screensaver-fallback.pid` | Switching back to Clock removes the file; closing the screen saver, freeing the decoder, stopping the server (`tvwebctl stop`, `SIGTERM` or `SIGINT`), or the overlay's liveness check stops `qml-runner` and removes the directory and PID file |
| Opening the guide from the dashboard | On webOS 9.2.2, resets LG’s running three-minute screen saver timer once. No setting is saved. |
| Panel care's screen saver hold | Where LG's panel care service (eplmanager) refuses an idle screen saver, the app in front is handed to it without the hold (`setEplAppInfo`, `supportScreenSaverPolicy` on, a 1-minute delay) and the screen saver asked for again, unless something is playing: the TV's media state reads playing, or it reads idle and non-preview app video is on the main screen. Also before **Start screen saver**. `/var/run/tvweb-idlesaver` records the app before changing its policy | screenmanager's setting is sent back when the screen saver closes or is still refused, retrying failed restores. An app that still refuses it is not lifted again for 30 minutes, until another app is in front, or until the TV leaves On. A server restart recovers the record and restores once the screen saver is closed; the next change of app or a restart of the TV resets the policy too |
| Boot hook that holds switched-off services down, in the background so the hooks after it are not held up | `/var/lib/webosbrew/init.d/20-tvweb-services`, only once a service is switched off, and written again at each server start | Switching the services back on, or uninstalling |
| Home-screen tile | The Homebrew Channel app, or with `deploy.sh` a developer app | Removing the app |
| Add-ons | Each one a developer app, `com.tvweb.addon.<id>`, installed from the catalog on the Apps tab under **Add-ons**. With the `sourceChanges` permission, Glasshouse asks webOS to preload the app with the selected app ID and HDMI port when the source changes. What was installed and its settings are in `/var/lib/tvweb/addons/<id>` | **Remove** under **Your add-ons**, `tvwebctl remove-addons`, or uninstalling Glasshouse |
| Transparency | The bars and Glasshouse Settings share the existing `inputBarTransparent` preference in `home.json`. | Switch off **Transparency** on the Appearance tab. |
| LG's notifications in this look | `styleNotices` in `home.json`, and `notices` in the configd value `glasshouse.remoteKeys`. The key filter changes the colour, corners and icon size LG's compositor holds for its notifications, in memory only. | Switch it off on the Appearance tab, which puts LG's values back at once. |
| Glasshouse Bar app | A web app with no tile, `com.tvweb.homebar`, installed when **Glasshouse Bar** is chosen under **Choose your launcher**, or **Home button opens Glasshouse Bar** is switched on with Glasshouse Home, opened as an overlay window over the picture by the Home key, which the remote key filter points at it, and kept loaded in the background (`preload: full`) while chosen and the TV is on. Chosen in `/var/lib/tvweb/homebar.json` | Choosing another launcher, which gives the Home key back and removes the app, switching **Home button opens Glasshouse Bar** off, switching off the input bar's experimental switch where it is experimental, or uninstalling |
| The Magic Remote's Home button on webOS 2 and 3 | While Glasshouse Home (or a launcher in its place) is on, or Glasshouse Bar on webOS 2, `bin/homerelay` holds the remote's input device and passes every button but Home on. On webOS 2 the boot hook starts it, before the server is up. Nothing is written to the TV | Choosing **LG Home**, stopping the server, or three quick Home presses |
| The Magic Remote's other buttons on webOS 2 | Once one is changed on the Remote tab, `bin/homerelay` holds the remote's input device as for Home, and the changed buttons do not reach LG. The server does what each was set to. The choices are kept in `/var/lib/tvweb/remotekeys.json`; no LG setting is written | Setting each button back to **Default**, **Reset all buttons**, stopping the server, or three quick Home presses for 30 seconds |
| LG's video player on webOS 2 | At start, and after an app is installed, updated or removed, Glasshouse has the player load a short sound, without playing it. If the player does not start, the TV's service hub is told to read its permission files again (`ls-control scan-services`), up to eight times. Nothing is written to the TV | Nothing to undo |
| What opens after an app closes, with Glasshouse Bar, or with Glasshouse Home on webOS 5 and 6 | While **Glasshouse Bar** is chosen under **Choose your launcher**, or **Return to the last input when an app closes** is on with Glasshouse Home (off by default), `lastAppHandlerPolicy` in the settings service's `general` category is changed from `idleApp`, LG's Home, to `lastInputApp`, the last input, and written again each time the server starts. A TV without the setting, or on `lastInputApp` already, is left alone. LG's value is kept in `/var/lib/tvweb/homebar.json` | Choosing another launcher, switching the option off, `tvwebctl restore-keys`, or uninstalling from the Homebrew Channel |
| Going back to the Glasshouse IPTV channel an app was opened over, on webOS 5 and 6, with either of these on | While that app is in front, the TV's last input is the Glasshouse IPTV app (`com.webos.service.eim/setLastInput`) | About a second after the app is left, at switch-off, when the server starts, by `tvwebctl stop`, by a server the watchdog gives up on, and by uninstalling. Opening an input also makes that one the last input |
| Back to previous app or input | With the option enabled, Glasshouse remembers one previous app or input ID in memory. The Input bar reads it over the TV’s loopback connection. | Switch it off under **Inputs** to forget the previous destination. Restarting Glasshouse also clears it. |
| App switcher | Home shows the switcher directly. A remote shortcut uses the Input bar app. With Home enabled or a shortcut assigned, Glasshouse remembers the last 11 distinct destination IDs in memory to offer up to 10 alternatives. It reads existing webOS snapshots when opened. Closing an app stops it. | Restarting Glasshouse clears the history. Reassign **Recent** or any other shortcut to **Default** to restore LG’s action. The Input bar app stays if another feature needs it. |
| Input bar app | A web app with no tile, `com.tvweb.inputbar`, installed when a remote key is set to **Input bar**, opened as an overlay window over the picture, and kept loaded in the background (`preload: full`) while a key opens it and the TV is on | Setting the last key that uses it to anything else, switching off its experimental switch, `tvwebctl restore-keys`, or uninstalling |
| Glasshouse Settings app | A web app with no tile, `com.tvweb.settingsbar`, installed when the Settings key or another remote key is set to **Glasshouse Settings**, opened as an overlay window over the picture, and kept loaded in the background (`preload: full`) while a key opens it and the TV is on. The controls chosen for it are in `/var/lib/tvweb/settingsbar.json` | Setting the last key that uses it back to LG's Settings (or anything else), `tvwebctl restore-keys`, or uninstalling |
| Question app | A web app with no tile, `com.tvweb.ask`, installed the first time Home Assistant sends a question to `command/ask`, and opened as an overlay window over the picture for each question until it is answered, dismissed, closed by `command/askClose` or times out. It opens the card from the server with the question's random token, needed to read the question and to answer it | Uninstalling |
| Camera app | A web app with no tile, `com.tvweb.hacamera`, installed the first time Home Assistant sends a camera card to `command/haCamera`, and opened as an overlay window over the picture for each card until a button or Back is pressed, `command/haCameraClose` takes it away or it times out. Once installed, on webOS 10 it is also started out of sight as a camera's tile takes focus on Glasshouse Home, and just before any other card, so that the card opens sooner, and closes itself after 90 seconds without one. It opens the card from the server with the card's random token, needed to read the card, to show the camera's picture and to answer it | Uninstalling |
| Camera card's time on screen | While a card set to stand 2 minutes or longer is up, `com.webos.surfacemanager.userActivityTimeout` in configd is raised from 120000 to 3901000 ms, so that LG's window manager does not close it for want of a key press. It applies to every overlay meanwhile | The card closing. configd keeps the value over a restart, so the server puts back a raised one as it starts. A server stopped or uninstalled while such a card is up, and not started again, leaves it raised |
| Home Assistant TV activity sensors | Glasshouse publishes the last wake reason, display state, and IPTV channel and programme to the configured MQTT broker. The standalone IPTV sensors appear only when the optional media player is absent. | Disable the entities on the Home Assistant tab |
| Home Assistant bar app | A web app, `com.tvweb.habar`, installed with its own tile (so LG's Quick Access recognises its launch point, while left out of Glasshouse Home's Apps row and Glasshouse Bar) when a remote key or Quick Access key is set to **Home Assistant bar**, **Show in Glasshouse Bar** is switched on, or **Open on TV** is clicked, opened as an overlay window over the picture, and kept loaded in the background (`preload: full`) while used and the TV is on | Clearing all entities, removing **Home Assistant bar** from every remote and Quick Access key (while not used in Glasshouse Bar), or uninstalling |
| Home startup | Home keeps a hint (`glasshouse.iptv.on`) in local storage to load the IPTV scripts early when channels are pinned. It contains no channel or provider details. | Home clears the hint on the next catalogue load without pinned channels. |
| Glasshouse IPTV app | A web app with its own tile, `com.tvweb.iptv`, installed when **Glasshouse IPTV app** is switched on under **Opening the guide** on the **TV & Radio** tab, or on demand when opening the IPTV guide or mapping the remote's Guide button while Glasshouse Home is off (for example with Glasshouse Bar or LG's Home). Not preloaded: opens Glasshouse's IPTV guide and player and closes itself once you leave or switch apps, using no memory while closed | Switching **Glasshouse IPTV app** off on the **TV & Radio** tab, or uninstalling |
| Glasshouse package updates | `/media/developer/temp/glasshouse-update`, deleted after success or failure; the release’s checksum is checked before replacing the installed app and restarting the server. The open Glasshouse app closes; settings are kept, but no rollback copy is made | No automatic rollback |
| Packages being installed | `/media/developer/temp/glasshouse-install`, deleted when the install ends or at the next start | Itself |
| Home Assistant voice reply spoken on the TV | While **Speak replies on** is **This TV**, each spoken reply is written to `/tmp/glasshouse-reply.mp3` and played on PulseAudio's `ptts` sink with `mpg123` | Deleted once it has played; `/tmp` is cleared at restart |
| Chime with a notification or camera card | Played on PulseAudio's `ptts` sink with `mpg123`, from Glasshouse's own folder | Nothing is left behind |
| Watch time, while switched on in the Server tab | `/var/lib/tvweb/history`, a file for each month, kept for 13 months | **Clear history** in the Server tab, or uninstalling |
| TV activity | Up to 400 recent app, input, power and screensaver events from the last 24 hours, held in server memory. | Restarting Glasshouse clears the timeline. |
| Preferred sound output | Stored in `config.json` and carried in settings backups. When enabled, Glasshouse restores the selected LG sound output after a two-second mismatch. The optional headphone pause setting is also backed up and suspends restoration on wired headphone and Bluetooth audio routes. Confirmed restores emit a Home Assistant MQTT event with the previous and restored output. | Select **Off** in the Audio tab |
| Daily backups, while switched on in the Server tab | `/var/lib/tvweb/backups`, one file a day, the last 7 kept | Uninstalling |
| Install job and services run as root | `install-job.json` and `elevated.json` in `/var/lib/tvweb` | Uninstalling |
| **Timeshift** | The mode is kept in `/var/lib/tvweb/iptv/config.json` and carried in settings backups. The temporary, unencrypted stream is written to token-prefixed chunks in `glasshouse-timeshift` on a writable stick under `/tmp/usb`. Probing the stick can create the directory and briefly write a `.probe` file. | Changing the mode or ending the recording deletes its chunks when the worker exits. After a crash, startup with pause enabled attempts cleanup on the selected usable stick, and starting a recording clears old chunks there. |
| IPTV playlists, their logins, the lineup chosen from them, the channels read for it, logos and guides | `/var/lib/tvweb/iptv`, mode 700, a folder for each playlist. At startup and on wake, Glasshouse can rebuild missing or expired now and next listings from the schedule already on the TV. The playlist settings also keep each channel's HLS or MPEG-TS choice. A lineup check leaves a channel's previous health record in place if the provider answers with HTTP 500, 502, 503 or 504. Reminders for programmes to come are kept in `reminders.json` there, and the list of recordings in `recordings.json`; a recording itself is a file in a folder named `Glasshouse recordings` on the USB stick, which only removing the recording on Home (or deleting it on a computer) takes away. An HDHomeRun source saves the tuner address and reads its scanned channel lineup. The TV relays live channels from the tuner and uses the same pause settings as other MPEG-TS streams. For Tvheadend channel streams using the pass profile, the TV's playback relay sends the M3U login to the same server. Each read writes a new copy beside the last, and the one no longer used is deleted a minute after. A playlist of 50,000 channels takes about 15 MB; a lineup of 231 channels with their guide about 4 MB more | Removing the playlist on the TV & Radio tab, which deletes its folder at once, or uninstalling |

Standalone Glasshouse Home and the four bars slow down background loading if the TV repeatedly closes them unused within a minute of a preload. The first reload is normal. Further attempts wait 5 seconds, 30 seconds, 2 minutes, then 10 minutes at a time. Each app has its own delay. Opening it with the remote bypasses the wait and resets it, as does a preload that lasts a minute. No memory monitor or extra polling runs.

Installed from the Homebrew Channel, uninstalling the app stops the server
starting at boot straight away, and within a few minutes the server removes the
rest, including its Home Assistant entities. Installed with `deploy.sh`, see
[Uninstalling](../../managing.md#uninstalling).

## Features that change how the TV runs

These last until a reboot and are put back by the boot hook, so they end with
the first reboot after uninstalling.

| Feature | What it does | Undone by |
| :------ | :----------- | :-------- |
| Nightly refresh reboot | Off by default. On webOS 7 and later, raises the TV's in-memory refresh reboot threshold (`com.webos.service.qbd/setResetTime`) so that tvpowerd's 24-hour maintenance reboot (`rebootByOnRegular`) occurs only during the scheduled Nightly power-down window. When the reboot lands in the night window, the subsequent transition to Suspend clears the 4-hour forced power-off countdown timer, preventing the TV from dropping to cold standby during the day. The setting is in-memory only and is reapplied on boot and power transitions | Switching it off restores stock 1440 min (24 h), as does rebooting with the switch off |
| Wake-on-LAN opening Home | While Glasshouse Home is on in LG's Home's place (webOS 7 and later) with Open Home at power-on set, `/var/luna/preferences/bootd.json`, which bootd reads in place of `/etc/palm/bootd.json` as it starts, is a copy of LG's with the power-on reasons `wakeOnWiFi` and `wakeOnLan` opening `com.webos.app.home`. It is written again from LG's at each server start, so a firmware update's config is used from the boot after. What was written is kept in `/var/lib/tvweb/bootd-wake.json`: a file there of anyone else's is left alone. Switching Glasshouse Home off or Open Home at power-on off, and uninstalling, deletes it; bootd uses LG's config from the next boot |
| Glasshouse Home live preview | Off by default. While an input or channel is in focus, a video uses the HDMI receiver or a tuner. **Preview sound**, also off by default, unmutes the preview when switched on. Previewing another HDMI input moves the receiver away from the previous one. On a G3 with webOS 9.2.2, previews sent no CEC commands and left the last channel unchanged. On webOS 4, a TV channel or input previewed without sound has its stream's sound muted (`com.webos.service.tv.avblock/startMute`, owner `glasshouse-preview`) | Leaving the tile, closing Home or switching **Live preview** off releases the video source |
| Ad blocker | Bind-mounts a replacement `/etc/hosts`, carrying over the lines other tools add to it, such as AmazOff's redirect and other blockers' sinkholes. The **Everything** tier also blocks Google's FCM endpoints `mtalk.google.com` and `device-provisioning.googleapis.com` on IPv4 and IPv6. It also blocks regional LG account, ThinQ and SDP service names on both address families, including `de.lgeapi.com`, `eic.lgtviot.com`, `eic-connect-client.lgthinq.com` and `de.ibs.nextlgsdp.com`, plus `eic-ocp.lgtviot.com`, `eic-ngfts.lge.com`, `www.ueiwsp.com`, `eic-gfts.tv.wiselg.com` and `dev-ruc-ngfts.tv.wiselg.com` aliases; names under `nextlgsdp.com` and `tv.wiselg.com` wait for a valid clock. Everything also blocks the Content Store interface (`app.lgwebostv.com`) and recommendations (`lgrecommends.lgappstv.com`), with bare hosts and the TV's country or fallback countries before it is known. Copies in `/var/palm/jail/<app>/etc/hosts` follow the TV table at startup, after clock sync and blocker changes, and after app launches; these are ordinary files replaced atomically, with their permissions preserved. If the TV hosts file is unreadable, missing or incomplete, synchronization retries every 30 seconds, including at startup. Marked copies return to the TV's ordinary hosts file when blocking ends; failed restorations, including unreadable jail or file metadata, retry every 30 seconds until successful. Ads & telemetry also covers regional SmartAd/video-ad and beacon hosts, additional Alphonso/LG Ads and APM names. Everything adds Home configuration, further ThinQ/OCP/push services and LG Channels' Pluto/Xumo dependencies. Known SDP macro-regions, the saved country's documented `country7` variant and `ruc.tv.wiselg.com` share the clock gate. While the table blocks the TV's country's time server (`<country>.nextlgsdp.com`, or `<country>.tv.wiselg.com` on webOS 11), the directory `/tmp/mfi_key_requested/glasshouse` is kept, so AirPlay pairing skips its MFi key check with LG, which cannot reach LG then; it is removed once the server is reachable again, and a cold boot clears `/tmp`. An uploaded hosts list is kept in `/var/lib/tvweb/adblock_custom.json`. | Switching it and update blocking off. A table left by **Answer device scans on the TV**, before 0.139, is rebuilt without its lines at the next start, and `/var/lib/tvweb/local_lookups` deleted. While another tool's lines are in it and the `/etc/hosts` underneath cannot hold them, it stays up, blocking nothing, until the next reboot. Switching update blocking off also unmounts the Homebrew Channel's own update block (`/tmp/hosts`, on a tmpfs) where it is the layer on top; where another tool's layer is over it, made from a copy that carries the block too, as Life's Good Without Spying's is, that layer is left and the table stays over it, blocking nothing but that tool's own lines |
| Hidden home-screen tiles | On webOS 2, `removeLaunchPoint` on the app's default launch point, which adds it to the app manager's own `/var/preferences/com.webos.applicationManager/deletedSystemAppList.json`; the ids it removed are kept in `/var/lib/tvweb/launch_points_removed`; showing one takes it out of that list, for the app manager to read at the next restart of the TV, or restarts the app manager straight away when the experimental switch is on. On webOS 11, `com.webos.applicationManager/updateLaunchPoint` sets `hidden: true` or `false` directly on each app's launch point, with no bind mounts, no app manager restart and no experimental switch; system launch points LG itself marks `hidden: true` are left alone. Elsewhere (webOS 3 to 9), bind-mounts edited `appinfo.json` files, then has the app manager reread them: on webOS 7 and 9, where the TV reads LG's blocked-app list in configd, by briefly adding an id no app has and putting LG's list back (from `/var/preferences/com.webos.applicationManager/blockedAppList/<country>.json` on webOS 7, which configd keeps from then on). On webOS 3 to 6, which have neither, by restarting it, once per change and once per cold boot, then LG's HDMI input service (`extinput-integration`) and any unit that requires it and was left failed. Not offered on webOS 10. On webOS 7 and later it is never restarted (#366, #1315): a change it does not take is undone, and the boot hook unmounts overrides it does not reread. Experimental on webOS 2 to 9: turned on under Server → Advanced → Experimental features. Not offered when installed from the Homebrew Channel. Not offered while Glasshouse Home is on: switching it on, or a server start with it on, restores the hidden tiles (via `updateLaunchPoint` on webOS 11, or unmounting and asking the app manager to reread without restarting on webOS 3 to 9, where they come back at the next cold boot if not reread), and adds the apps to Glasshouse Home's hidden list in `/var/lib/tvweb/home.json`; `hidden_apps` is kept | Switching tile hiding off |
| Apps no longer kept ready in the background | Sets `isEnabled` false for each in configd's `com.webos.service.preloadmanager.supportAppList`, which the TV keeps as a changed setting, and tells the preload manager at once, and again at each start and each time the TV is switched on, and at a cold boot from the boot hook before the server starts. On webOS 11.2, where configd has no such list, only the preload manager is told (`setPreloadPolicy`), and nothing is written. An app already loaded stays until it is next closed or the TV restarts. Put back at start if the list loses them | Switching each back on, which gives it LG's own setting again. Where the TV keeps the list, it stays a changed setting, which the TV has no way to remove, and uninstalling leaves the apps switched off; on webOS 11.2 a restart without the server has LG's own list |
| LG's input apps closed when not in use | Only while switched on in the Apps tab (`inputs.closeUnused`), closes Live TV and the HDMI inputs through the app manager once each has been off screen for 5 minutes. Nothing on the TV is changed, and each opens again when chosen | Switching it off, or uninstalling |
| LG's updater (experimental) | With **Stop LG's updater** on under **Block TV software updates**, `/var/lib/tvweb/service-standin`, a copy of `bin/standin`, is bind-mounted over `/usr/sbin/update`. LG's service hub starts it for a call to `com.webos.service.update`; it answers `getExpertMode`, `getVersion` and `getCurrentSWInformation` from `/var/lib/tvweb/standin-update.conf`, checks for nothing, and exits once unused for up to a minute. The updater's systemd unit `update.service` is masked under `/run` (or its upstart job `update` stopped on older TVs), and one already running is ended. The boot hook does the same at each start | Switching it off, allowing updates again, or uninstalling, which unmounts the stub. A reboot after uninstalling by hand clears the mount |
| Switched-off background services | Stops them and masks their systemd units under `/run`, then stops any found running again every five minutes. A service LG's service hub starts on demand (Network device scans in the Devices section, `/usr/sbin/iconnectivity`, which is also universal control's IR blaster for a set-top box; Live Pick, `/usr/sbin/livepick` or `/usr/sbin/livepick-plus` on webOS 11; Sports Alerts, `/usr/sbin/sportsalarm`) has `/var/lib/tvweb/service-stub`, a script that exits at once, bind-mounted over its program instead, and the boot hook mounts it again. Smart Home Device Polling (`/usr/palm/services/com.webos.iotframework/com.webos.iotframework`), offered in 0.139.0 and no longer, is unmounted at the next start where it was switched off. **LG Account** (`accountmanager`) is held down instead by adding `com.webos.service.accountmanager` to LG's own list of services not to start, `/var/preferences/servicemanager/blocked-services.json` (webOS 10 and 11), keeping LG's entries, and stopping it; it is added again at each start if gone. **Telemetry & Diagnostics Uploader** (`uploadd`) adds its `Type=dynamic` service `com.palm.uploadd`, and **Voice Control & Microphone** adds LG's Alexa and ThinQ wake-word listeners (`com.webos.service.trigger.alexa`, `com.webos.service.trigger.thinq`), to the same list where the TV has it (the wake-word listeners are left off it while a remote key set to Home Assistant voice keeps the voice input service running). Switched back on, Voice Control & Microphone also calls voice input's audio helpers, which starts them | Switching them back on, which unmounts the stub, or uninstalling. A reboot after uninstalling by hand clears the mount; switching them back on or uninstalling takes LG Account, `com.palm.uploadd` and the wake-word listeners Glasshouse added off that list (entries LG lists itself stay listed) |
| LG's web app restart held off during a reload | Where LG ships `lsm-ready.service` (a C2 on webOS 9.2.2, a 55QNED82B on webOS 11), each `systemctl daemon-reload` Glasshouse makes to mask or unmask a service writes the drop-in `/run/systemd/system/lsm-ready.service.d/tvweb.conf` (`ConditionPathExists=!/run/tvweb-daemon-reload`) and holds that flag file from just before the reload until 15 s after it, so LG's service, which restarts the web app manager and closes every web app, is skipped for that reload. Both are in `/run`, so a restart removes them; a flag older than a minute is removed at the next five-minute check. | Switching every service back on stops the reloads. Restarting the TV removes the drop-in. |
| Home Assistant voice | While a remote key is set to it, LG's voice input service (`voiceinput.service`) and the helpers it starts are kept running even where **Voice Control & Microphone** is switched off, and the boot hook leaves them alone. At each server start and each switch-on of voice, `voiceconductor.service` is unmasked and started beside it for about 3 s, as voiceinput started without it crashes at each microphone press (seen on webOS 9), then masked and stopped again where switched off. Each hold of the button calls `stopStreaming` then `startStreaming` (`deviceType` `remote`, or on webOS 11 the remote's `id` from `getDevices`) on `com.webos.service.voiceinput` and sends the audio to Home Assistant's `assist_pipeline/run`. What the card shows is written to the configd value `glasshouse.voice`; on webOS 11 the button is read from the remote's input device and the card is drawn by the input bar's app (`com.tvweb.inputbar`), installed when voice is switched on and kept loaded in the background while the TV is on. Which pipeline, and what the button did before, are kept in `/var/lib/tvweb/havoice.json` | Switching **Voice on the microphone button** off, or setting the key to something else, masks and stops them again at once where **Voice Control & Microphone** is switched off. Uninstalling |
| Native key filter on webOS 11 | Off by default (`allowNativeKeyFilter: false`). When **Full remote keys (webOS 11)** is switched on under **Server** → **Advanced** → **Experimental features** and `bin/libglasshouse-keys.so` (`native/keyfilter/`) is built and `com.webos.surfacemanager.keyFiltersCpp` is present, copies a content-hashed `libglasshouse-keys-<hash>.so` into `/var/lib/tvweb/` and prepends it to `com.webos.surfacemanager.keyFiltersCpp` via `config/setConfigs` (hot-reloaded by Weston with no compositor restart). Writes the intercepted key list, random 32-bit session nonce, and `AF_UNIX` listener path atomically to `/run/tvweb/keyfilter/config.bin` inside a `0700` directory (`config.bin` and `keys-<pid>.sock` mode `0600`). The plugin opens `config.bin` with `O_NOFOLLOW | O_CLOEXEC`, checks `sock_path` stays directly inside `/run/tvweb/keyfilter/`, and waits up to 100 ms (`SYS_poll`) for a 1-byte `'A'` acknowledgement before consuming a matched press; missing/invalid config, protected codes (OK, arrows, volume, mute, power, Back, cursor events `1198`/`1199`), timeout, `'N'`, EOF, or an unreachable/stuck listener fail open (`NextPolicy`). After installing the plugin, any active `lib/guidepatch.js` bind-mounts or channel override file are removed (deferring the compositor restart while Live TV or a `VDEC` video decoder is active, `#2422`) so fail-open presses go straight to LG's handlers; `lib/guidepatch.js` stays in use when the switch is off or `libglasshouse-keys.so` is absent. Streaming buttons' wake-from-standby `mapping_info` entries stay synced as on webOS 4 to 10. | Setting keys back to **Default**, stopping the server (`SIGTERM`/`SIGINT` or `tvwebctl stop`), or switching **Full remote keys (webOS 11)** off deletes `/run/tvweb/keyfilter` (plus any legacy `/tmp/glasshouse-keyfilter.bin`) and stops the listener; switching it off or `tvwebctl restore-keys` removes the entry from `com.webos.surfacemanager.keyFiltersCpp` and deletes the copied `.so`. |
| Guide, Input, Settings and Home keys on webOS 11 | Only while the Guide key is set to the Glasshouse IPTV guide, the Input key to an app, an input or the input bar, the Settings key to Glasshouse Settings, or Glasshouse Bar chosen as the launcher, on a TV whose `libappLaunch.so.1` is a build listed in `lib/guidepatch.js` (so far an OLED48C31LA, webOS 11.2.0, firmware 44.00.92, and for the Guide, Input and Settings keys an OLED65C35LA, webOS 11.2.0, firmware 43.21.71, and OLED65C45LA, webOS 11.2.0, firmware 43.21.96; for the Home key, in `libsystemUI.so.1`, the same OLED48C31LA, an OLED65G33LA, webOS 11.2.0, firmware 43.21.71, and the OLED65C45LA), found by its SHA-256. Writes a copy of that library with a few bytes changed to `/var/lib/tvweb/libguidepatch-appLaunch-<time>`, bind-mounts it over `/usr/lib/libappLaunch.so.1` and restarts `surface-manager-daemon.service` once to load it, at the key's setting and at each server start where the TV has been restarted since. Each key is a set of changes of its own, on only while the key is set. For the Guide key the copy makes it launch Home with `{"glasshouse":"guide"}` and launch it too when Home is in front, and on the OLED65C35LA's build when an input such as HDMI is in front, which LG's handler otherwise gives the key to. For the Input key the text both launches of LG's input picker pass names the app or input chosen instead (`com.tvweb.inputbar` for the input bar, whose app is put on the TV as for the JavaScript filter), up to 30 characters of its id. For the Settings key, `openSettings()`'s 36-byte JSON literal (`{"id":"com.webos.app.quicksettings"}`) is replaced with `{"id":      "com.tvweb.settingsbar"}` (padded with spaces to keep the fixed 36-byte copy length intact), while holding Settings (`KEY_ADVANCE_SETTING`) still launches `com.palm.app.settings` directly. For Glasshouse Bar, `libsystemUI.so` (the Home key's) is changed the same way into `/var/lib/tvweb/libguidepatch-systemUI-<time>`: `launchHomeApp` calls the function after it, which launches LG's settings for an always-on display, and its id and parameters name `com.tvweb.homebar` and `{"glasshouse":"bar"}`, so the Home key opens the bar's app, and a branch in `handleHomeKeys` that keeps the key from the home app when it is in front is made a no-op, so LG's Home opens the bar as well. After the compositor restarts, Home is reopened only when Home was open or the restart left no app in front, leaving an active HDMI input or app undisturbed. An HDMI, AV or Component input that was in front as the restart began is opened again instead where the restart left nothing in front, or left the input there with no video connected. When Live TV (`com.webos.app.livetv`) is in front, or any app holds the hardware video decoder (`connectedSource: "VDEC"` in `com.webos.service.videooutput/getStatus`), applying the copy and restarting the compositor wait until playback stops or the app is left (except when restoring LG's keys on uninstall), avoiding a webOS 11 audio decoder leak when `surface-manager-daemon` restarts mid-stream (#2422). Where the app still holds the decoder just after it is left, it is asked again 3 seconds later, then after another 10 and 30, unless another app comes to the front first. Each change takes the copies before off (`umount -l`) and mounts the new one in its place, so they never pile up, and restarts the compositor, and with all the keys back as LG has them nothing is mounted, LG's own libraries are used again, and no copy is kept. If the compositor does not restart on changed copies, they are taken off and the compositor restarted on LG's libraries. Copies no longer mounted are deleted at the next change. Both libraries are read by the same restart of the compositor. The key's configd value `com.webos.keyaction.tvGuide` is changed to launch `com.webos.app.home` (or `com.tvweb.iptv` while Glasshouse Home is not in use), as for the other keys on webOS 11. LG's library on the rootfs is not touched, and a build not listed is left alone. The screen restarts for about 35 s, as Glasshouse Home takes LG's Home's place again | Setting the keys to **As LG has it** puts LG's configd value back and takes the copies off LG's libraries, and a restart of the TV puts LG's library back too |
| Channel keys on webOS 11 | Only while **Channel up** or **Channel down** is set on the Remote tab, on a TV whose `libpreProcess.so.1` is a build listed in `lib/guidepatch.js` (tested on an OLED48C54LA, webOS 11.2.0, firmware 43.21.77, and an OLED65C45LA, webOS 11.2.0, firmware 43.21.96; the C45 has the same `libpreProcess.so.1` build), found by its SHA-256. Writes `/var/webos-profile/override/glasshouse_keys.json`, `{"tvwebBlocks":[402,403]}` with the codes of the keys set, which LG's profile generator copies into the system profile, and has the profile service read its files again (`debug/rescan`). Writes a copy of the library to `/var/lib/tvweb/libguidepatch-preProcess-<time>` with the name of the profile value its first key filter reads, `blockedKeys`, changed in two places to `tvwebBlocks`, and the filter's call to show LG's "This button is not available" toast replaced by a call to 336 bytes of Glasshouse's code (`native/keyfilter-log/`) written into zeros after `.eh_frame`, which logs the press, the release and every fourth repeat of those keys (one line every 200 ms while one is held, counted in a word past the library's `.bss`) as `LSM NL_INPUT_KEYFILTER_USE {"glasshouse_key":<code>,"ev":<event>}`, a pair LG's log whitelist sends to `/var/log/messages`. Bind-mounts it over `/usr/lib/libpreProcess.so.1` and restarts `surface-manager-daemon.service` once, as for the Guide key above, at each change of the keys set and at each server start where the TV has been restarted since. LG's filter then takes those keys before any other filter sees them, with no toast, and the server answers each press and each repeat logged from those lines | Setting both keys to **As LG has it**, or `tvwebctl restore-keys`, deletes the override file, has the profile read again, and takes the copy off LG's library; a restart of the TV puts LG's library back too |
| Web app debugger | Tries to add separate IPv4 and IPv6 firewall rules dropping port 9998 (WebAppMgr's DevTools, opened by Developer Mode) on every interface but loopback. Applied when the server starts. The dashboard checks the debugger’s listening sockets on demand, without changing them | `allowNetworkDebugger` in `config.json` or toggled from the Server tab, uninstalling from the Homebrew Channel, a reboot after any other uninstall, or removing each rule with the corresponding firewall tool |
| DNS app configuration | For each app given DNS servers on the Apps tab, writes them as the `resolv.conf` in its jail, `/var/palm/jail/<id>/etc/resolv.conf`, and again each time the jailer replaces that with a copy of the TV's at the app's launch. Watched while the server runs, and checked every 30 seconds; for the first three minutes after boot, before the server is up, the boot hook writes them every 0.2 seconds. An app given a DNS-over-HTTPS address is pointed at `127.0.53.N`, where the server answers DNS on port 53, UDP and TCP, one address for each DNS-over-HTTPS address in use. The settings are kept in `/var/lib/tvweb/appdns.json`, and as the files the boot hook writes in `/var/lib/tvweb/appdns/` | **Use the TV's DNS** on the Apps tab, which writes the TV's copy back. Without the server, the app's next launch takes the TV's copy again |
| VPN for apps | Only with the separate GlassTunnel VPN app installed: asks its Luna service `io.github.nougat00.glasstunnel.service` for its profiles when the server starts and while the section is open on the Apps tab, and before Glasshouse Home opens an app that has one. A profile chosen for an app is kept by GlassTunnel, which makes the tunnels, routes and DNS itself. Glasshouse stores nothing | **No VPN** for each app and for all other apps, or uninstalling GlassTunnel VPN. One limited to some addresses is on without being chosen, and is disconnected in that app |
| Whole-TV DNS | Only when changed under Server -> Advanced -> Network -> DNS servers: sets the active connection's DNS servers (up to three IPv4/IPv6 addresses) or restores automatic (router) DNS through ConnMan D-Bus (`net.connman.Service.SetProperty` on `Nameservers.Configuration`). Proposed servers are checked over UDP port 53 before applying, and changes are verified afterwards with automatic rollback to the previous setting if applying or verification fails. Separate from per-app DNS and DoH | **Automatic** under Server -> Advanced -> Network -> DNS servers, or LG's Settings menu |
| Clock set from an NTP server | With a time server set on the Server tab, or `ntp.server` in `config.json`, sets the TV's clock through its time service, hourly and when the TV switches on. The service records the time as coming from LG's time servers | Switching it off on the Server tab, or emptying `ntp.server`. The clock stays as set until LG's next sync |
| Home screen layout | On webOS 9, writes a copy of LG's own Home screen layout without the parts switched off to `/mnt/lg/cmn_data/manifest/`, where the home app looks before its built-in one, and restarts the home app after deleting its saved copies (`/tmp/checkpoint` and `/mnt/lg/cmn_data/checkpoint`), which the TV makes again. While Glasshouse Home's app is mounted over LG's Home, LG's home app files are read at server start, and its layout when a part is changed, through a bind of `/usr/palm/applications` on `/tmp/glasshouse-lg-apps`, unmounted and removed straight after. On webOS 10 and 11 (experimental), mounts an overlay over the home app's assets folder with a changed `home.xml` on top, from `/tmp/glasshouse-home`, put back each time the server starts, and where they are changed a copy of LG's language files with the banner's text blank and the banner's picture; the choices, a copy of LG's `home.xml` and an uploaded banner picture, one for each shape the banner takes, are kept in `/var/lib/tvweb`. Input tiles are LG's own launch points, recorded in `home-inputs.json` in `/var/lib/tvweb`. On webOS 9, their titles are made visible and refreshed from CEC names when the Home screen opens, shortly after the TV switches on and at server start, never in standby; only recorded tiles are updated | **Put back LG's Home screen** on the Apps tab, or `tvwebctl restore-home` before uninstalling |
| Screen-time limits | While on in the System tab, shows toasts and, at a limit, switches the TV or its screen off or goes to Home | Switching them off |
| Bluetooth off while the TV is off | Only while switched on (System tab, webOS 11 with Quick Boot): as the TV goes to Active Standby, `systemctl stop webos-bluetooth-service asc`, noted in `/tmp/tvweb-bt-stopped`; as it comes back on, or at the server's first reading of it on, `systemctl start` of the same. The setting is kept in `/var/lib/tvweb/bt-standby.json` | Switching it off starts the services at once; a restart of the TV starts them too |
| Device type of an HDMI input | Only for an input given one on the System tab: sets the icon LG's input manager keeps for it (`com.webos.service.eim/setDeviceInfo`), with the name it has, which also sets PC mode (`hdmiPcMode`), and again when the TV goes back to its plain icon. The choice is kept in `/var/lib/tvweb/input-types.json` | **Set by the TV** gives the input its plain icon back. Left as it is when Glasshouse is uninstalled, as if chosen in LG's menu |
| 120 frames a second (`screen120Hz` in `config.json`) | Only while switched on, and only where LG's graphics driver is the one known, checked by its own instructions: one number of the driver's in the running kernel's memory, written through `/dev/mem` or `/dev/lg/sys0` (on Linux 6.12 where `/dev/mem` is absent), as it is switched on and a minute after Glasshouse starts. The first time the TV is then in standby, `surface-manager-daemon` is started again with `QT_QPA_UPDATE_IDLE_TIME=0`, or on Weston (webOS 11) with a `/run` copy of `surface-manager.sh` and `weston.ini` setting `repaint-window=16`, and with `"all"` also `webapp-mgr` with `--disable-frame-rate-limit`, from files under `/run`. `/var/lib/tvweb/screen-120hz.json` notes a change on trial | Switching it off puts the number back at once, and a restart of the TV the rest |
| USB power | Only while set to anything but On (System tab): the power switch of each socket ticked, `/sys/class/gpio/gpio<n>/value`, is set to 0, except for a socket with a device the TV is using, and noted in `/tmp/tvweb-usb-off`. The numbers come from LG's `libdile_gpio`, and which socket is which from `/etc/usb_port_map_*.conf`, or on an OLED65C17LB, OLED65C1PUB or OLED65B8SLC, which have no such file, from a list in Glasshouse. The choice is kept in `/var/lib/tvweb/usb-power.json` | On powers them again at once, as does stopping or uninstalling Glasshouse, or a restart of the TV |
| Remove LG-pushed apps | On by default, and while on in the Apps tab, keeps its setting, initial stub baseline and removal history in `/var/lib/tvweb/pushed-apps.json`, watches `/media/cryptofs/apps/usr/palm/applications`, and automatically removes newly pushed removable internal stub apps (`type: "stub"`, `internalInstallationOnly: true`, `removable: true`) through `com.webos.appInstallService/remove` | Switching it off on the Apps tab |
| Screen saver gallery preview | Installs a hidden preview app for the chosen runtime on first use. The app draws an overlay above the current source for up to 30 seconds. Its temporary copy of the screen saver is cleared at dismissal or the next server start. | **Close preview**, remote input, or the preview timer |
| Replacement screen saver | Bind-mounts over the built-in screen saver app: one of Glasshouse's, one added on the TV, or an installed homebrew app's, whose QML file is copied in. Pelagia and Fireworks draw their 3D scenes locally with the graphics processor. Each QML screen saver has a black `Rectangle` added as the last child of its window wherever the brightness needs a layer. The brightness is kept as a percentage in `.tvweb-brightness`, where `dim` and `bright` read as 65 and 100. A Home Assistant screen saver's chosen entities, labels and value colour are kept in `/var/lib/tvweb/screensaver-entities.json` and `/var/lib/tvweb/screensaver-colors.json`, and changes to a screen saver's own settings in `/var/lib/tvweb/screensaver-settings.json`; while one shows, the server reads those entities from the Home Assistant address set on the Home Assistant tab, with the token kept in `config.json`, which never reaches the screen saver's QML. Experimental on webOS 12 and later, where the replacement is untried: turned on from the Screensaver tab, or under Server → Advanced → Experimental features. On webOS 10 and 11, where the built-in one is a Flutter app, a switch the app manager does not take without a restart is undone, rather than the app manager restarted. On webOS 2, where the built-in one is a native program and the app manager can neither reread one app nor be nudged, it is restarted for each switch to or from LG's, and at boot when one is chosen; `import QtQuick` newer than 2.2 is staged as 2.2, the most its Qt 5.2 has, and the saver goes in as `qml/glasshouse-saver.qml` under a `main.qml` that shows a plain clock where it fails to load. A screen saver on screen during a switch is closed with a Back key press first, and the new one asked for once the switch is done. At boot, a mount another app's boot hook put over the app, such as Aerial's, is taken off before the chosen one is mounted again. On webOS 10 and later, a screen saver that plays video, such as Aerial's, puts the screen saver app in the screen manager's manual mode, which keeps it from being ended as its video starts; any other puts it back to automatic. The mode is sent again each time the server starts | Choosing the stock screen saver |
| Custom No Signal screen | While **Just “No Signal”**, **Disconnected cable**, **Picture frame**, or an installed community No Signal screen (`user-<id>`) is on in the Inputs tab, bind-mounts a copy of the input app's `Screensaver.qml` (`com.webos.app.inputcommon`, under `qml/UserInterfaceLayer/Containers/BgViewLayer` on webOS 9 and `qml/TvComponent/ScreenSaver` on webOS 4) from `/var/lib/tvweb/nosignal/`, saving LG's unpatched `Screensaver.lg.qml` alongside it so switching between modes can update the mounted file in place: **Just “No Signal”** leaves out the animated picture and the line of advice, **Disconnected cable** hides the “No Signal” heading too and draws a crossed-out HDMI socket on a `Canvas` in the same drifting column, **Picture frame** overlays Art's pictures behind the drifting box, and a community screen injects a full-screen QtQuick `Loader` pointed at `/nosignal/<id>/<main>` on `127.0.0.1`. On webOS 9 and later, where those lines are present, it also disables LG's No Signal Image photo slide (`PhotoSlide`) and keeps the drifting box visible for No Signal even when LG's No Signal Image setting is on. Mounted again at each server start, as a mount does not outlive a reboot. The input app is restarted to load it, once no input with a picture is on screen and no input is open behind an app (#1755); an input with nothing coming in is opened again after it, as webOS 9 closes it, once Home has opened (about 1 s later, an input opened before then being closed with it; after 5 s where the input stays, and not where another app has come in front), provided it is still in front just before the restart, so that it is not put back over Glasshouse Home opened on a wake. Where `/proc` shows which input app process runs each input and when it started (webOS 11 runs one per input, and preloads some in the background), only processes started before the file last changed are stopped, by pid, and only an input in one of them holds the restart back; with none left, nothing is restarted. Each time the file changes, the input app's CRIU checkpoints (`/tmp/checkpoint/com.webos.app.inputcommon` and its copy in `/mnt/lg/cmn_data/checkpoint`, with `hash_check_com.webos.app.inputcommon`) are deleted, as webOS 9 restores its inputs from one made early in the boot with LG's file loaded; the TV makes a new one from the next fresh start, and a process restored from one counts as started before the change. Not offered where the TV's file does not have each expected QML anchor exactly once. The setting is `/var/lib/tvweb/nosignal_plain` | Switching back to **LG's screen**, which unmounts the copy and restarts the input app the same way, or a reboot after uninstalling |
| Hide the input launch banner | While **Hide the input launch banner** (`inputs.hideBanner`) is on in the Inputs tab, bind-mounts a copy of `com.webos.app.inputcommon`'s `qml/UserInterfaceLayer/Containers/MainViewLayer/InputBanner/InputBanner.qml` (loaded lazily after webOS 9's CRIU snapshot restore) from `/var/lib/tvweb/inputbanner/`, keeping `opacity: 0` and calling `interfaces[C.NAME_INBANNER].hide()` whenever `isLaunchingBanner` opens so the automatic launch banner never shows on HDMI input switches (Live TV and manual OK / Info banners stay untouched). Mounted again at each server start, as a mount does not outlive a reboot, and restarts the input app through `lib/nosignal`'s safe restart path. Offered only where `InputBanner.qml` contains `onVisibleChanged: {` exactly once (webOS 9+) | Switching **Hide the input launch banner** off, which unmounts the copy and restarts the input app, or a reboot after uninstalling |
| Switch-off picture | While **Switch-off picture** (`switchOffPicture` in `config.json`) is **Old tube TV** on the System tab, bind-mounts a drawing of Glasshouse's own from `/var/lib/tvweb/switchoff/` over the compositor's `/usr/lib/qml/MasterBrand/MasterBrand.qml`, LG's logo at switch-off. LG's file is not touched or copied. Mounted again at each server start, as a mount does not outlive a restart. **Old tube TV** and **LG logo** set LG's own LG Logo Display on, **Off** sets it off. Offered only where LG's file is there and works the way the drawing needs (webOS 9.2.2 so far) | Choosing **LG logo** or **Off**, which unmounts it; or restarting the TV without Glasshouse. The compositor keeps a file it has loaded, so the one before can show until the TV restarts |

## Changes that stay

These go through LG's own services and persist like any change made in the TV's
menus. Uninstalling the dashboard leaves them as they are.

| Change | Note |
| :----- | :--- |
| Uninstalling an app | Permanent; reinstall it from the LG Content Store |
| SSH keys added or removed on the Server tab | In `/home/root/.ssh/authorized_keys`. Deleting the file there gives root the password `alpine` from the next boot. Uninstalling leaves the file as it is |
| Installing an app | Installed as a developer app; remove it from the Apps tab or the Homebrew Channel. Its services stay elevated to root if that was chosen |
| Picture mode, energy saving, sound output, Quick Start+, Home Auto Launch (`general.homeAutoLaunch`), updating store apps automatically (`option.appUpdateMode`, `auto` or `manual`; LG's menus hide it), sleep timer, Quick Access keys, 12-hour clock (`timeFormat` in `systemservice`) | Ordinary TV settings |
| Quick Access keys | `magicNum1` to `magicNum9` in the settings service's option category. What LG had on each key, before Glasshouse first changed it, is kept in `/var/lib/tvweb/quickaccess-lg.json`; **As LG has it** on the Remote tab, `tvwebctl restore-keys` and the Homebrew Channel uninstall write it back, or, for a key changed before it was kept, `resetSystemSettings` gives LG's default |
| Pointer speed and size (`pointerSpeed` and `pointerSize` in `option`), on the Remote tab | The values LG's own Pointer options menu writes, and nothing else; LG's menu shows the change, and setting it back there or here undoes it. Uninstalling leaves the last value |
| Debug log upload and fault log upload (`dbgLogUpload` and `faultLogUpload` in `option`), on the Privacy tab | Ordinary TV settings, read by LG's diagnostics uploader before it sends anything. LG's own menus have no switch for them. PmLogDaemon writes `dbgLogUpload` at each boot from LG's server's answer, so one switched off here is recorded in `/var/lib/tvweb/lgsettings-held.json` and written off again 60 s after each server start, at each switch-on and hourly, after a read finds it on; switching it back on drops the record. Uninstalling leaves the setting as last written and LG's next boot write stands |
| Consent flags and Live Plus switched off on the Privacy tab | `eulaStatus` flags and `option.livePlus`, ordinary TV settings that LG's software can turn back on. Each one switched off is recorded in `/var/lib/tvweb/privacy-held.json`, and written off again 60 s after each server start, at each switch-on and hourly, after a read finds it on; switching it back on drops the record. On webOS 2, which has the flags but no `eulaInfoNetwork`, a flag is written on its own. Uninstalling leaves the settings as last written |
| LG's picture settings on the Picture tab | Ordinary TV settings, for the input and picture mode on screen, written as LG's own menu writes them, marking the mode as adjusted. LG's **Reset** for the mode puts them back |
| Dim the picture while muted, on the Audio tab | While the sound is muted, `backlight` (OLED light on an OLED) of the input and picture mode on screen is lowered to 1, and put back on unmuting, when the TV switches off or when the setting is switched off. What each had is kept in `/var/lib/tvweb/mutedim.json` until then, so it is put back at the next start if the server stopped or the TV lost power while muted. Uninstalling while the picture is dimmed leaves it dimmed: unmute first, or set the brightness in LG's Picture menu |
| Reset picture mode on the Picture tab | When pressed and confirmed, the settings service's `resetSystemSettings` for the `picture` category with the dimension on screen (input, picture mode, and `_3dStatus` on webOS 4), then `pictureSettingModified` for that mode set to false, as LG's own Reset does. LG's defaults are read with `getSystemSettingFactoryValue`, which changes nothing. Cannot be undone; changing the settings again sets them |
| Picture profiles on the Picture tab | When one is used, by hand or at the time of day it was given, or undone, ordinary TV settings: the picture mode, then those of its settings that differ, for the input on screen, with the mode marked as adjusted as LG's menu does. The profiles, and what the last one replaced, are kept in `/var/lib/tvweb/saved-pictures.json` | **Undo last change** on the Picture tab, or **Reset** there for LG's defaults |
| LG settings restored from a backup | Sound, device, HDMI and ad settings, set as the dashboard sets them one by one. Undone by changing them back, or by restoring a backup made before |
| Screen Shift, Logo Luminance Adjustment | OLED panel settings in the TV's own menus |
| Global Stress Reduction and Temporal Peak Control | OLED burn-in protections. Switching one off asks for confirmation, and neither is exposed to Home Assistant. Not switched back on by uninstalling |
| Glasshouse Home | The IPTV guide stores its Compact or Detailed layout, text size and live preview choice in `home.json` as `guideView`, `guideTextSize` and `guidePreview`. Only the preview can follow Glasshouse Home. A black playback banner chosen in 0.191.0 or 0.192.0 stays as `playbackBanner` in the same file until a colour is chosen on the Appearance tab. Home and the three bars share a colour choice (`surfaceTone` in `home.json`). On webOS 2, 3, 4, 5, and 6, on webOS 8 from 8.4, and on webOS 7 and 10 builds named webOS TV Lite (`webos_name` in `/var/run/nyx/os_info.json`), Glasshouse Home runs as a standalone app (`com.tvweb.home`) with the Home key directed to it by the remote key filter (`remotekeys-filter.js`), and is kept loaded in the background (`preload: full`) while Glasshouse Home and the TV are on so the first Home press after a boot or close opens without a cold start. Its app is reinstalled at server start when a release changes its loading page, splash or icons. The names, order and icons of the apps and inputs Home last showed are kept in `early/` in that app's folder, and in that of the input the TV starts on (`com.tvweb.homeinput`), about 300 KB each, for the next cold start; while it is in front, which a reinstall would close, that waits until another app is. Where the filter cannot take the Home key, the switch-on fails and the app it installed is removed again. webOS 3 has no remote key filters, so nothing is written to them: while Glasshouse Home is on, `bin/homerelay` holds the Magic Remote's input device (`LGE M-RCU - Builtin [0]`) exclusively and writes every other key into its sibling (`[1]`), and where `LGE RCU` and `LGE Simple Premium` are present, holds the standard IR remote (`LGE RCU`) the same way and writes its keys into `LGE Simple Premium` (briefly dropping the IR grab for keys `LGE Simple Premium` lacks, taking it back on key-up or after 5 s). A short Home press on either remote launches `com.tvweb.home`. It lets go of the remotes 2 s after the server stops sending it keepalives (with a 10 s grace after waking from Quick Start+ suspend), after three quick Home presses, and when Glasshouse Home is switched off; nothing is written to the TV. Where `LGE Simple Premium` is absent, the standard remote's Home button is read from its input device instead, and a short press launches `com.tvweb.home` over LG's ribbon. On webOS 5 and 6, running standalone avoids the sam restarts and bind-mounting over LG's Home that break Widevine DRM, ESN, and HDMI EDID audio. On webOS 7, 9, 10, and 11, other than those webOS TV Lite builds, while switched on, bind-mounts `/var/lib/tvweb/home-takeover`, the Glasshouse Home app under LG's Home's id `com.webos.app.home`, over `/usr/palm/applications/com.webos.app.home`, from the boot hook and at server start, and stops LG's Home process so the TV opens the mounted app. The mount does not survive a reboot. While it is on, `glasshouse.remoteKeys` also carries `starting`, the message the remote key filter shows when Home is pressed before Glasshouse Home is in place after a cold start, for at most 90 s after the filter loads; every release to LG's Home removes it, including stopping the server and SSH recovery. Making sam read it again uses LG's blocked-app list on webOS 7 and 9, and a block and release of `com.webos.app.home` on webOS 10 and 11 (below). On webOS 7, where sam takes neither the nudge nor a block and release, Glasshouse Home's switch restarts it (#1412). Where sam restarts (that, and tile hiding on webOS 3 to 6), the units that require sam are started again after it, and LG's HDMI input service (`extinput-integration`) restarted once sam answers, since it follows the app in front only through the sam it started with. When restoring an HDMI input after a restart or during boot, the receiver status (`/proc/lg/hdmi20/portN/status`, or `/proc/lgtv-driver/hdmi_status/hdmi.pN` on Realtek boards matched by `hwport`) is checked for an active PHY lock or connection signal, avoiding auto-switching to an inactive or sleeping source. On upgrade or restart, sam must also report the home category; otherwise LG's files are put back and the switch reports failure. While it is on and Quick Start+ (`option.quickStartMode`) is off, LG's `general.homeAutoLaunch` is set to `off`; it is put back when Quick Start+ is found on, at server start and at each switch on or off, with its value and `checkHomeAutoLaunchValue` (which LG turns from `default` to `user` on any write) kept only when changed, as `lgAutoLaunch` and `lgAutoLaunchCheck` in `home.json` and put back on switching off; where it was `on`, or where nothing is held and `general.homeAutoLaunch` is `on` (Quick Start+ on), the boot hook launches `com.webos.app.home` (or `com.tvweb.home` on webOS 3-6) once mounted, after a power-on reason in LG's `fullHomeBootingPowerOnReasons`, while the input bootd started on, or LG's Home's id, which sam reports in front once the hook has stopped LG's Home (a QNED72B6B, webOS 11.1), is still in front, and the server does the same on a wake from Active Standby, 4.5 s after it so that the input has had the screen back first, and once more if the input takes the screen back from it within 4 s, unless a source choice, standby, switch-off or server stop cancels it. On webOS 5 and 6, where an earlier takeover release saved `lgDefaultHome` in `home.json`, the setting is restored at server start and cleared. A refused takeover restores auto launch, and switching off waits for pending settings work before restoring it. **Use LG Home** on the Home tab, or `tvwebctl restore-glasshouse-home`, unmounts it; `tvwebctl stop` and a server failing three times in ten minutes do too, leaving it switched on for the server's next start. On webOS 3-6, where the view stops beating, `com.tvweb.home` is closed through WebAppMgr (`killApp`) and opened again, so its page loads afresh. Elsewhere, where the view stops beating, or sends no heartbeat within 5 s of a short Home press with nothing else opened since, and WebAppMgr is not running, `systemctl start webapp-mgr.service` starts it again (with WebAppMgr running, a press is given 20 s before LG's Home has the place). Opened after a wake, or by the boot hook, which writes `/tmp/glasshouse-home-opened-at-boot` for the server to delete as it starts, the same is done where its page has not asked the server whether it is up within 20 s, or where it has but the view sends no heartbeat within 90 s; its unit restarts it only after a crash, so a stop by SIGTERM leaves every web app unable to open until the TV restarts. The layout is in `/var/lib/tvweb/home.json`, and the apps, inputs, channels and cards its rows were last built from in `/var/lib/tvweb/home-lists.json`; when each tile was last opened, for rows set to Last opened, is in `/var/lib/tvweb/home-recent.json`, deleted once no row uses it. Earlier builds installed the developer app `com.tvweb.home` and pointed `defaultApps.home`, `lastInputApp`, `physicalLastInputApp` and the remote key filter's Home at it; a newer server puts back whichever of those still name it and removes the app (on webOS 3-6 `com.tvweb.home` is kept and used as Glasshouse Home's standalone app). On webOS 10 and 11, while it has the place, the preload manager is told not to keep LG's Home loaded (`setPreloadPolicy`, not saved, so a restart without Glasshouse Home has LG's as it was, sent again on wake and each minute while the screen is on, since the preload manager forgets it when it restarts); on webOS 11 an LG Home that starts anyway is also stopped. Both end with the place. On webOS 11, with Refocus Home chosen, the hidden overlay app `com.tvweb.wakefocus` is installed (reinstalled at server start when a release changes it), loaded as the TV goes to standby, launched 0.25 s after a wake and closed 0.25 s later; Reopen Home closes and opens Glasshouse Home instead. The choice is `remoteWakeFix` in `home.json` (`off`, `reopen`, or `focus` by default); until it is first saved, the earlier `reopenAfterWake` switch is read as `reopen` or `off`. Uninstalling Glasshouse from the Homebrew Channel switches it off before deleting the server; a failed switch-off keeps the server for retry |
| Size of Glasshouse's apps | On a TV that is not 4K, on webOS 3 to 6, Glasshouse's own apps are installed with `"resolution": "1280x720"` in their `appinfo.json`, the size LG draws apps at there. The server asks the TV whether it is 4K at each start (`getSystemInfo`, `UHD`) and keeps the answer in `/var/lib/tvweb/app-size`; a 4K TV (or webOS 2 and webOS 7+) has no such file. The app installed from the Homebrew Channel has its own `appinfo.json` changed in place, which the TV reads at its next restart |
| Start on Glasshouse Home (experimental) | An app of Glasshouse's, `com.tvweb.homeinput`, with no tile of its own, registered with LG's input manager as an input (`com.webos.service.eim/addDevice`, `MVPD_IP-com.tvweb.homeinput`) named after the launcher it opens (`setDeviceInfo`) and listed in LG's own input list, and made the TV's last input (`setLastInput`) at each switch-off. It opens the TV's Home itself after two minutes without an answer from the server. `/var/lib/tvweb/home-input-on` marks it added. Switching it or Glasshouse Home off, uninstalling, `tvwebctl stop`, and a server the watchdog gives up on take the input away (`deleteDevice`) and set the last input back to the last physical one; uninstalling removes the app too |
| Start on Glasshouse IPTV (experimental) | The same app and input as Start on Glasshouse Home, named Glasshouse IPTV. It is made the TV's last input at each switch-off, and the last physical input is made the last one again once the TV is on. `start.js` in the app's folder names that input, which the app opens itself where the server does not answer within a minute. With Glasshouse Home on, LG's Home auto launch is also kept off, whatever Quick Start+ is set to, and put back as it was once this or Glasshouse Home is off, but not by `tvwebctl stop`. Switching it off, removing the Glasshouse IPTV app, uninstalling, `tvwebctl stop`, and a server the watchdog gives up on take the input away |
| Hide LG's Home | LG's own setting that opens its Home at power-on (`homeAutoLaunch`) is kept off, whatever Quick Start+ is set to, and what it was is kept in `home.json`. None of LG's files are changed | Put back as it was once this or Glasshouse Home is off, unless Quick Start+ is off or the TV starts on Glasshouse IPTV, for which it is kept off too, but not by `tvwebctl stop` |
| Hide LG's Home while the TV starts (releases up to 0.202.0) | On webOS 9, an empty layout in LG's Home's files in `/mnt/lg/cmn_data/manifest`, with the files there before kept in `/var/lib/tvweb/home-takeover-lg-layout`. On webOS 11, a copy of Glasshouse Home's app, versioned 99.0.0 and marked with `.glasshouse-home`, in `/media/system/apps/usr/palm/applications/com.webos.app.home`. Neither is written any more | Undone as Glasshouse Home takes its place, and whenever LG's Home gets its place back: the files are put back and LG's Home's checkpoints in `/tmp/checkpoint` and `/mnt/lg/cmn_data/checkpoint` deleted, and the copy versioned 0.0.1, so LG's Home is back from the next restart, then deleted once the app manager no longer runs it. If Glasshouse can no longer run, [Launchers](../../dashboard/launchers.md#switching-it-on-and-off) has the commands |
| Custom launcher | A launcher uploaded on the Home tab is unpacked to `/var/lib/tvweb/home-launcher/apps/own`, and which is kept, a web address given instead, and which launcher, if any, is chosen in Glasshouse Home's place (that one, or Glasshouse Minimal, which comes with Glasshouse) are in `/var/lib/tvweb/home-launcher/launcher.json`. While chosen, the app that holds LG's Home's place for Glasshouse Home opens it instead of Glasshouse Home's view; nothing else on the TV changes. **Remove** deletes its folder. A launcher from the first release, in `/var/lib/tvweb/home-launcher/app`, is moved there once |
| Launcher accent | Glasshouse saves the chosen accent with that launcher's entry in `/var/lib/tvweb/home-launcher/launcher.json`. It supplies the colour when serving the launcher's start page. Restoring the default or removing the launcher clears the saved colour. |
| Launcher wallpaper | A replacement picture or solid colour for an opted-in launcher is stored as `/var/lib/tvweb/home-launcher/state/<id>.jpg`. Only the chosen launcher’s declared wallpaper is replaced when served. **Restore original** or removing the launcher deletes the replacement. The packaged artwork and Glasshouse Home wallpapers stay intact. |
| Community catalog | **Download** in the Home launcher picker installs Prism 3D, Solstice or Meridian from the default catalog. Extra catalogs cannot supply these three launcher IDs. URL installs with matching names use a separate ID prefixed with `custom-`. Catalog state is kept in `/var/lib/tvweb/community.json`. Community screen savers unpack to `/var/lib/tvweb/screensavers/<id>`, community No Signal screens unpack to `/var/lib/tvweb/nosignals/<id>`, and community launchers unpack to `/var/lib/tvweb/home-launcher/apps/community-<id>`. **Remove** deletes the installed folder and its entry in `community.json`, and switches back to LG's default if the item was active |
| Remote keys | Once a key is changed on the Remote tab, `/var/lib/tvweb/remotekeys-filter.js` is named first in the configd key `com.webos.surfacemanager.keyFilters`, ahead of LG's own filter files, which are not touched, and the mappings are kept in a configd value of its own, `glasshouse.remoteKeys`. What holding a button does is kept there too. A Home Assistant mapping sends a press or paired hold start/stop through a TV-only local endpoint to MQTT, consuming the key on the TV. Press events retain the original button name; hold events use the button name followed by `_hold_start` or `_hold_stop`. A short press of a streaming button that has a hold and is otherwise left to LG is pressed again by Glasshouse on the remote's input device. A keyboard's F-key, set under Keyboard keys on the Remote tab, is kept in the same map as `kbdF1` to `kbdF12`, and the filter takes `Qt.Key_F1` to `Qt.Key_F12`; LG's `mapping_info` list has no keyboard keys, so an F-key is never set there. configd keeps both across reboots. Where the filter runs, the keys set are also set in LG's own list of streaming buttons, the settings service's `other.mapping_info`, which LG's wake path reads when such a button is pressed with the screen off (it opens the app the list names for the button, from `com.webos.platformstarfish` with mode `hotKey`, whatever the filter does): the entry of a key set to Nothing, an action, a media key or one of Glasshouse's bars is switched off, and the entry of a key set to an app or an input opens that app. LG's own entries are kept in `/var/lib/tvweb/remotekeys-lg.json` and put back for **As LG has it** and by `tvwebctl restore-keys`, and the list is followed and set again when LG writes it back. A TV with no such list is left alone. A key set to a media control sends that key through the network input service when pressed; a key set to Play / Pause sends pause while the TV's own player is playing and play for any other player state, from a `com.webos.media/getForegroundAppInfo` subscription (`com.webos.service.acb`'s on webOS 4) the filter opens only once such a key is set (reopened after a drop), and off a player it sends OK on an HDMI input, where HDMI-CEC carries it to the device, and play elsewhere. A Guide key set to the Glasshouse IPTV guide launches the Home key's app with `{ glasshouse: "guide" }` while Glasshouse Home's own view is in Home's place. Otherwise, with Glasshouse Home off or Minimal or a custom launcher chosen, it launches the Glasshouse IPTV app, `com.tvweb.iptv`, named as `guideApp` in `glasshouse.remoteKeys` and installed for it if missing. That app is not preloaded, and closes itself once the guide and any channel opened from it are left, or another app comes in front. A key set to Brightness up or down has the filter read and write the picture category's `backlight` in the settings service, one step per press, 10 points or the **Brightness step** set on the Remote tab, which is kept as `brightnessStep` in `/var/lib/tvweb/remotekeys.json` and sent to the filter in `glasshouse.remoteKeys`, repeating while held. On webOS 4, where the filter's `XMLHttpRequest` reaches the server but its answer never reaches the filter, the server tells the filter so with `serverHolds: true` in `glasshouse.remoteKeys`: the filter then only posts each press and release to `/api/remotekeys/brightness/hold`, and the server writes the steps, repeats them while the key is held and opens the bar's app itself. Where the filter runs, a Brightness key also puts the input bar's app (`com.tvweb.inputbar`) on the TV, as a key set to the input bar does, and the filter opens it with `{ glasshouse: "osd", kind: "brightness", level, style }` once for each press; its page reads the level and the style from `/api/remotekeys/brightness` while the key is held, which the server answers from a subscription to the settings service's `backlight`, started by the first ask and stopped 30 s after the last, and from a read of the settings service while that has not answered. The style is `lg`, a vertical bar at the right edge laid out like the compositor's own volume bar (`StarfishVolume.qml`), `horizontal`, a pill low on the screen, `vertical`, the same pill upright at the right edge, or `none`, which opens no bar and leaves the app off the TV unless an input bar key needs it. Where the filter runs in the compositor (webOS 10 and below), any bar is drawn there while a Brightness key is set: the filter makes it once as a QML item, `glasshouseBrightnessBar`, in the layer LG's volume view is in, and shows it for each level written, opening no app. The `lg` look uses LG's own bar images, read from `/usr/lib/qml/WebOSCompositor/images/`, where all of them load and the volume view holds LG's volume bar, and the same layout drawn with shapes where they do not; the pills are drawn. A bar at the right edge closes LG's volume bar early when it shows, and LG's volume bar or mute icon opening hides it; LG's mute icon is never closed. While **Show the sound system's volume** is on (Remote tab, kept as `speakerVolumeBar` in `/var/lib/tvweb/remotekeys.json` and sent to the filter as `speakerBar` in `glasshouse.remoteKeys`), the filter is put in the chain even with no key set, and the same item draws a receiver's or soundbar's level: the server follows LG's CEC message log (`/tmp/var/log/cecmessages`, read only) for the <Report Audio Status> it sends at each change (ignoring 0x7F, unknown, and the reserved 101 to 126), stepping the last one by each Volume Up or Down the TV sends it, which a held key sends faster than the receiver reports, and, only while the settings service's `soundOutput` is `external_arc` or `external_arc_sound_mode_sync` (eARC included), which it subscribes to, writes the level to a configd value of its own, `glasshouse.speakerVolume`, as `{ level, at }`, which the filter subscribes to. Any other output, and switching it off, write `level: -1`, and the filter then leaves LG's volume bar alone; so does the filter while the setting is off, whatever `glasshouse.speakerVolume` holds. A level written in the last 4 s is drawn at once with LG's speaker picture (`ic_speaker.png`, or a drawn speaker where it is missing), and while LG's volume bar is `exterior`, its opening shows the last level in its place, LG's bar shrunk to nothing (its `scale`) until it closes, and given its size back before the item is taken off. While a speaker level is known the item stays on the compositor with no Brightness key set; `glasshouse.speakerVolume` stays in configd after an uninstall, read by nothing. **Volume display** (Remote tab, kept as `volumeStyle` in `/var/lib/tvweb/remotekeys.json` and sent to the filter as `volumeStyle` in `glasshouse.remoteKeys`) draws the TV's own volume in the same item, as `dial`, a ring at the right edge, or `slim`, a thin bar low on the screen, in place of LG's bar; `lg`, the default, leaves LG's bar alone. It is offered only where `/usr/lib/qml/WebOSCompositor/views/volume/StarfishVolume.qml` exists and reads `LS.audioService.volume` (not webOS 4, whose views are built into the compositor, nor webOS 11), and puts the filter in the chain with no key set. The filter reads LG's audio service (`LS.audioService` from `WebOSCompositorBase`, as LG's volume view does) and, while LG's bar shows a level (`volumeBarVisible`, not muted, not `disabled`), shrinks LG's bar as for a speaker level and shows the level out of `volumeMax` until LG's bar closes; LG's mute and not-controllable icons are left as they are. A receiver's level is drawn in the chosen look too. While the look is not LG's and **Dimmer in HDR** is on (kept as `volumeHdrDim: false` in the same file when off, and sent as such), the server reads `/proc/lg/pe/hdr_status` once a second and writes whether the picture is HDR to a configd value of its own, `glasshouse.volumeHdr`, on each change, which the filter subscribes to; Glasshouse's volume looks are then drawn at 60% brightness. Brightness levels and LG's own pictures are never dimmed. `glasshouse.volumeHdr` stays in configd after an uninstall, read by nothing. Not offered on webOS 11, where the filters are native. The item is taken off the compositor again when the keys are cleared (**As LG has it**, `tvwebctl restore-keys`), and a newer copy of the filter replaces one left over. Where it cannot be made, because there is no volume view to place it in or the QML fails, the app opens; only webOS 10.3.0 has been seen to look right; all but `lg` are kept, as `brightnessBarStyle` in `/var/lib/tvweb/remotekeys.json`, and `horizontal` and `vertical` also as `osdStyle` in `glasshouse.remoteKeys`. The app is removed when no key needs it. **As LG has it** on every key empties the mappings and leaves the filter passing every key on; `tvwebctl restore-keys`, which uninstalling from the Homebrew Channel runs, takes the entry out and deletes the file. configd cannot delete a value, so `glasshouse.remoteKeys` stays behind as an empty map. An uninstall by hand without it leaves an entry naming a file that is gone, which the compositor skips, and LG's filters handle every key. On webOS 11, where the key filters are native, LG's own values are changed instead: a streaming button's entry in the settings service's `other.mapping_info` (including Ivi, Okko, Kinopoisk and LG Shop), the ? button's `other.customShortPress` and `other.customLongPress`, and the configd values `com.webos.keyaction.tvGuide` and `com.webos.keyaction.inputHub`, with what each held kept in `/var/lib/tvweb/remotekeys-lg.json`. LG writes `mapping_info` back at each switch off and on, and the server sets it again; after a wake from standby it writes the list twice, once with `launch_param` changed, so LG's launch library takes it up. **As LG has it** writes LG's value back, and `tvwebctl restore-keys` writes them all back and deletes the file. While the AI button is set, LG's voice assistant (`voiceconductor.service`) is switched off as a background service is, and switched back on for **As LG has it** and by `tvwebctl restore-keys`. A Netflix, Prime Video or Home Hub button set to Screen off, Brightness up or Brightness down has its `mapping_info` entry switched off as for Nothing, and the server answers the press from the system log; Brightness reads and writes the `backlight` key of the settings service's picture category, one step per press, 10 points or the **Brightness step** set on the Remote tab, kept as `brightnessStep` in `/var/lib/tvweb/remotekeys.json`. While the Alexa button is set, `amazon.alexa.view` is blocked with `blockSystemApp` and released the same way; where sam refuses the block because the view has a launch point, the block is forced (`forceBlockSystemApp: true`), which takes the launch point away until the release, and a launch point that was hidden is hidden again after it, and toasts are switched off for 4 s after each press, with `/var/lib/tvweb/remotekeys-toasts-off` there meanwhile; the server's start switches them back on if it finds it. Whether the Remote tab folds to the remotes in use is kept in the same file as `remotes` when off, and changes nothing on the TV. A key set to **LG signal info** is kept as `action:signalInfo` in the same map and the filter takes it like any key; a press opens LG's own signal info overlay (`com.webos.app.tvhotkey`, VRR and HDMI details) by launching it through the application manager with `activateType: freesync-info`. The **LG signal info** button under Picture on the Control tab opens it the same way, or closes it with `activateType: hide-force` while it is up, which the server reads from the system log (`/var/log/messages`, read only): the compositor's last `NL_VSC` line for the app's window, if it says visible and is under 2 minutes old, after which LG's app closes the overlay itself. Setting the key to another choice, or **As LG has it**, removes the assignment; nothing else is written for it |
| WOW Orchestra badge | The Dial, Slim bar and Glass pill read the stock volume view's live `harmony` flag and draw a badge with the current volume display's colours. |
| Frame rate on screen | While it is on, the filter above is in the TV's list of key filters even with no key set, and `frameCounter` is in `glasshouse.remoteKeys`. The text is drawn by the TV's compositor from memory and goes when the setting is switched off. |
| Sound system volume on webOS 11 | While **Show the sound system's volume** is on and the sound goes out over ARC, the configd value `com.webos.surfacemanager.volumeOSD` is set `false`, which hides LG's volume bar and mute icon, and the input bar's app (`com.tvweb.inputbar`) is installed to draw the level; its window, a floating one, stays open meanwhile, transparent and taking no keys, until the TV goes off. The value is set `true` when the sound leaves ARC, the setting is switched off or the server stops; `/var/lib/tvweb/volume-osd-hidden` marks it hidden, so the next start, `tvwebctl stop` or `tvwebctl restore-keys` puts it back, also after a server that was killed. |
| Volume buttons for a Sonos or Bose soundbar | On webOS 5 and later, with **Show the sound system's volume** on: while a paired Sonos or Bose soundbar answers, `bin/homerelay` holds the Magic Remote's input device (`LGE M-RCU - Builtin [0]`), and the standard remote's (`LGE RCU`) where the TV has `LGE Simple Premium`, and takes Volume Up and Down (`KEY_VOLUMEUP` 115, `KEY_VOLUMEDOWN` 114), which step the soundbar over the network; Home and every other key go on to the TV. While a screen saver shows, a volume key ends it instead, through `com.webos.service.tvpower/power/turnOnScreen`. It lets go when the soundbar stops answering, the sound leaves ARC, the setting is switched off or the server stops. |
| LG's blocked-app list | Where hidden tiles or a screen saver switch use it, it is put back with LG's value but saved as a changed setting, which the TV has no way to remove. It keeps that value if LG's own list later changes with a firmware update or a new country. Not undone by uninstalling |
| LG's blocked system app list | On webOS 10 and later, hidden home-screen tiles, a screen saver switch, and Glasshouse Home block each affected app and release it at once, so that sam reads its manifest again. The block is written to `/var/preferences/com.webos.applicationManager/blockedSystemAppList/<country>.json` and the release takes it out; the file was byte-identical afterwards on a C5. The release is sent even when the block's answer did not come back. Only a run cut short between the two calls leaves the app blocked, and on these TVs the boot hook releases the screen saver and LG's Home at every boot |

Glasshouse Home saves its enabled state before changing the TV's Home. Its settings writes run in order, so switching off restores the snapshot after pending guard writes finish. A late guard read cannot change the restored value.

A refused device tile leaves the next input switch from the remote recorded for every device on that input, in rows set to Last opened.

Choosing a CEC device on Glasshouse Home passes its device ID to LG's HDMI
app, as LG's own input picker does. LG's CEC service selects the device,
which can wake a compatible source and switch a receiver to it. An input
without a usable CEC device ID opens its HDMI port alone.

Switching Glasshouse Home off reports a Home-key restore failure, including a saved mapping that could not be deleted. App removal is refused until the key and Home and start-up settings no longer target it, and is confirmed only after the TV reports the app absent. A missing app found by the guard switches the feature off and restores its saved settings and Home key.

Glasshouse Home's card icons, uploaded from the Home tab or copied over SSH, are PNGs in `/var/lib/tvweb/home-icons` (up to 64 MB together), and its own sound as focus moves is one file, `/var/lib/tvweb/home-sounds/nav.ogg`, `nav.wav` or `nav.mp3`. Both are removed with the server.

Home wallpapers uploaded through the browser go into `/var/lib/tvweb/home-wallpaper-uploads`, one for each time of day, or for **Your own, shuffled** into `/var/lib/tvweb/home-wallpaper-shuffle`, up to 50 under names made on the TV; a set chosen on the Home tab is downloaded from the `v2` tag of `rorygallagher2024/glasshouse-wallpapers` into `/var/lib/tvweb/home-wallpaper-sets/<set>`. Custom HTTP(S) video URLs or Aerial `entries.json` sources their shuffle choice and on-screen settings are kept alongside the wallpaper choice in `/var/lib/tvweb/home-wallpaper.json`; playlist entries are resolved by the TV, and Home and the Video screen saver stream the selected videos muted with timed points of interest as captions. The directories are excluded from packages and rollback copies and removed with the server. Failed LG Home restoration remains visible and retryable on both dashboards.

Home's heartbeat recovery waits while another app's card or a focused overlay such as LG's broadcast Guide covers it. The overlay must be present and focused; checks continue so a view that stays silent after the overlay closes can still recover. A heartbeat received during the window check cancels that recovery attempt.

Glasshouse Home records its first render and frame times in `tvweb.log` when the page loads. While `/var/lib/tvweb/home-trace` exists, it also logs frame and request timings and the server's `luna-send` counts. The [frame trace tool](../testing.md) removes the trace file when it finishes.

Glasshouse Home leaves empty rows out and centres the remaining rows below the clock. Empty rows reappear as movable strips while arranging.

Glasshouse Home's text, accent and tile highlight colours are saved in `/var/lib/tvweb/home.json` and applied to its view within a few seconds. **Use the default colours** clears the choice.

Glasshouse Home's **Last watched**, **App count** and **CEC addresses** switches are saved in `/var/lib/tvweb/home.json`, on unless switched off. Both dashboards edit the same choices, which reach an open Home view through its heartbeat. The source stays hidden until the saved layout loads.

While Glasshouse Home and its picture details (off by default) are on and the TV is out of standby, a read-only `videooutput/getStatus` subscription records the last video each app plays for the plate. It starts before the first Home visit and stops when either is switched off or the TV goes into standby. Recorded videos stay in memory until the server restarts. HDMI signal and picture-mode reads change no TV settings.

The shared switcher reads the TV's recent apps and available snapshots.
The saved `excludedRecents` list in `home.json` omits selected apps from this
panel and blocks their preview images through Glasshouse's recent-image endpoint.
It does not stop webOS taking snapshots or change LG's native Recents.
Close and Close all skip the active picture, hidden apps and inputs. They stop the selected apps through
`applicationManager/closeByAppId` for native apps and WebAppMgr's `killApp`
for web apps, and confirm they have stopped before removing their cards where supported with
`com.webos.service.recent/removeRecent`. A stop that cannot be confirmed keeps
the cards for retry. Home and apps running without a card are left alone.
Snapshot responses are private and must not be cached.

Glasshouse Home's search sends typed queries to LG's catalogue through
`com.webos.service.nlpmanager` and reads item details through
`com.webos.service.sdx` before launching an installed app at the title. Search
is off by default; **Search** on either dashboard's Home section switches it
on and off, saves the choice in `/var/lib/tvweb/home.json`, and while off refuses new searches
and search launches before asking LG. It reads the host of LG's search from
`sdx/getHttpHeaderForServiceRequest`, keeping only the host, and while the
ad blocker's table blocks that host the view hides search and both routes
refuse without asking LG. Pending title lookups recheck before each further
detail read and before launching, so switching Search off or blocking its host
stops them too. Results and launch targets stay in memory. Jellyfin
servers saved under **Search** on the web dashboard, up to five, are kept with
their addresses and API keys in `/var/lib/tvweb/home-jellyfin.json` (readable
by root only), the keys never sent back to the dashboards, and each query also
goes to every saved server's `/Items`; a title found there opens Litefin
(`org.litefin.app`) with the item's Jellyfin id as its launch parameter. LG's
titles wait at most a second for the servers after they arrive. An `https://`
server whose certificate fails the TV's own check is tried once more with
`lib/ca-roots.pem`, as `lib/fetch.js` does.

Aborted package uploads close their staging file even when the abort arrives
before the file opens on Node 0.12, then remove the file.

## Stored calibration files

The OLED Care tab lists the picture calibration files in
`/mnt/lg/cmn_data/external_pqldb` with their size and SHA-256. The files are
opened for reading only. The list carries sizes and checksums, never contents.
Nothing is shown, and `/api/lutslots` reports `available: false`,
where the folder does not exist.

`POST /api/externalpq/getExternalPqData` answers the same call a modern LG
answers, from those files, for a caller that wants the table itself. The body
is `{command, picMode, profileNo?, colorSpace?}` and the route needs the
dashboard token when one is set. `GET_3D_LUT_DATA` and `GET_1D_DPG_DATA` reply
`{returnValue: true, data, dataCount, dataType, source: "stored", file}`, with
`data` the file as base64 little-endian 16-bit values (107,811 for the 3D
table, 3,072 for the 1D table). `source: "stored"` means the file, not the live
picture: a write sent with `dataOpt 0` is not in it, and the slot is the one
the calibration session was started in. When `picMode` matches more than one
file (BT709 and BT2020 cubes) and no `colorSpace` names one, the reply is the
failure `{returnValue: false, errorText: "no file path from tvservice"}` rather
than a guess, as it is for any other command, a missing file or a file of the
wrong size. The reply carries table bytes and is not logged.

## Home-screen app port

Glasshouse Home's page, staged in `/var/lib/tvweb/home-takeover` and mounted over LG's Home, has the port filled in the same way each time the server stages it.

The dashboard's TV app and the Homebrew Channel's app are static pages and open the dashboard at the port in a `var PORT = n; // tvweb:port` line. At every start the server rewrites that line in each installed copy (`/media/developer/apps/usr/palm/applications/com.tvweb.dashboard/index.html` and `.../io.github.rorygallagher2024.lg-webos-dashboard/index.html`) to match `port` in `config.json`. Only that number changes; reinstalling the app brings the default back until the next start.

## Network

The dashboard listens dual-stack on port 8080 (IPv4-only on a kernel without
IPv6), on the whole network unless it is limited
to the TV itself in `config.json` or from Settings on the TV. The Homebrew
Channel installer ignores any leftover `config.json` in the app package and
preserves saved settings. If the server cannot load the saved configuration,
it keeps the dashboard on the TV with controls disabled until the file is
corrected and Glasshouse restarts.

While a phone is being used to enter Home Assistant details,
port 8081 answers a one-time code for up to ten minutes. The server connects out
only to the configured MQTT broker, to the NTP server when one is configured,
and, when update checks are switched on, to GitHub's releases API. Update checks are off by default.

With a playlist on the TV & Radio tab, the server reads it from the provider each
night, fetches logos for added channels and opens streams for playback.
It reads the full guide every six hours. For Xtream channels on Home it asks
for listings every 30 minutes. If all those requests fail, it uses the full
guide and retries the individual requests after six hours. When a channel won't play, the server reads that stream's playlist,
and its first variant's, once an hour at most, to see whether it is protected.

The guide shortcut carries a press ID and a recognised foreground app ID where
the key filter can supply them. On webOS 11 the guide reads the source from the
foreground transition to Home. A second press or Back closes the guide and
launches a recognised source by app ID.

The playback banner can read a channel’s current programme description through
`GET /api/iptv/guide?pl=<playlist>&key=<channel>`. The remote key filter sends
**Programme info** to the foreground Glasshouse Home or Glasshouse IPTV app.

An M3U channel can include one alternate HTTPS HLS address in `glasshouse-fallback`.
The worker stores it beside the private stream data. Only the TV's full-screen
player receives it, and only a reconnect uses it. No extra background check runs.

For a source with extra XMLTV guides, the TV reads those links in order.
It saves them with the playlist, outside settings backups. The Now and next
cache keeps the previous hour separately from upcoming listings and trims
history first when space runs low. For channels
without a playlist logo, the TV can fetch an image from an address in
the guide. Only numeric image cache paths on the same Tvheadend server
can receive the guide login, and those requests cannot follow redirects.

With Glasshouse Home's **Weather** set to **From the internet**, the server
connects to Open-Meteo: `geocoding-api.open-meteo.com` for each place search on
the Home tab, and `api.open-meteo.com` for the chosen place's current weather,
every 30 minutes at most and only while the screen is on. Only the search text
or the place's latitude and longitude are sent. The last reply is kept in
`/var/lib/tvweb/home-weather-internet.json`.

With the **News strip** on, or the **News** screen saver showing, the server
reads each news feed given on the Home tab at most every 10 minutes: a plain
request for the feed's address, nothing else sent. The feed is downloaded to
the system's temporary folder, its titles kept in memory, and the file
removed.

With **Lines from Home Assistant** set to **Entities you choose**, the server
reads the chosen entities from Home Assistant's API, every 30 seconds at most
and only while Home is on screen.

With a collection picked for the **Picture frame** screen saver, the server connects to
the Cleveland Museum of Art (`openaccess-api.clevelandart.org` to pick a
painting, `openaccess-cdn.clevelandart.org` for its picture) or the Rijksmuseum
(`data.rijksmuseum.nl` and `id.rijksmuseum.nl` to pick one, `iiif.micr.io` for
its picture), ESA (`esawebb.org` or `esahubble.org` for a page of the archive
and the image's credit, `cdn.esawebb.org` or `cdn.esahubble.org` for the
picture) or Wikimedia Commons (`commons.wikimedia.org` to pick one,
`upload.wikimedia.org` or `thumb.wikimedia.org` for the picture), one at a time and only while the screen saver asks for more. Requests name Glasshouse and its project page in their User-Agent, as Wikimedia's API rules ask; nothing about the TV or its owner is in them.
**Add a network folder** sends an SSDP search for media servers on the local
network, and a folder added is listed and its pictures fetched over HTTP from
that server, on the local network only. Nothing about the TV is sent
beyond the request itself. The next one or two are kept in
`/var/lib/tvweb/art-cache`, and the owner's own pictures in
`/var/lib/tvweb/art-pictures`, each one's label, where it has one, beside it
as `<id>.json`.

With an Immich server saved for the Picture frame, the server asks it for the
albums, for random pictures of the albums picked, and for the preview of one
picture at a time. Its address, its API key and the albums are kept in
`/var/lib/tvweb/art-immich.json`, readable by root only, as are the pictures
fetched. The key is sent only to that address, in a request header, never on a
command line, and never sent back to a dashboard, logged or put in a backup. A
redirect is refused, an address on the internet must be `https://`, and a new
address needs the key typed again. Removing the server deletes the file and
the pictures.

With an app's DNS set to a DNS-over-HTTPS address on the Apps tab, the server
answers DNS on `127.0.53.1` upwards, port 53 over UDP and TCP, reachable only
on the TV, and posts each of that app's lookups to the address over HTTPS.

With **Share app icons** on in the Home Assistant tab (`iconServer` in `config.json`), port 8082 (the dashboard's
port plus two) answers on the whole network, dual-stack like the dashboard,
with installed apps' icons at `/icons/<appId>.png` and cached IPTV channel
logos at `/logos/<playlist>/<key>` (no other paths, no listing, read-only and
without a token, whatever the dashboard is limited to). An icon is only read
from inside its app's own folder, whatever the app's `appinfo.json` names.
Anyone on the network can tell which apps are installed by asking for their
icons. Off by default. A port already in use is logged and left, and the
dashboard and Home Assistant bridge carry on without it.

Hue Sync setting controls call the installed app's own service to change its
brightness, intensity, synchronization mode, entertainment area, per-mode
background light and automatic start. They do not write Glasshouse configuration
or enter backups: the settings belong to the Hue Sync app. Background-light and
auto-start setters are confirmed by a retail-app capture. Automatic-start
notifications use the same
boolean setter. A read-only Hue Sync subscription keeps the web, TV and MQTT controls current;
pairing, reset, analytics and logging-upload actions are not invoked.

Ambient Light has its own top-level page after Home in the web dashboard and
between Audio and Screen Saver in the TV app. It holds
separate Hue Sync and PicCap categories, in that order, with independent
Hue Sync Enabled and PicCap Enabled switches and all supported settings shown
directly. Unavailable integrations and their headings are hidden. The web
Control page also has quick toggles below Volume, using the same commands and
write permissions. Both dashboards hide the Ambient Light tab when neither
integration is available; saved links then open Control on the web or Metrics
in the TV app.

Screenshots are off until switched on in the TV app or on the Tools tab
(`screenshots.enabled`). Switching off stops the screenshot
listener, puts screenshot keys back as LG has them and deletes the saved images.
If either step fails, the gallery stays hidden and the switch offers a retry.

Screenshot assignments write PNGs only under `/tmp/capture_*.png`.
Captures disappear when the TV restarts.

While the server runs, cleanup targets `screenshots.maxMiB` in `config.json`
(32 MiB by default), deleting the oldest matching regular files first.
Cleanup runs after each successful capture, at startup and every 20 seconds.
It keeps the newest completed capture, skips ongoing writes and gives
unconfirmed files 15 seconds from their last change. Errors are logged and
retried later.

The TV and dashboard token can list and read screenshots. The remote can
also approve a browser for one hour or 90 days. Glasshouse stores the hashes
and expiry times of up to 32 approvals in `screenshot-access.json` under
`/var/lib/tvweb`. The TV can revoke them all. The ordinary controls switch
governs enabling capture. Individual deletion and clearing the gallery require
the TV or token, controls enabled and the existing JSON and Origin guards. Read access remains
available with controls disabled. Image reads refuse symlinks and keep the
opened file descriptor through serving, with private, uncached responses.
The Tools gallery deletes a selected image or clears all listed screenshots
after a second press within five seconds. Clearing uses the same file checks
as individual deletion; other files, symlinks and directories are left alone.
A failed deletion reports the error and refreshes the remaining images.

A screenshot assignment stores its capture method and size in the existing
remote-key mapping. The filter consumes the key and the running server captures
once per press from an identified IR or Magic Remote evdev device. On webOS 11,
LG's action for the button is switched off as for Screen off, and the press is
read from the system log; a color key keeps its own action. The TV shows
a notice pointing to the gallery or reporting an error. **As LG has it** or
`tvwebctl restore-keys` removes the assignment.
### Internet connection check

The custom and simulated checks save the mode and any chosen URL in
`/var/lib/tvweb/local-connectivity.enabled`. Glasshouse listens on the TV's
active IPv4 address on TCP port 18762. The `GH_LG_ONLINE` iptables chain
redirects local HTTP traffic for the LG probe addresses to that listener.
A DNS answer of `0.0.0.0` maps to the TV's own address. The listener checks
socket ownership and relays other identified clients to their original
destinations. It drops connections whose owner it cannot identify.
The ownership check uses the first executable `pidof` in `/usr/bin`, `/bin`,
`/usr/sbin` or `/sbin`, without changing system files.
ConnMan queries respect a configured system bus address and otherwise look
for the D-Bus socket under `/run/dbus` or `/var/run/dbus`.

Selecting **LG check** removes the redirect and closes the listener. The
custom URL stays saved. `tvwebctl stop` also removes `GH_LG_ONLINE` if the
server was killed before exiting cleanly. No mode changes router or DNS
settings.

### Color shortcuts on webOS 11

Color assignments are kept with the other keys in `/var/lib/tvweb/remotekeys.json`, included in settings backups and retained by the updater. While a color is assigned, the existing remote-button worker reads the physical key and the server launches the saved app or input. No native library, LG mapping or filter chain is changed. The original key still reaches LG and the foreground app. **As LG has it** removes that shortcut; `tvwebctl restore-keys` clears all shortcuts and releases the reader when no other feature needs it.

### Native CEC volume

The Homebrew Channel package installs `/var/lib/tvweb/bin/cecvolume`. On TVs without LG's CEC log, Glasshouse checks whether it can monitor `/dev/cec0`. The reader waits for the TV to be on, stops in standby and starts again on wake. It listens over ARC while **Show the sound system's volume** is on and no Sonos or Bose is paired, or the paired one does not answer. On adapters that can transmit, it asks the audio system for its level once each time the monitor starts on ARC. This is the only CEC message it sends. It never sets the volume or mute state.

While that reader reports key releases, the server spaces successive volume steps so the TV can release each key before the next. Leaving ARC discards waiting steps.

### Network soundbar

The make chosen on the Audio tab is saved as `soundSystem` in `config.json`. Only that
soundbar's volume is read or set over the network. The others stay paired until
**Remove**. Choosing **None** or another make pauses Bose sign-in renewal.

### Sonos soundbars

With **Sonos** chosen and none paired, the Audio tab sends an SSDP search for Sonos speakers on the local
network and reads the description of each one that answers. It saves the soundbar's private IPv4 address and device identity in
Glasshouse's configuration. A soundbar that does not answer is searched for again, and a new address saved. The Audio tab uses the soundbar's local UPnP
interface to read its TV audio format and to change Night Sound, Speech
Enhancement or Loudness on request. While **Show the sound system's volume** is on
and the sound goes out over ARC, its volume and mute are read and set there too, and
followed through its events, which it sends to port 8083 on the TV (the dashboard's
port plus three, or one the system picks where that is taken). **Remove** clears the saved pairing.

### Bose soundbars

Pairing looks for the soundbar over mDNS and saves its private
IPv4 address, device ID, name, model, certificate fingerprint, control token, Azure
refresh token and the Bose app's public client key in `/var/lib/tvweb/bose.json`,
which only root can read. The tokens are never shown on a dashboard and are not
in backups. Treat this file as a secret.

The password is entered on Bose's website and never reaches the TV. While Bose is selected, the server
contacts `myboseid.bose.com` and `id.api.bose.io` over HTTPS to sign in and to
renew, saving each rotated token before the second request. While **Show the sound
system's volume** is on and the sound goes out over ARC, it keeps a TLS connection
to port 8082 on the soundbar, over which its volume and mute are read, set and
followed. The Audio tab uses the same connection to read the soundbar's input, audio
format, accessories and sound settings, and to change its dialogue mode, ADAPTiQ, bass,
treble, center, rear and subwoofer levels and audio delay on request. The soundbar keeps
these changes. It signs its own certificate: the one seen when it is paired is
trusted, and any other is refused from then on. A soundbar that does not answer is
looked for over mDNS again, and a new address saved. Once Bose has ended the sign-in,
the TV shows one toast after a wake. **Remove** deletes the file.

## Faster fullscreen switching

The Server tab offers this experiment only on board O20_DVB_EU
with webOS 5.6.2 and firmware 04.64.00. After 35 seconds of uptime Glasshouse
checks the software, both settings paths, the surface manager binary
and the two QML files. A different build, another settings mount or the
standalone experimental boot hook prevents activation.

The helper checks again on enable. It bind mounts a RAM file over
WebOSCompositor's settings.json and asks the running surface manager to reload.
Only the fullscreen transition changes, from 500 to 25 ms. If the same process
still responds after three checks three seconds apart, Glasshouse saves
`fullscreen.enabled` in its own folder for the next start. The file stays
out of settings backups. The opt-in is cleared before applying the change
on a fresh boot, so an interrupted trial cannot keep restarting it.

Switching off or removing Glasshouse clears the opt-in. A manual server stop
restores the original transition and keeps the choice for the next start.
The helper locks its runtime directory with `flock`. If interrupted, it
releases the lock when the last process holding the descriptor exits.
Only Glasshouse's own mount is removed. If LG restarted the compositor,
the helper verifies the software and the current service process before
asking it to reload the original settings. If a restore cannot be verified,
Homebrew Channel cleanup keeps the server files for retry. On manual removal,
check that `tvwebctl stop` succeeds before deleting the files. Restarting the
TV clears the RAM mount. The startup checks cannot detect a later failure.
