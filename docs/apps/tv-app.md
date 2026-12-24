# The TV app

The dashboard can also run directly on the TV's home screen, driven by the remote, for when there is no phone or laptop to hand.

It is drawn on true black for OLED panels in 1080p, with high-contrast text and a layout designed for remote control: Left and Right flip between sections, Up and Down move within rows, Channel Up and Channel Down page through long lists, and OK acts on the selected item.

![The Glasshouse TV app showing live hardware metrics, temperatures, and storage health on true black](../screenshots/tv-app.png)

*The TV app's Metrics view, showing SoC temperature, CPU load, memory, swap, eMMC storage wear, and TV model.*

### Remote navigation

The TV app is operated entirely with the LG remote control:

* **Left / Right**: Switch between dashboard tabs (Apps, OLED Care, Picture, Audio, Home, IPTV, System, Metrics and others the TV has). The app opens on the tab used last.
* **Up / Down**, or the Magic Remote's wheel: Move selection row by row, automatically skipping section headings.
* **Channel Up / Channel Down** (or **Page Up / Page Down**): Jump 6 selectable rows at a time to quickly page through long lists, such as the Homebrew Channel catalog, installed apps, or system options.
* **OK / Enter**: Toggle switches, expand options, or confirm app installations and actions.
* **Back**: Return to the previous view from sub-menus (such as app preview details) or exit the app.
* **Magic Remote pointer**: Clicking a row selects it and clicking it again acts on it; clicking a tab opens it.

### Picture settings

The **Picture** tab has the same settings as the web dashboard's
[Picture tab](../dashboard/picture.md), for the picture on screen. OK on a
slider starts adjusting it: Left and Right change it, faster while held, Up and
Down take bigger steps, and OK or Back finish.

### TV & Radio

