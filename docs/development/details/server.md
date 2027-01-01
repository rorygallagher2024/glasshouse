---
search:
  exclude: true
---

# Server in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Server](../../dashboard/server.md).

## Overview

The **Server** tab, `/?tab=server`, holds Glasshouse's own settings in two sub-tabs: **General** and **Advanced**, for developers and home-lab setups (`/?tab=server&open=advanced`). The sub-tab last chosen opens again in that browser. Preferences for this browser (theme, sidebar, screen glow and language) are in the sidebar, and search finds each of them.

## General

*The version and updates beside the release notes, then the TV's name and app, the password, watch time and screen glow, backups, and About Glasshouse.*

### Glasshouse

Shows the installed version, the server's memory and how long it has been running, and whether a newer release is out. **Check now** looks straight away, and **Install** appears when there is something to install. **Release notes** beside it give a short summary of each release, with a link to its full notes: while an update is out, each release since the installed one, marked **New**, then the installed release, marked **Installed**, and the two before it. They come with each update check, so they stay whether or not there is an update. Package installs close the Glasshouse app and keep no rollback copy. For installs made with `deploy.sh`, **Roll back**, under the version, puts back the version installed before, after asking first. [Updating](../../managing.md#updating) covers installs from before the tab existed.

Under **Updates**, **Check for updates daily** looks once a day on its own, and lets Home Assistant offer the update.

**Ask on the TV**, shown with the daily check on, puts a release it finds to whoever switches the TV on, with the [question dialog](../../HOME-ASSISTANT.md#8-ask-a-question-on-the-tv) drawn as a card with Glasshouse's mark in the bottom right corner, which fades in and out: the release's summary, **Update now**, which installs it as **Install** does, and **Later**, which has the focus, so an OK pressed for something else installs nothing. It asks about 20 seconds after the TV wakes from standby, never while something is being watched, over a screen saver or over a question from Home Assistant, which it waits for. Unanswered, the question goes after a minute and comes back after the next wake; answered, that release is not asked about again, and the next release is asked about anew. After **Update now** the card stays up and follows the update a step at a time, with a bar: checking the release, downloading it, installing the files and restarting Glasshouse, then says the new version is installed and closes. A failed update says why on the card and in a notice; **Back** closes the card and leaves the update to finish. It needs controls on, and is off by default. Where the last check is more than 20 hours old, as on a TV that sleeps or stops while it is off, the release is looked for first.

**Install updates automatically**, also shown with the daily check on, installs releases without asking. It is off by default, and switching it on switches **Ask on the TV** off, and the other way round. While it is on, **Wait before installing** sets how long a release must be out first: **Straight away**, **1 day**, **2 days**, **3 days** (the default and recommended), **5 days** or **7 days** (or any whole number from 0 to 30 in `update.autoDelayDays` in `config.json`). The chosen wait is kept when automatic updates are switched off or when switching to **Ask on the TV**, and is included in settings backups.

* **Which release:** the newest one that has been out for the chosen wait. A release withdrawn in that time, by deleting it or marking it as a pre-release on GitHub, is never installed this way. With **Straight away**, the newest stable release is chosen without waiting for a release date or clock alignment.
* **TVs that keep running in standby:** ten minutes after the TV is switched off, then looked at again every hour. An OLED42C24LA with **Stay connected when off** on is one.
* **TVs that sleep or stop:** nothing can be installed while they are off, so about a minute after the TV is next switched on, with a notice on the TV. An OLED65B8SLC is one: it sleeps about five seconds after it is switched off.
* **What it waits for:** a channel playing in TV & Radio, a recording that is running or starts within half an hour, and an app being installed.
* **If it fails:** the same release is tried three times in all, then left until the next one.

**Update pop-up** shows a pop-up in the browser it is switched on in when a newer release is out, over whichever tab is open, with the release's one-line summary. **Update** installs it the way **Install** does, with its progress in the pop-up, and **Dismiss** leaves it until the next release. It is off by default and kept per browser. Where controls are off, the pop-up only says it is out.

### This TV

**TV name** is the name under Glasshouse in the sidebar, and the TV's name in Home Assistant. Left empty, it is LG and the model, such as LG OLED42C24LA. A new name shows at once, with no restart.

**App on the TV's home screen** adds or removes [the dashboard's own app](../../apps/tv-app.md), which opens it on the TV and is driven by the remote.

### Viewing and privacy

**Password** asks for a password when the dashboard is opened on another device. It is off until one is set here. Each browser then signs in once and stays signed in for 90 days. The TV's own apps, Home Assistant (over MQTT) and anything using a [token](../../SECURITY.md#the-basics) carry on without it. **Change password** signs out every other browser, **Sign out** this one, and **Sign out everywhere** all of them. If it is forgotten, switch it off on the TV: in the Glasshouse app, under **System**, then **Settings**. While telnet is open the row says so, since telnet gives anyone on the network full control without a password. [Security](../../SECURITY.md#a-password) says what the password does and does not protect.

