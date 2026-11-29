# What the dashboard changes on the TV

## Audio capabilities and DTS forwarding

The Audio tabs read LG's capability, settings and ARC services, the current
HDMI EDID and audio driver status, and the media-resource declaration file. LG's DTS decoder is inspected on demand, at most once every five minutes.
On HAWK2, the source-facing EDID is read through LG's native
`getEdidData` service for the selected HDMI input; channel metadata is read
from the mapped HDMI receiver's status file. A snapshot performs no EDID or
audio-setting write.
LG's input-manager CEC records may identify a connected soundbar when newer
ARC services are unavailable. This adds only a detection label; it does not
change or infer the negotiated link or the receiver's formats. Native controls
use LG's ordinary settings service.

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

## Pointer input

An authenticated `POST /api/pointer` opens LG's network-input pointer socket on
demand and sends relative movement, button and scroll events through it. The
socket is reused for later requests and closed when the server stops. No input
device, setting or persistent file is created. Successful pointer input also
dismisses a Glasshouse screen saver, as movement of the Magic Remote does.

## Files and startup

| Change | Where | Undone by |
| :----- | :---- | :-------- |
| The server, its config and state | `/var/lib/tvweb` | Uninstalling |
| Remotes seen | `/var/lib/tvweb/remotes-seen.json`: the names LG remotes reported (the paired remote's, and the `remote_type` of presses in `/var/log/messages`, read when the Remote tab asks) with the time each was last seen, at most 20, no addresses | Uninstalling |
| Boot hook that starts the server | `/var/lib/webosbrew/init.d/50-tvweb`, a link into the app when installed from the Homebrew Channel | Uninstalling |
| Boot log | `/var/lib/webosbrew/tvweb-boot.log`, kept under 32 KB | Uninstalling |
| The server's own systemd scope | Where the TV has systemd, the server and its watchdog run in a transient scope, `tvweb-<pid>.scope` (`systemd-run --scope`), not in the cgroup of the LG service whose start-up started them, which ended them whenever it restarted | Stopping the server, which ends the scope; it does not outlive a restart |
| Screen saver launched after a refused request | `/var/run/tvweb-screensaver-launched` records that Glasshouse opened it directly, so a server restart can resume remote dismissal without adopting a cached native screen saver. Remote keys are watched while it shows | Closing the screen saver, or restarting the TV |
| Panel care's screen saver hold | Where LG's panel care service (eplmanager) refuses an idle screen saver, the app in front is handed to it without the hold (`setEplAppInfo`, `supportScreenSaverPolicy` on, a 1-minute delay) and the screen saver asked for again, unless something is playing: the TV's media state reads playing, or it reads idle and non-preview app video is on the main screen. Also before **Start screen saver**. `/var/run/tvweb-idlesaver` records the app before changing its policy | screenmanager's setting is sent back when the screen saver closes or is still refused, retrying failed restores. An app that still refuses it is not lifted again until another app is in front or the TV leaves On. A server restart recovers the record and restores once the screen saver is closed; the next change of app or a restart of the TV resets the policy too |
| Boot hook that holds switched-off services down, in the background so the hooks after it are not held up | `/var/lib/webosbrew/init.d/20-tvweb-services`, only once a service is switched off, and written again at each server start | Switching the services back on, or uninstalling |
| Home-screen tile | The Homebrew Channel app, or with `deploy.sh` a developer app | Removing the app |
| Glasshouse Bar app | A web app with no tile, `com.tvweb.homebar`, installed when **Glasshouse Bar** is chosen under **Choose your launcher**, opened as an overlay window over the picture by the Home key, which the remote key filter points at it, and kept loaded in the background (`preload: full`) while chosen and the TV is on. Chosen in `/var/lib/tvweb/homebar.json` | Choosing another launcher, which gives the Home key back and removes the app, switching off the input bar's experimental switch where it is experimental, or uninstalling |
| Input bar app | A web app with no tile, `com.tvweb.inputbar`, installed when a remote key is set to **Input bar**, opened as an overlay window over the picture, and kept loaded in the background (`preload: full`) while a key opens it and the TV is on | Setting the last key that uses it to anything else, switching off its experimental switch, `tvwebctl restore-keys`, or uninstalling |
| Question app | A web app with no tile, `com.tvweb.ask`, installed the first time Home Assistant sends a question to `command/ask`, and opened as an overlay window over the picture for each question until it is answered, dismissed, closed by `command/askClose` or times out. It opens the card from the server with the question's random token, needed to read the question and to answer it | Uninstalling |
| Home Assistant bar app | A web app, `com.tvweb.habar`, installed with its own tile (so LG's Quick Access recognises its launch point, while left out of Glasshouse Home's Apps row and Glasshouse Bar) when a remote key or Quick Access key is set to **Home Assistant bar**, **Show in Glasshouse Bar** is switched on, or **Open on TV** is clicked, opened as an overlay window over the picture, and kept loaded in the background (`preload: full`) while used and the TV is on | Clearing all entities, removing **Home Assistant bar** from every remote and Quick Access key (while not used in Glasshouse Bar), or uninstalling |
| Glasshouse package updates | `/media/developer/temp/glasshouse-update`, deleted after success or failure; the release’s checksum is checked before replacing the installed app and restarting the server. The open Glasshouse app closes; settings are kept, but no rollback copy is made | No automatic rollback |
| Packages being installed | `/media/developer/temp/glasshouse-install`, deleted when the install ends or at the next start | Itself |
| Watch time, while switched on in the Server tab | `/var/lib/tvweb/history`, a file for each month, kept for 13 months | **Clear history** in the Server tab, or uninstalling |
| Daily backups, while switched on in the Server tab | `/var/lib/tvweb/backups`, one file a day, the last 7 kept | Uninstalling |
| Install job and services run as root | `install-job.json` and `elevated.json` in `/var/lib/tvweb` | Uninstalling |
| Internet TV playing full screen while **Pause live Internet TV** is on in the Home tab | `glasshouse-timeshift` on the USB stick under `/tmp/usb`: the channel as it plays, unencrypted, up to 2 GB | Deleted when the channel stops, changes or its lease runs out (standby), and at the next start after a crash; switching it off deletes it at once |
| Internet TV playlists, their logins, the lineup chosen from them, the channels read for it, logos and guides | `/var/lib/tvweb/iptv`, mode 700, a folder for each playlist. The playlist settings also keep each channel's HLS or MPEG-TS choice. Each read writes a new copy beside the last, and the one no longer used is deleted a minute after. A playlist of 50,000 channels takes about 15 MB; a lineup of 231 channels with their guide about 4 MB more | Removing the playlist on the Home tab, which deletes its folder at once, or uninstalling |

Installed from the Homebrew Channel, uninstalling the app stops the server
starting at boot straight away, and within a few minutes the server removes the
rest, including its Home Assistant entities. Installed with `deploy.sh`, see
[Uninstalling](managing.md#uninstalling).

## Features that change how the TV runs

These last until a reboot and are put back by the boot hook, so they end with
the first reboot after uninstalling.

| Feature | What it does | Undone by |
| :------ | :----------- | :-------- |
| Nightly refresh reboot | Off by default. On webOS 7 and later, raises the TV's in-memory refresh reboot threshold (`com.webos.service.qbd/setResetTime`) so that tvpowerd's 24-hour maintenance reboot (`rebootByOnRegular`) occurs only during the scheduled Nightly power-down window. When the reboot lands in the night window, the subsequent transition to Suspend clears the 4-hour forced power-off countdown timer, preventing the TV from dropping to cold standby during the day. The setting is in-memory only and is reapplied on boot and power transitions | Switching it off restores stock 1440 min (24 h), as does rebooting with the switch off |
| Wake-on-LAN opening Home | While Glasshouse Home is on in LG's Home's place (webOS 7 and later) with Open Home at power-on set, `/var/luna/preferences/bootd.json`, which bootd reads in place of `/etc/palm/bootd.json` as it starts, is a copy of LG's with the power-on reasons `wakeOnWiFi` and `wakeOnLan` opening `com.webos.app.home`. It is written again from LG's at each server start, so a firmware update's config is used from the boot after. What was written is kept in `/var/lib/tvweb/bootd-wake.json`: a file there of anyone else's is left alone. Switching Glasshouse Home off or Open Home at power-on off, and uninstalling, deletes it; bootd uses LG's config from the next boot |
| Glasshouse Home live preview | Off by default. While an input or channel is in focus, a video uses the HDMI receiver or a tuner. **Preview sound**, also off by default, unmutes the preview when switched on. Previewing another HDMI input moves the receiver away from the previous one. On a G3 with webOS 9.2.2, previews sent no CEC commands and left the last channel unchanged | Leaving the tile, closing Home or switching **Live preview** off releases the video source |
| Ad blocker | Bind-mounts a replacement `/etc/hosts`, carrying over the lines other tools add to it, such as AmazOff's redirect and other blockers' sinkholes. The **Everything** tier also blocks Google's FCM endpoints `mtalk.google.com` and `device-provisioning.googleapis.com` on IPv4 and IPv6. It also blocks regional LG account, ThinQ and SDP service names on both address families, including `de.lgeapi.com`, `eic.lgtviot.com`, `eic-connect-client.lgthinq.com` and `de.ibs.nextlgsdp.com`, plus `eic-ocp.lgtviot.com`, `eic-ngfts.lge.com`, `www.ueiwsp.com`, `eic-gfts.tv.wiselg.com` and `dev-ruc-ngfts.tv.wiselg.com` aliases; names under `nextlgsdp.com` and `tv.wiselg.com` wait for a valid clock. Everything also blocks the Content Store interface (`app.lgwebostv.com`) and recommendations (`lgrecommends.lgappstv.com`), with bare hosts and the TV's country or fallback countries before it is known. Copies in `/var/palm/jail/<app>/etc/hosts` follow the TV table at startup, after clock sync and blocker changes, and after app launches; these are ordinary files replaced atomically, with their permissions preserved. If the TV hosts file is unreadable, missing or incomplete, synchronization retries every 30 seconds, including at startup. Marked copies return to the TV's ordinary hosts file when blocking ends; failed restorations, including unreadable jail or file metadata, retry every 30 seconds until successful. Ads & telemetry also covers regional SmartAd/video-ad and beacon hosts, additional Alphonso/LG Ads and APM names. Everything adds Home configuration, further ThinQ/OCP/push services and LG Channels' Pluto/Xumo dependencies. Known SDP macro-regions, the saved country's documented `country7` variant and `ruc.tv.wiselg.com` share the clock gate. While the table blocks the TV's country's time server (`<country>.nextlgsdp.com`, or `<country>.tv.wiselg.com` on webOS 11), the directory `/tmp/mfi_key_requested/glasshouse` is kept, so AirPlay pairing skips its MFi key check with LG, which cannot reach LG then; it is removed once the server is reachable again, and a cold boot clears `/tmp`. An uploaded hosts list is kept in `/var/lib/tvweb/adblock_custom.json`. | Switching it and update blocking off. A table left by **Answer device scans on the TV**, before 0.139, is rebuilt without its lines at the next start, and `/var/lib/tvweb/local_lookups` deleted. While another tool's lines are in it and the `/etc/hosts` underneath cannot hold them, it stays up, blocking nothing, until the next reboot. Switching update blocking off also unmounts the Homebrew Channel's own update block (`/tmp/hosts`, on a tmpfs) where it is the layer on top; where another tool's layer is over it, made from a copy that carries the block too, as Life's Good Without Spying's is, that layer is left and the table stays over it, blocking nothing but that tool's own lines |
| Hidden home-screen tiles | Bind-mounts edited `appinfo.json` files, then has the app manager reread them: on webOS 10 and 11, with `blockSystemApp` and `releaseBlockSystemApp` per hidden app, never blocking where the TV has no release; on webOS 7 and 9, where the TV reads LG's blocked-app list in configd, by briefly adding an id no app has and putting LG's list back (from `/var/preferences/com.webos.applicationManager/blockedAppList/<country>.json` on webOS 7, which configd keeps from then on). On webOS 3 to 6, which have neither, by restarting it, once per change and once per cold boot, then LG's HDMI input service (`extinput-integration`) and any unit that requires it and was left failed. On webOS 7 and later it is never restarted (#366, #1315): a change it does not take is undone, and the boot hook unmounts overrides it does not reread. Experimental: turned on under Server → Advanced → Experimental features. Not offered when installed from the Homebrew Channel. Not offered while Glasshouse Home is on: switching it on, or a server start with it on, unmounts them and has the app manager reread its apps without restarting it (where it does not reread, they come back at the next cold boot), and adds the apps to Glasshouse Home's hidden list in `/var/lib/tvweb/home.json`; `hidden_apps` is kept | Switching tile hiding off |
| Apps no longer kept ready in the background | Sets `isEnabled` false for each in configd's `com.webos.service.preloadmanager.supportAppList`, which the TV keeps as a changed setting, and tells the preload manager at once, and again at each start and each time the TV is switched on, and at a cold boot from the boot hook before the server starts. On webOS 11.2, where configd has no such list, only the preload manager is told (`setPreloadPolicy`), and nothing is written. An app already loaded stays until it is next closed or the TV restarts. Put back at start if the list loses them | Switching each back on, which gives it LG's own setting again. Where the TV keeps the list, it stays a changed setting, which the TV has no way to remove, and uninstalling leaves the apps switched off; on webOS 11.2 a restart without the server has LG's own list |
| Switched-off background services | Stops them and masks their systemd units under `/run`, then stops any found running again every five minutes. A service LG's service hub starts on demand (Network device scans in the Devices section, `/usr/sbin/iconnectivity`, which is also universal control's IR blaster for a set-top box) has `/var/lib/tvweb/service-stub`, a script that exits at once, bind-mounted over its program instead, and the boot hook mounts it again. Smart Home Device Polling (`/usr/palm/services/com.webos.iotframework/com.webos.iotframework`), offered in 0.139.0 and no longer, is unmounted at the next start where it was switched off. **LG Account** (`accountmanager`) is held down instead by adding `com.webos.service.accountmanager` to LG's own list of services not to start, `/var/preferences/servicemanager/blocked-services.json` (webOS 10), keeping LG's entries, and stopping it; it is added again at each start if gone | Switching them back on, which unmounts the stub, or uninstalling. A reboot after uninstalling by hand clears the mount ; switching it back on or uninstalling takes LG Account off that list |
| Guide, Input and Home keys on webOS 11 | Only while the Guide key is set to Glasshouse Home's guide, the Input key to an app, an input or the input bar, or Glasshouse Bar chosen as the launcher, on a TV whose `libappLaunch.so.1` is a build listed in `lib/guidepatch.js` (so far an OLED48C31LA, webOS 11.2.0, firmware 44.00.92, and for the Guide and Input keys an OLED65C35LA, webOS 11.2.0, firmware 43.21.71), found by its SHA-256. Writes a copy of that library with a few bytes changed to `/var/lib/tvweb/libguidepatch-appLaunch-<time>`, bind-mounts it over `/usr/lib/libappLaunch.so.1` and restarts `surface-manager-daemon.service` once to load it, at the key's setting and at each server start where the TV has been restarted since. Each key is a set of changes of its own, on only while the key is set. For the Guide key the copy makes it launch Home with `{"glasshouse":"guide"}` and launch it too when Home is in front, and on the OLED65C35LA's build when an input such as HDMI is in front, which LG's handler otherwise gives the key to. For the Input key the text both launches of LG's input picker pass names the app or input chosen instead (`com.tvweb.inputbar` for the input bar, whose app is put on the TV as for the JavaScript filter), up to 30 characters of its id. For Glasshouse Bar, `libsystemUI.so` (the Home key's) is changed the same way into `/var/lib/tvweb/libguidepatch-systemUI-<time>`: `launchHomeApp` calls the function after it, which launches LG's settings for an always-on display, and its id and parameters name `com.tvweb.homebar` and `{"glasshouse":"bar"}`, so the Home key opens the bar's app, and a branch in `handleHomeKeys` that keeps the key from the home app when it is in front is made a no-op, so LG's Home opens the bar as well. After the compositor restarts, LG's Home is opened where Glasshouse Home is not the launcher. Each change takes the copies before off (`umount -l`) and mounts the new one in its place, so they never pile up, and restarts the compositor, and with all the keys back as LG has them nothing is mounted, LG's own libraries are used again, and no copy is kept. If the compositor does not restart on changed copies, they are taken off and the compositor restarted on LG's libraries. Copies no longer mounted are deleted at the next change. Both libraries are read by the same restart of the compositor. The key's configd value `com.webos.keyaction.tvGuide` is changed to launch `com.webos.app.home`, as for the other keys on webOS 11. LG's library on the rootfs is not touched, and a build not listed is left alone. The screen restarts for about 35 s, as Glasshouse Home takes LG's Home's place again | Setting the keys to **As LG has it** puts LG's configd value back and takes the copies off LG's libraries, and a restart of the TV puts LG's library back too |
| Channel keys on webOS 11 | Only while **Channel up** or **Channel down** is set on the Remote tab, on a TV whose `libpreProcess.so.1` is a build listed in `lib/guidepatch.js` (so far an OLED48C54LA, webOS 11.2.0, firmware 43.21.77), found by its SHA-256. Writes `/var/webos-profile/override/glasshouse_keys.json`, `{"tvwebBlocks":[402,403]}` with the codes of the keys set, which LG's profile generator copies into the system profile, and has the profile service read its files again (`debug/rescan`). Writes a copy of the library to `/var/lib/tvweb/libguidepatch-preProcess-<time>` with the name of the profile value its first key filter reads, `blockedKeys`, changed in two places to `tvwebBlocks`, and the filter's call to show LG's "This button is not available" toast replaced by a call to 336 bytes of Glasshouse's code (`native/keyfilter-log/`) written into zeros after `.eh_frame`, which logs the press, the release and every fourth repeat of those keys (one line every 200 ms while one is held, counted in a word past the library's `.bss`) as `LSM NL_INPUT_KEYFILTER_USE {"glasshouse_key":<code>,"ev":<event>}`, a pair LG's log whitelist sends to `/var/log/messages`. Bind-mounts it over `/usr/lib/libpreProcess.so.1` and restarts `surface-manager-daemon.service` once, as for the Guide key above, at each change of the keys set and at each server start where the TV has been restarted since. LG's filter then takes those keys before any other filter sees them, with no toast, and the server answers each press and each repeat logged from those lines | Setting both keys to **As LG has it**, or `tvwebctl restore-keys`, deletes the override file, has the profile read again, and takes the copy off LG's library; a restart of the TV puts LG's library back too |
| Debugger closed to the network | Adds a firewall rule dropping port 9998 (WebAppMgr's DevTools, opened by Developer Mode) on every interface but loopback. Put back each time the server starts, not by the boot hook. Nothing on a TV whose kernel has no firewall | `allowNetworkDebugger` in `config.json` or toggled from the Server tab, uninstalling from the Homebrew Channel, a reboot after any other uninstall, or `iptables -D INPUT -p tcp --dport 9998 ! -i lo -j DROP` |
| DNS app configuration | For each app given DNS servers on the Apps tab, writes them as the `resolv.conf` in its jail, `/var/palm/jail/<id>/etc/resolv.conf`, and again each time the jailer replaces that with a copy of the TV's at the app's launch. Watched while the server runs, and checked every 30 seconds; for the first three minutes after boot, before the server is up, the boot hook writes them every 0.2 seconds. An app given a DNS-over-HTTPS address is pointed at `127.0.53.N`, where the server answers DNS on port 53, UDP and TCP, one address for each DNS-over-HTTPS address in use. The settings are kept in `/var/lib/tvweb/appdns.json`, and as the files the boot hook writes in `/var/lib/tvweb/appdns/` | **Use the TV's DNS** on the Apps tab, which writes the TV's copy back. Without the server, the app's next launch takes the TV's copy again |
| Clock set from an NTP server | With a time server set on the Server tab, or `ntp.server` in `config.json`, sets the TV's clock through its time service, hourly and when the TV switches on. The service records the time as coming from LG's time servers | Switching it off on the Server tab, or emptying `ntp.server`. The clock stays as set until LG's next sync |
| Home screen layout | On webOS 9, writes a copy of LG's own Home screen layout without the parts switched off to `/mnt/lg/cmn_data/manifest/`, where the home app looks before its built-in one, and restarts the home app after deleting its saved copies (`/tmp/checkpoint` and `/mnt/lg/cmn_data/checkpoint`), which the TV makes again. On webOS 10 (experimental), mounts an overlay over the home app's assets folder with a changed `home.xml` on top, from `/tmp/glasshouse-home`, put back each time the server starts, and where they are changed a copy of LG's language files with the banner's text blank and the banner's picture; the choices, a copy of LG's `home.xml` and an uploaded banner picture, one for each shape the banner takes, are kept in `/var/lib/tvweb`. Input tiles are LG's own launch points, recorded in `home-inputs.json` in `/var/lib/tvweb`. On webOS 9, their titles are made visible and refreshed from CEC names when the Home screen opens, shortly after the TV switches on and at server start, never in standby; only recorded tiles are updated | **Put back LG's Home screen** on the Apps tab, or `tvwebctl restore-home` before uninstalling |
| Screen-time limits | While on in the System tab, shows toasts and, at a limit, switches the TV or its screen off or goes to Home | Switching them off |
| Replacement screen saver | Bind-mounts over the built-in screen saver app: one of Glasshouse's, one added on the TV, or an installed homebrew app's, whose QML file is copied in. A QML one has a black `Rectangle` added as the last child of its window wherever the brightness needs a layer. The brightness is kept as a percentage in `.tvweb-brightness`, where `dim` and `bright` read as 65 and 100. A Home Assistant screen saver's chosen entities, labels and value colour are kept in `/var/lib/tvweb/screensaver-entities.json` and `/var/lib/tvweb/screensaver-colors.json`; while one shows, the server reads those entities from the Home Assistant address set on the HA & MQTT tab, with the token kept in `config.json`, which never reaches the screen saver's QML. Experimental on webOS 12 and later, where the replacement is untried: turned on from the Screensaver tab, or under Server → Advanced → Experimental features. On webOS 10 and 11, where the built-in one is a Flutter app, a switch the app manager does not take without a restart is undone, rather than the app manager restarted. A screen saver on screen during a switch is closed with a Back key press first, and the new one asked for once the switch is done. At boot, a mount another app's boot hook put over the app, such as Aerial's, is taken off before the chosen one is mounted again. On webOS 10 and later, a screen saver that plays video, such as Aerial's, puts the screen saver app in the screen manager's manual mode, which keeps it from being ended as its video starts; any other puts it back to automatic. The mode is sent again each time the server starts | Choosing the stock screen saver |
| Custom No Signal screen | While **Just “No Signal”**, **Disconnected cable**, **Picture frame**, or an installed community No Signal screen (`user-<id>`) is on in the Inputs tab, bind-mounts a copy of the input app's `Screensaver.qml` (`com.webos.app.inputcommon`, under `qml/UserInterfaceLayer/Containers/BgViewLayer` on webOS 9 and `qml/TvComponent/ScreenSaver` on webOS 4) from `/var/lib/tvweb/nosignal/`, saving LG's unpatched `Screensaver.lg.qml` alongside it so switching between modes can update the mounted file in place: **Just “No Signal”** leaves out the animated picture and the line of advice, **Disconnected cable** hides the “No Signal” heading too and inserts a `Canvas` disconnected cable icon in the same drifting column, **Picture frame** overlays Art's pictures behind the drifting box, and a community screen injects a full-screen QtQuick `Loader` pointed at `/nosignal/<id>/<main>` on `127.0.0.1`. On webOS 9 and later, where those lines are present, it also disables LG's No Signal Image photo slide (`PhotoSlide`) and keeps the drifting box visible for No Signal even when LG's No Signal Image setting is on. Mounted again at each server start, as a mount does not outlive a reboot. The input app is restarted to load it, once no input with a picture is on screen and no input is open behind an app (#1755); an input with nothing coming in is opened again after it, as webOS 9 closes it. Not offered where the TV's file does not have each expected QML anchor exactly once. The setting is `/var/lib/tvweb/nosignal_plain` | Switching back to **LG's screen**, which unmounts the copy and restarts the input app the same way, or a reboot after uninstalling |

## Changes that stay

These go through LG's own services and persist like any change made in the TV's
menus. Uninstalling the dashboard leaves them as they are.

| Change | Note |
| :----- | :--- |
| Uninstalling an app | Permanent; reinstall it from the LG Content Store |
| SSH keys added or removed on the Server tab | In `/home/root/.ssh/authorized_keys`. Deleting the file there gives root the password `alpine` from the next boot. Uninstalling leaves the file as it is |
| Installing an app | Installed as a developer app; remove it from the Apps tab or the Homebrew Channel. Its services stay elevated to root if that was chosen |
| Picture mode, energy saving, sound output, Quick Start+, Home Auto Launch (`general.homeAutoLaunch`), sleep timer, Quick Access keys, 12-hour clock (`timeFormat` in `systemservice`) | Ordinary TV settings |
| Quick Access keys | `magicNum1` to `magicNum9` in the settings service's option category. What LG had on each key, before Glasshouse first changed it, is kept in `/var/lib/tvweb/quickaccess-lg.json`; **As LG has it** on the Remote tab, `tvwebctl restore-keys` and the Homebrew Channel uninstall write it back, or, for a key changed before it was kept, `resetSystemSettings` gives LG's default |
| Debug log upload and fault log upload (`dbgLogUpload` and `faultLogUpload` in `option`), on the Privacy tab | Ordinary TV settings, read by LG's diagnostics uploader before it sends anything. LG's own menus have no switch for them. PmLogDaemon writes `dbgLogUpload` at each boot from LG's server's answer, so one switched off here is recorded in `/var/lib/tvweb/lgsettings-held.json` and written off again 60 s after each server start, at each switch-on and hourly, after a read finds it on; switching it back on drops the record. Uninstalling leaves the setting as last written and LG's next boot write stands |
| LG's picture settings on the Picture tab | Ordinary TV settings, for the input and picture mode on screen, written as LG's own menu writes them, marking the mode as adjusted. LG's **Reset** for the mode puts them back |
| LG settings restored from a backup | Sound, device, HDMI and ad settings, set as the dashboard sets them one by one. Undone by changing them back, or by restoring a backup made before |
| Screen Shift, Logo Luminance Adjustment | OLED panel settings in the TV's own menus |
| Global Stress Reduction and Temporal Peak Control | OLED burn-in protections. Switching one off asks for confirmation, and neither is exposed to Home Assistant. Not switched back on by uninstalling |
| Glasshouse Home | On webOS 2, 3, 4, 5, and 6, Glasshouse Home runs as a standalone app (`com.tvweb.home`) with the Home key directed to it by the remote key filter (`remotekeys-filter.js`). Its app is reinstalled at server start when a release changes its loading page, splash or icons; while it is in front, which a reinstall would close, that waits until another app is. Where the filter cannot take the Home key, the switch-on fails and the app it installed is removed again. webOS 3 has no remote key filters, so nothing is written to them: the Home button is read from the remote's input devices, and a short press launches `com.tvweb.home` over LG's ribbon. On webOS 5 and 6, running standalone avoids the sam restarts and bind-mounting over LG's Home that break Widevine DRM, ESN, and HDMI EDID audio. On webOS 7, 9, 10, and 11, while switched on, bind-mounts `/var/lib/tvweb/home-takeover`, the Glasshouse Home app under LG's Home's id `com.webos.app.home`, over `/usr/palm/applications/com.webos.app.home`, from the boot hook and at server start, and stops LG's Home process so the TV opens the mounted app. The mount does not survive a reboot. With **Hide LG's Home while the TV starts** chosen, so that LG's Home is not seen before the boot hook mounts it again, LG's Home layout files in `/mnt/lg/cmn_data/manifest` hold an empty layout while it has the place, the files there before kept in `/var/lib/tvweb/home-takeover-lg-layout`; they are put back, and LG's Home's checkpoints in `/tmp/checkpoint` and `/mnt/lg/cmn_data/checkpoint` deleted, whenever LG's Home gets its place back or the option is switched off. While it is on, `glasshouse.remoteKeys` also carries `starting`, the message the remote key filter shows when Home is pressed before Glasshouse Home is in place after a cold start, for at most 90 s after the filter loads; every release to LG's Home removes it, including stopping the server and SSH recovery. With the empty layout chosen, a manual uninstall that deletes `/var/lib/tvweb` without `tvwebctl restore-glasshouse-home`, or a TV where Glasshouse no longer runs, leaves LG's Home blank until `/mnt/lg/cmn_data/manifest` and LG's Home's checkpoints are deleted and the TV restarted ([Home](dashboard/launchers.md#switching-it-on-and-off) has the command). Making sam read it again uses LG's blocked-app list on webOS 7 and 9, and a block and release of `com.webos.app.home` on webOS 10 and 11 (below). On webOS 7, where sam takes neither the nudge nor a block and release, Glasshouse Home's switch restarts it (#1412). Where sam restarts (that, and tile hiding on webOS 3 to 6), the units that require sam are started again after it, and LG's HDMI input service (`extinput-integration`) restarted once sam answers, since it follows the app in front only through the sam it started with. When restoring an HDMI input after a restart or during boot, the receiver status (`/proc/lg/hdmi20/portN/status`, or `/proc/lgtv-driver/hdmi_status/hdmi.pN` on Realtek boards matched by `hwport`) is checked for an active PHY lock or connection signal, avoiding auto-switching to an inactive or sleeping source. On upgrade or restart, sam must also report the home category; otherwise LG's files are put back and the switch reports failure. While it is on and Quick Start+ (`option.quickStartMode`) is off, LG's `general.homeAutoLaunch` is set to `off`; it is put back when Quick Start+ is found on, at server start and at each switch on or off, with its value and `checkHomeAutoLaunchValue` (which LG turns from `default` to `user` on any write) kept only when changed, as `lgAutoLaunch` and `lgAutoLaunchCheck` in `home.json` and put back on switching off; where it was `on`, or where nothing is held and `general.homeAutoLaunch` is `on` (Quick Start+ on), the boot hook launches `com.webos.app.home` (or `com.tvweb.home` on webOS 3-6) once mounted, after a power-on reason in LG's `fullHomeBootingPowerOnReasons`, while the input bootd started on, or LG's Home's id, which sam reports in front once the hook has stopped LG's Home (a QNED72B6B, webOS 11.1), is still in front, and the server does the same on a wake from Active Standby, 4.5 s after it so that the input has had the screen back first, and once more if the input takes the screen back from it within 4 s, unless a source choice, standby, switch-off or server stop cancels it. On webOS 5 and 6, where an earlier takeover release saved `lgDefaultHome` in `home.json`, the setting is restored at server start and cleared. A refused takeover restores auto launch, and switching off waits for pending settings work before restoring it. **Use LG Home** on the Home tab, or `tvwebctl restore-glasshouse-home`, unmounts it; `tvwebctl stop` and a server failing three times in ten minutes do too, leaving it switched on for the server's next start. On webOS 3-6, where the view stops beating, `com.tvweb.home` is closed through WebAppMgr (`killApp`) and opened again, so its page loads afresh. Elsewhere, where the view stops beating, or sends no heartbeat within 5 s of a short Home press with nothing else opened since, and WebAppMgr is not running, `systemctl start webapp-mgr.service` starts it again (with WebAppMgr running, a press is given 20 s before LG's Home has the place). Opened after a wake, or by the boot hook, which writes `/tmp/glasshouse-home-opened-at-boot` for the server to delete as it starts, the same is done where its page has not asked the server whether it is up within 20 s, or where it has but the view sends no heartbeat within 90 s; its unit restarts it only after a crash, so a stop by SIGTERM leaves every web app unable to open until the TV restarts. The layout is in `/var/lib/tvweb/home.json`, and the apps, inputs, channels and cards its rows were last built from in `/var/lib/tvweb/home-lists.json`; when each tile was last opened, for rows set to Last opened, is in `/var/lib/tvweb/home-recent.json`, deleted once no row uses it. Earlier builds installed the developer app `com.tvweb.home` and pointed `defaultApps.home`, `lastInputApp`, `physicalLastInputApp` and the remote key filter's Home at it; a newer server puts back whichever of those still name it and removes the app (on webOS 3-6 `com.tvweb.home` is kept and used as Glasshouse Home's standalone app). On webOS 10 and 11, while it has the place, the preload manager is told not to keep LG's Home loaded (`setPreloadPolicy`, not saved, so a restart without Glasshouse Home has LG's as it was, and sent again each minute since the preload manager forgets it when it restarts); on webOS 11 an LG Home that starts anyway is also stopped. Both end with the place. Uninstalling Glasshouse from the Homebrew Channel switches it off before deleting the server; a failed switch-off keeps the server for retry |
| Custom launcher | A launcher uploaded on the Home tab is unpacked to `/var/lib/tvweb/home-launcher/apps/own`, and which is kept, a web address given instead, and which launcher, if any, is chosen in Glasshouse Home's place (that one, or Glasshouse Minimal, which comes with Glasshouse) are in `/var/lib/tvweb/home-launcher/launcher.json`. While chosen, the app that holds LG's Home's place for Glasshouse Home opens it instead of Glasshouse Home's view; nothing else on the TV changes. **Remove** deletes its folder. A launcher from the first release, in `/var/lib/tvweb/home-launcher/app`, is moved there once |
| Community catalog | Catalog state is kept in `/var/lib/tvweb/community.json`. Community screen savers unpack to `/var/lib/tvweb/screensavers/<id>`, community No Signal screens unpack to `/var/lib/tvweb/nosignals/<id>`, and community launchers unpack to `/var/lib/tvweb/home-launcher/apps/community-<id>`. **Remove** deletes the installed folder and its entry in `community.json`, and switches back to LG's default if the item was active |
| Remote keys | Once a key is changed on the Remote tab, `/var/lib/tvweb/remotekeys-filter.js` is named first in the configd key `com.webos.surfacemanager.keyFilters`, ahead of LG's own filter files, which are not touched, and the mappings are kept in a configd value of its own, `glasshouse.remoteKeys`. configd keeps both across reboots. Where the filter runs, the keys set are also set in LG's own list of streaming buttons, the settings service's `other.mapping_info`, which LG's wake path reads when such a button is pressed with the screen off (it opens the app the list names for the button, from `com.webos.platformstarfish` with mode `hotKey`, whatever the filter does): the entry of a key set to Nothing, an action, a media key or one of Glasshouse's bars is switched off, and the entry of a key set to an app or an input opens that app. LG's own entries are kept in `/var/lib/tvweb/remotekeys-lg.json` and put back for **As LG has it** and by `tvwebctl restore-keys`, and the list is followed and set again when LG writes it back. A TV with no such list is left alone. A key set to a media control sends that key through the network input service when pressed. A key set to Brightness up or down has the filter read and write the picture category's `backlight` in the settings service, one step per press, 10 points or the **Brightness step** set on the Remote tab, which is kept as `brightnessStep` in `/var/lib/tvweb/remotekeys.json` and sent to the filter in `glasshouse.remoteKeys`, repeating while held. Where the filter runs, a Brightness key also puts the input bar's app (`com.tvweb.inputbar`) on the TV, as a key set to the input bar does, and the filter opens it with `{ glasshouse: "osd", kind: "brightness", level, style }` once for each press; its page reads the level and the style from `/api/remotekeys/brightness` while the key is held, which the server answers from a subscription to the settings service's `backlight`, started by the first ask and stopped 30 s after the last, and from a read of the settings service while that has not answered. The style is `lg`, a vertical bar at the right edge laid out like the compositor's own volume bar (`StarfishVolume.qml`), `horizontal`, a pill low on the screen, `vertical`, the same pill upright at the right edge, or `none`, which opens no bar and leaves the app off the TV unless an input bar key needs it. Where the filter runs in the compositor (webOS 10 and below), any bar is drawn there while a Brightness key is set: the filter makes it once as a QML item, `glasshouseBrightnessBar`, in the layer LG's volume view is in, and shows it for each level written, opening no app. The `lg` look uses LG's own bar images, read from `/usr/lib/qml/WebOSCompositor/images/`, where all of them load and the volume view holds LG's volume bar, and the same layout drawn with shapes where they do not; the pills are drawn. A bar at the right edge closes LG's volume bar early when it shows, and LG's volume bar or mute icon opening hides it; LG's mute icon is never closed. The item is taken off the compositor again when the keys are cleared (**As LG has it**, `tvwebctl restore-keys`), and a newer copy of the filter replaces one left over. Where it cannot be made, because there is no volume view to place it in or the QML fails, the app opens; only webOS 10.3.0 has been seen to look right; all but `lg` are kept, as `brightnessBarStyle` in `/var/lib/tvweb/remotekeys.json`, and `horizontal` and `vertical` also as `osdStyle` in `glasshouse.remoteKeys`. The app is removed when no key needs it. **As LG has it** on every key empties the mappings and leaves the filter passing every key on; `tvwebctl restore-keys`, which uninstalling from the Homebrew Channel runs, takes the entry out and deletes the file. configd cannot delete a value, so `glasshouse.remoteKeys` stays behind as an empty map. An uninstall by hand without it leaves an entry naming a file that is gone, which the compositor skips, and LG's filters handle every key. On webOS 11, where the key filters are native, LG's own values are changed instead: a streaming button's entry in the settings service's `other.mapping_info` (including Ivi, Okko, Kinopoisk and LG Shop), the ? button's `other.customShortPress` and `other.customLongPress`, and the configd values `com.webos.keyaction.tvGuide` and `com.webos.keyaction.inputHub`, with what each held kept in `/var/lib/tvweb/remotekeys-lg.json`. LG writes `mapping_info` back at each switch off and on, and the server sets it again; after a wake from standby it writes the list twice, once with `launch_param` changed, so LG's launch library takes it up. **As LG has it** writes LG's value back, and `tvwebctl restore-keys` writes them all back and deletes the file. While the AI button is set, LG's voice assistant (`voiceconductor.service`) is switched off as a background service is, and switched back on for **As LG has it** and by `tvwebctl restore-keys`. A Netflix, Prime Video or Home Hub button set to Screen off, Brightness up or Brightness down has its `mapping_info` entry switched off as for Nothing, and the server answers the press from the system log; Brightness reads and writes the `backlight` key of the settings service's picture category, one step per press, 10 points or the **Brightness step** set on the Remote tab, kept as `brightnessStep` in `/var/lib/tvweb/remotekeys.json`. While the Alexa button is set, `amazon.alexa.view` is blocked with `blockSystemApp` and released the same way, and toasts are switched off for 4 s after each press, with `/var/lib/tvweb/remotekeys-toasts-off` there meanwhile; the server's start switches them back on if it finds it. Whether the Remote tab folds to the remotes in use is kept in the same file as `remotes` when off, and changes nothing on the TV |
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

Glasshouse Home records its first render and frame times in `tvweb.log` when the page loads. While `/var/lib/tvweb/home-trace` exists, it also logs frame and request timings and the server's `luna-send` counts. The [frame trace tool](development/testing.md) removes the trace file when it finishes.

Glasshouse Home leaves empty rows out and centres the remaining rows below the clock. Empty rows reappear as movable strips while arranging.

Glasshouse Home's text, accent and tile highlight colours are saved in `/var/lib/tvweb/home.json` and applied to its view within a few seconds. **Use the default colours** clears the choice.

Glasshouse Home's **Last watched**, **App count** and **CEC addresses** switches are saved in `/var/lib/tvweb/home.json`, on unless switched off. Both dashboards edit the same choices, which reach an open Home view through its heartbeat. The source stays hidden until the saved layout loads.

While Glasshouse Home and its picture details (off by default) are on and the TV is out of standby, a read-only `videooutput/getStatus` subscription records the last video each app plays for the plate. It starts before the first Home visit and stops when either is switched off or the TV goes into standby. Recorded videos stay in memory until the server restarts. HDMI signal and picture-mode reads change no TV settings.

Back on Glasshouse Home reads the TV's recent-app list and its snapshots.
The saved `excludedRecents` list in `home.json` omits selected apps from this
panel and blocks their preview images through Glasshouse's recent-image endpoint.
It does not stop webOS taking snapshots or change LG's native Recents.
Close and Close all stop only the selected listed apps, through
`applicationManager/closeByAppId` for native apps and WebAppMgr's `killApp`
for web apps, and confirm they have stopped before removing their cards with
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
stops them too. Results and launch targets stay in memory.

Aborted package uploads close their staging file even when the abort arrives
before the file opens on Node 0.12, then remove the file.

## Stored calibration files

The OLED Care tab lists the picture calibration files in
`/mnt/lg/cmn_data/external_pqldb` with their size and SHA-256. The files are
opened for reading only. The list carries sizes and checksums, never contents.
Nothing is shown, and `/api/lutslots` reports `available: false`,
where the folder does not exist.

## Home-screen app port

Glasshouse Home's page, staged in `/var/lib/tvweb/home-takeover` and mounted over LG's Home, has the port filled in the same way each time the server stages it.

The dashboard's TV app and the Homebrew Channel's app are static pages and open the dashboard at the port in a `var PORT = n; // tvweb:port` line. At every start the server rewrites that line in each installed copy (`/media/developer/apps/usr/palm/applications/com.tvweb.dashboard/index.html` and `.../io.github.rorygallagher2024.lg-webos-dashboard/index.html`) to match `port` in `config.json`. Only that number changes; reinstalling the app brings the default back until the next start.

## Network

The dashboard listens dual-stack on port 8080 (IPv4-only on a kernel without
IPv6), on the whole network unless it is limited
to the TV itself in `config.json` or from Settings on the TV. Installed from the
Homebrew Channel it starts limited to the TV, until the owner opens it during
setup. While a phone is being used to enter Home Assistant details,
port 8081 answers a one-time code for up to ten minutes. The server connects out
only to the configured MQTT broker, to the NTP server when one is configured,
and, when update checks are switched on, to GitHub's releases API. Update checks are off by default.

With an IPTV playlist added on the Home tab, the server also connects to that
provider: to read the playlist each night and its guide every six hours, the
added channels' logos, and the stream of a channel while Glasshouse Home
plays it. When a channel won't play, the server reads that stream's playlist,
and its first variant's, once an hour at most, to see whether it is protected.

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
`/var/lib/tvweb/art-pictures`.

With an app's DNS set to a DNS-over-HTTPS address on the Apps tab, the server
answers DNS on `127.0.53.1` upwards, port 53 over UDP and TCP, reachable only
on the TV, and posts each of that app's lookups to the address over HTTPS.

With **Share app icons** on in the HA & MQTT tab (`iconServer` in `config.json`), port 8082 (the dashboard's
port plus two) answers on the whole network, dual-stack like the dashboard,
with installed apps' icons at `/icons/<appId>.png` and nothing else: no other
paths, no listing, read-only and without a token, whatever the dashboard is
limited to. An icon is only read from inside its app's own folder,
whatever the app's `appinfo.json` names. Anyone on the network can tell which
apps are installed by asking for their icons. Off by default. A port already in use is logged and left, and the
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
Control page also has quick toggles below Playback, using the same commands and
write permissions. Both dashboards hide the Ambient Light tab when neither
integration is available; saved links then open Control on the web or Metrics
in the TV app.

Screenshots are offered on webOS 10 only, and are off until switched on in the TV app or on the Tools tab
(`screenshots.enabled`); until then the key
filter carries none of their code and no cleanup runs. Switching them off puts screenshot keys back
as LG has them and deletes the saved images. If either step fails, the gallery stays
hidden and the switch offers a retry while the server runs.

Screenshot assignments write PNGs only under `/tmp/capture_*.png`.
Captures disappear when the TV restarts.

While the server runs, cleanup targets `screenshots.maxMiB` in `config.json`
(32 MiB by default), deleting the oldest matching regular files first.
It keeps the newest capture and files modified within 15 seconds, and uses the
same checked deletion as the API.
Cleanup runs at startup and every 20 seconds; errors are logged
and retried later. Remote captures can accumulate while the server is stopped.

The screenshot API lists and reads these temporary images on the TV or with a
dashboard token. Changing the switch, deleting a selected image or clearing
all images requires the same access, controls enabled and the existing JSON
and Origin guards. Read access remains
available with controls disabled. Image reads refuse symlinks and keep the
opened file descriptor through serving, with private, uncached responses.
The Tools gallery deletes a selected image or clears all listed screenshots
after a second press within five seconds. Clearing uses the same file checks
as individual deletion; other files, symlinks and directories are left alone.
A failed deletion reports the error and refreshes the remaining images.

A remote key assigned to screenshots stores its capture method and size in
the existing remote-key mapping. Each press calls the capture service from the
compositor filter only when LG identifies the source as `RCU` or `MRCU`, and
shows a notice pointing to the gallery or reporting an error; holding the key does not repeat.
Network and unknown sources cannot capture; the dashboard/API only manages
saved images. The assignment works without the server and is
removed with **As LG has it** or `tvwebctl restore-keys`. Screenshot assignments
are not offered through webOS 11's native mappings.
### Color shortcuts on webOS 11

Color assignments are kept with the other keys in `/var/lib/tvweb/remotekeys.json`, included in settings backups and retained by the updater. While a color is assigned, the existing remote-button worker reads the physical key and the server launches the saved app or input. No native library, LG mapping or filter chain is changed. The original key still reaches LG and the foreground app. **As LG has it** removes that shortcut; `tvwebctl restore-keys` clears all shortcuts and releases the reader when no other feature needs it.