The **TV & Radio** tab opens the guide, finds channels by name, country and picture
quality, and adds, removes and reorders them. See
[Choosing channels](../dashboard/iptv.md#choosing-channels).

### Audio capabilities

The **Audio** tab has the same rows as the web dashboard's
[Audio tab](../dashboard/audio.md): LG's sound settings and each input's audio
format, then the TV model, the DTS declaration, the incoming audio and the
negotiated return channel, then **DTS forwarding** with an Experimental badge,
and the format declarations. Enabling forwarding takes a second OK; disabling
takes one. Where no helper profile matches, the row says why and does
nothing.

![Audio tab on the office G3, showing its sound settings](../screenshots/audio-g3-tv-sound.png)

### First-run setup wizard

Opening the TV app on a fresh install starts an on-screen setup wizard that immediately shows a QR code and address for the web dashboard on your home network (users who want the dashboard closed to the network can set `"host": "127.0.0.1"` in `config.json`), alongside a quick remote-driven flow:

1. **Welcome & QR code**: Scan the QR code to jump straight to the full web dashboard on your phone, or press **Get started** to continue on the TV.
2. **Recommended setup**: Choose between applying Glasshouse's recommended settings for your TV's webOS version (on webOS 4–10: Glasshouse Bar, Glasshouse Input bar, Glasshouse Settings, Tracking & ads off, the Clock screen saver, and Stay connected when off where Always-on is supported; on webOS 11 and older webOS: Tracking & ads off, Clock screen saver, and Stay connected when off where supported) or keeping LG's defaults to decide later. Skipped automatically if you have already customised Glasshouse via the web dashboard, and also shown as a dismissible checklist card on the web dashboard for fresh installs.
3. **Stay connected when off**: On TVs with Always-on support (webOS 7+), shown if Recommended setup was skipped or declined, defaulting to **Yes, keep it connected** so Glasshouse and Home Assistant remain reachable with the screen off.
4. **Home Assistant**: Optionally connect your TV to Home Assistant via MQTT by scanning a one-time phone link.
5. **Ready to go**: Review your setup alongside the web dashboard QR code and open the dashboard.

All choices made during setup can be changed at any time from the TV app's **System → Settings** or the web dashboard.

![Welcome screen of the Glasshouse TV app setup wizard with web dashboard QR code](../screenshots/tv-app-setup-welcome.png)

*The setup wizard welcome screen with an immediate QR code for the web dashboard.*

![Recommended setup choice in the TV app setup wizard](../screenshots/tv-app-setup-recommended.png)

*Choosing Glasshouse's recommended settings for this TV's webOS version or keeping LG's defaults.*

![Home Assistant phone pairing QR code in the TV app setup wizard](../screenshots/tv-app-setup-handoff.png)

*Scanning the phone handoff code to configure Home Assistant without typing on the remote.*

![Setup wizard summary screen ready to open the dashboard](../screenshots/tv-app-setup-summary.png)

*The final summary screen confirming your settings alongside the web dashboard QR code.*

![Recommended settings checklist card on the web dashboard](../screenshots/setup-web-recommended.png)

*The dismissible Recommended settings card shown on the web dashboard for fresh installs.*

> [!TIP]
> **Testing the setup wizard**: To test or verify the setup flow without modifying TV settings, start the server with the `--emulate-setup` flag, or open the web dashboard in a browser with `?setup=1`.

### Pairing and settings

![The System tab: Updates, Settings and Screenshots at the top, then power and standby](../screenshots/tv-app-system.png)

*System, with Glasshouse's own pages at the top. Back, or Left, returns from one to the row that opened it.*

**Settings**, at the top of its **System** tab beside **Updates** and **Screenshots**, gives the web dashboard's address, with a QR code to scan on a phone: the TV's DNS name where the home network's DNS has one, with its IPv4 and IPv6 local addresses under it.

Scanning the code automatically pairs the phone with the TV, passing the access token if one is configured, allowing the dashboard to be opened without typing an IP address with the remote.

While the web dashboard has a [password](../dashboard/server.md#viewing-and-privacy), a **Password** row switches it off, with a second press to confirm. That is the way back in when it is forgotten.

![Settings in the TV app, showing web dashboard address and pairing QR code](../screenshots/tv-app-settings.png)

*The Settings view, presenting the web dashboard's LAN address and phone pairing QR code.*

### Installing apps

The **Apps** tab can install packages directly from the Homebrew Channel catalog: **Install apps** lists catalog entries by title, with updates first, including those from [other app catalogs](../dashboard/apps.md#other-app-catalogs) added in the browser dashboard. Apps with an update are also at the top of the tab, so OK there updates one. The preview shows the app's background services, root access switches, and free storage space before confirming the install with the remote.

![Apps tab on the TV app, showing Homebrew catalog installation and home screen app hiding](../screenshots/tv-app-apps.png)

*The Apps view, showing Homebrew Channel catalog browsing and system app hiding.*

### Glasshouse Home

The **Appearance** section sets the [colour and transparency](../dashboard/appearance.md) of the bars and Glasshouse Settings.

The **Home** section sets up [Glasshouse Home](../dashboard/home.md) from the TV, as the browser dashboard's Home tab does, and is left out on a TV with neither Glasshouse Home nor LG's Home's options. Its rows follow the browser dashboard's [Home customisation](../dashboard/home.md#home-customisation): Open Home at power-on wherever the TV has it, system app hiding, which hides built-in LG apps (such as Always Ready, Alexa, or Camera) from whichever Home screen is in use, and LG's Home's layout while LG's Home is the TV's Home. A TV without Glasshouse Home, such as a B8, has these alone. It has the on/off switch (a second press confirms), a way to open Glasshouse Home while it is on, the order of its rows, then a section for each row in that order: each row's Order (Your order or Last opened), apps and inputs each shown or hidden, and the channels added, each removed with OK, with **Add channels** listing the TV's channels not yet on Home. Then whether wallpapers are uploaded (they are uploaded from the browser dashboard), and **Reset the layout**. Moving tiles within a row is done on Glasshouse Home itself, by holding OK.

### Sleep timer and power

The **System** tab has the sleep timer under **Timers**: each press of OK moves it to the next of 10, 30, 60, 90 and 120 minutes, then off. Its **Power** section, last in the tab, has **Power off** and **Reboot**, the full restart the browser dashboard's Control tab offers. Each takes a second press of OK within five seconds, and warns first while an app is installing. Both are left out when `allowPower` is false in `config.json`, as on the browser dashboard.

### Adding and removing the app

A first install of Glasshouse adds the app to the TV's home screen; updating an existing install leaves the home screen alone.

The app can be added or removed at any time:

* **From the web dashboard**: Go to the **Server** tab and toggle the TV app.
* **From deploy.sh**: Pass `--app` to add it or `--no-app` to omit it during installation.

Removing the app changes nothing else, since the dashboard server continues to run in the background and reaches any browser on the network regardless. Where a TV model will not take the app, the control is hidden and everything else works as before.

### Ambient Light

The **Ambient Light** top-level menu sits between **Audio** and **Screen Saver**. **Hue Sync** and **PicCap**
have their own categories, in that order, with **Hue Sync Enabled** and
**PicCap Enabled** switches. An unavailable integration is hidden, including its
category heading. The menu is omitted when neither integration is available.
PicCap supports Hyperion or HyperHDR. All Hue Sync controls are shown directly:
brightness, intensity, Video/Game mode, entertainment area, background light for
each mode, automatic start and its notification. Press OK to toggle or cycle a
setting. For brightness, press OK, adjust with the arrows, then OK or Back to
finish. Controls respect read-only, busy and stale states; failed actions show a
brief error. See [Ambient Light](../dashboard/ambient-light.md).

![Ambient Light controls in the TV app, simulated data](../screenshots/huesync-tv-controls.png)