**Watch time** counts how long the screen is on, per app and input, for [the Metrics tab](../../dashboard/metrics.md#watch-time) and Home Assistant. It is off by default, as it records what the household watches. **Clear history** deletes what has been kept, whether counting is on or off.

**Screen glow** lets a dashboard light the top of its page with the colours on the TV's screen, the left and right halves each lighting their side, as a room takes its light from the TV. Each browser switches it on under **Preferences** in the sidebar, on the [Appearance](../../dashboard/appearance.md) tab, or with the glow button beside the light and dark switch at the foot of the page, and it is off until then. Searching for "glow" finds them. While it is on and the page shows, the dashboard reads the colours every 3 seconds: the TV captures its screen at 64 by 36 pixels, works out the colours and deletes the capture, so only the colours leave the TV. It pauses while the source says a game is playing, or while PicCap or Hue Sync is capturing the screen, and gives nothing over protected video, such as Netflix's, which the TV captures as black. Switched off here, no dashboard can turn the glow on. On a TV with no screen capture service, the row says so in place of the switch, and the glow is not offered. See [Screen glow](../../dashboard/index.md#screen-glow).

### Backup

**Settings backup** saves the TV's settings to a file, and restores one, on the same TV or another. A restore sets only the settings the TV has and offers, each the way its switch on the dashboard would, skips those LG greys out at the moment, such as an HDMI input's settings while another input is on screen, and says how many it changed and skipped. Glasshouse restarts if its own settings changed. A backup also lists the apps installed from the Homebrew Channel or by hand. A restore installs none of them itself: those the TV lacks and the Homebrew Channel catalog has are offered on the [Apps tab](../../dashboard/apps.md) with **Install all**, each through its usual preview, which stops for a choice such as root, and those not in the catalog are named to install by hand.

| In a backup | Left out, and why |
| :--- | :--- |
| LG's sound, device, HDMI, pointer and promotion settings, its diagnostics and fault log uploads, and Glasshouse's preferred sound output and headphone pause setting | Picture and game settings: LG keeps them per input, picture mode and game genre, tuned to the panel |
| LG Logo Display, Quick Start+, Always-on and its nightly hours, Always Ready, Wake on LAN, Auto device detection, opening Home at power on, the standby light, the 12-hour clock | OLED care, the service menu lock and the logo light, which suit one panel or model |
| Ad blocking and your own hosts list, Limit ad tracking, and live content recognition when it is off | Live content recognition when it is on, and LG's other agreements: switching them on agrees to LG's terms, so that is done on the TV |
| Background services switched off, Network device scans (which a set-top box controlled by the Magic Remote needs on), saved web pages (a restore adds those missing), remote keys (with which remotes the Remote tab is for) with their Brightness step, Level bar style and Show the sound system's volume, and Quick Access | Hidden system apps, which restart LG's app manager to apply, and blocking LG's TV updates, to choose on each TV |
| The screen saver and how long before the TV switches off, Dim the picture while muted, and Notification sound | LG's On and Off Timers |
| [Add-on](../../dashboard/addons.md) settings, for the add-ons the TV has | Add-ons themselves, which are installed from the catalog |
|, | Hue Sync app settings, which belong to Hue Sync, and Hue Sync/PicCap streaming actions |
| Glasshouse Home's layout | Whether Glasshouse Home is on, whether the TV starts on it or on Glasshouse IPTV, whether an app that closes returns to the last input, a custom launcher, wallpaper pictures and IPTV playlists, which can hold logins |
| Logging, the log server, the time server, watch time and daily backups being on, screen glow being allowed, the browser saved web pages open in, Prometheus, the daily update check, Ask on the TV, Install updates automatically and the screenshot storage target, and the controls chosen for Glasshouse Settings | Who can reach the dashboard (password, port, host, token, controls), MQTT, Home Assistant API, per-screen-saver entity, colour and random pool choices, the TV's name, the experimental switches, the screenshot opt-in, and watch time itself |

Backups save the presses and holds underneath **Use number keys for navigation**. Restoring a backup updates those choices and leaves the switch as it is. If navigation is on, the restored choices take effect when you turn it off.

A remote key or Quick Access key set to an app the TV doesn't have is named as not set. A key, input or service only one TV has is left as it is.

**Daily backup** saves the same backup on the TV once a day, in `/var/lib/tvweb/backups`, and keeps the last 7. It is off by default. Switched on, it saves that day's at once, then one each day the TV is on, as the server checks hourly. Each one kept is listed by its date with **Download** and **Restore**. Switching it off keeps those saved.

### About Glasshouse {#about}

What Glasshouse stands for, and links to this documentation, the list of issues for reporting a problem, the source code, the [privacy policy](../../privacy-policy.md), the [licences and trademarks](../../licences.md), and [Buy me a coffee](https://buymeacoffee.com/rorygallagher2024), for anyone who would like to support the project. **About** at the foot of every tab opens the same.

## Advanced

Nothing here needs changing for everyday use.

### Network

* **Dashboard port** is the port the dashboard answers on, 8080 unless changed. Change it when another app on the TV needs 8080 (Stremio's background service binds it, and fails to start while the dashboard holds it). Saving checks the port is free and leaves room for the three Glasshouse uses after it, writes `port` to `config.json` and restarts the server; the page then opens on the new address. The TV apps that open the dashboard follow the new port at the server's next start.
* **Set the clock from a time server** switches the TV over to [a time server on the local network](../../ntp.md), for networks that run one. Switched on, it asks for the server's address. Switched off, the address is kept for next time.
* **Internet connection** (collapsed under **Network**, and under **System → Settings** in the TV app) lets supported TVs choose how webOS checks connectivity when the router blocks internet access or LG's servers: **LG check** (default), **Custom check** (HEAD request to a public HTTPS URL; 2xx counts as online and the site sees the TV's public IP), or **Simulate internet access** (answers locally on the TV without granting internet access). Both alternatives still need a DNS answer for `lgtvonline.lge.com`. On TVs configured with `TakeDnsIpResolutionAsOnline=true` (such as an OLED42C24LA on webOS 9.2.2 or OLED55C22LB on 10.3.1), webOS normally marks the TV online from DNS alone without sending an HTTP probe; the dashboard notes this and shows simulation as enabled and standing by rather than unconfirmed. Use **Check now** to repeat the check. On the TV app, pressing OK on **Connection check** activates the next mode immediately; edit the custom URL in the web dashboard.
* **DNS servers** (collapsed under **Network**) reads and updates the active connection's whole-TV DNS servers (**Automatic** or **Custom**, up to three IPv4 or IPv6 addresses; loopback, multicast, unspecified and link-local IPv6 addresses are rejected) via ConnMan D-Bus (`net.connman.Service.SetProperty` on `Nameservers.Configuration` through `busctl`). Proposed custom servers are probed directly over UDP port 53 before switching; after applying, Glasshouse waits briefly for ConnMan to reflect the change and verifies DNS through the TV's local DNS proxy (`/etc/resolv.conf` loopback) where present, or directly against the effective servers otherwise, automatically rolling back to the exact previous mode and servers on failure. On TVs without `busctl` write support, the section stays read-only and shows active servers. Separate from per-app DNS and DoH on the Apps tab, and not included in settings backups.

### Touchpad

* **Pointer input** adds a trackpad under Control for moving, clicking and scrolling the TV cursor, with WebSocket or HTTP and 60, 120 or 240 updates per second; 120 is the default and recommended rate. Its descriptions explain the connection lifecycle and the dashboard batching rate's effect on smoothness and TV work; it does not limit other API clients.

### Developer

* **Prometheus metrics** turns on the [Prometheus endpoint](../../PROMETHEUS.md).
* **Read-only token** lets monitoring, such as Prometheus, Uptime Kuma or Home Assistant, read the TV's state without being able to change anything. **Generate** makes one and shows it once, to copy, and **Remove** stops it working at once. Both need a [token](../../SECURITY.md#the-basics) in `config.json`, and the dashboard opened with it.
* **Web app debugger** controls whether Glasshouse allows network access to Developer Mode’s inspector. The switch shows the saved preference. With access off, Glasshouse tries to block port 9998 separately for IPv4 and IPv6. Opening Advanced or expanding the status checks the TV’s TCP listeners. **Blocked** means Glasshouse confirmed the firewall rule. **Not listening** means the debugger has no listening socket on that protocol. **Local only** means it listens only on the TV itself. **Potentially exposed** means it listens for network connections without a confirmed block. An unreadable table leaves the result **Unconfirmed**. These are snapshots, not a test from another device. **Retry** repeats blocking without changing the preference. Developer Mode off disables the switch. A TV without firewall support shows the listener status without the switch.
* **SSH keys** lists the public keys that can log in as root over SSH, in `/home/root/.ssh/authorized_keys`, by comment, type and SHA256 fingerprint, as `ssh-keygen -l` prints it. A key with no comment is numbered, as **Unnamed key 1**. A public key pasted in is added, and **Remove** takes one out. While the file is there, the Homebrew Channel leaves root without a password, so only those keys get in. **Delete the key file** stops every key at once, and from the next reboot the Homebrew Channel gives root the password `alpine`, which everyone knows; until that reboot nothing can log in over SSH. The row says which applies now and after the next reboot, and offers **Reboot now** when they differ. None of it applies while SSH is off in the Homebrew Channel. Changing the keys needs a [token](../../SECURITY.md); without one the row only lists them, by type and fingerprint.

### Experimental features

Hiding built-in apps from the Home screen, custom screen savers on webOS 12 and later, the Home screen layout on webOS 10 and 11, and [120 frames a second](../../120hz.md) on a TV that allows it. See [Experimental features](../../experimental.md) for why they are experimental.
