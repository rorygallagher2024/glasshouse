---
search:
  exclude: true
---

# Apps in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Apps](../../dashboard/apps.md).

## Overview

The **Apps** tab, `/?tab=apps`, opens with interactive overview cards (**Installed**, **Catalog**, **Background**, and **DNS app configuration** when the TV sandboxes apps) and a segmented bar underneath to switch between the **Installed**, **Catalog**, [Add-ons](../../dashboard/addons.md), **Background**, and **Network** views. When catalog updates are available, the Catalog card and tab show how many. What the remote's keys do is on the [Remote](../../dashboard/remote.md) tab.

## Installed

### Manage applications

Lists the apps downloaded from the LG store or installed by hand in a card grid, with their version, vendor, a live filter field when several are installed, and a storage badge showing disk footprint. Launch opens the application on the TV, while Uninstall deletes an app completely and frees its storage. LG's built-in apps can't be removed this way; they can be [hidden](../../dashboard/home/lg-home.md#hide-home-screen-system-apps) instead. On webOS 2, LG also built an icon for Netflix, Amazon, BBC iPlayer and Wuaki.tv into the TV, which stays after the app is uninstalled. To take it off Glasshouse Bar, choose **Hidden** for the app under **Rows and tiles** on the **Home** tab; to take it off LG's Home, use **Hide home screen system apps** there.

### Remove LG-pushed apps

Automatically uninstalls new promotional stub apps (`type: "stub"`, `internalInstallationOnly: true`, `removable: true`) that LG pushes into `/media/cryptofs/apps/usr/palm/applications` in the background, while keeping the LG Content Store working. It's on by default, and stays off once switched off. Switching it on, or its first start with Glasshouse, records any existing stub apps as a baseline so they are left alone; only newly pushed stubs, or baseline stubs uninstalled later and then re-pushed by LG, are removed. While the Privacy tab's **Everything** ad blocker is on, forced pushes are already blocked at the network level, and this toggle stays available if you later switch back to **Ads & telemetry**.

### Saved web pages

Lists the web pages on the Home screen, each of which opens in the TV's browser. They are on Glasshouse Home's Apps row too. A page saved from the browser takes its whole title as its name, so a long one can be given a shorter name here. Pages can also be added, pointed at a new address, or removed.

With the [Chromium browser](https://github.com/sarahahzub/WebOS-Chromium) installed, **Open pages in** chooses the browser that Glasshouse Home, Glasshouse Minimal and custom launchers open saved pages in. LG's own Home screen opens each tile in the app it belongs to, which is LG's Web Browser for pages added here or saved from it. If the chosen browser won't open, as after Chromium is uninstalled, the page opens in the tile's own browser. A browser that is slow to start is waited for, not replaced by the other. While the chosen browser is updating, the page doesn't open, and Glasshouse says to try again in a moment.

### Hide LG system tiles

On webOS 11, hiding a built-in tile updates its launch point directly; LG keeps that `hidden` flag across TV restarts. Glasshouse records the tiles it hid and restores them automatically before removing its server on Homebrew Channel uninstall. For a manual uninstall, run `tvwebctl restore-tiles` first; if LG refuses a restore, the tile stays recorded and automatic uninstall keeps Glasshouse installed so restoration can be retried.

## Catalog

### Install homebrew apps

Lists the Homebrew Channel catalog with a unified toolbar holding category filters (All, **Updates** when updates exist, Media, Games, Utilities, Ambilight, Screensavers), keyword search, and a **Refresh** button, with Install, Update or Uninstall for each app and Launch beside an installed one. The catalog shows 12 apps at a time in a card grid, with **Show 12 more** beneath; a search or category looks through the whole catalog. Downloads are checked against the catalog before they are installed, and the dashboard opens a confirmation modal when something needs a decision, such as replacing a copy installed from the LG store.

The outlined **View source** control beside Install, Update or Uninstall opens an app's declared source repository in a new browser tab when its catalog provides a valid absolute HTTPS address. It stays available while installation is disabled, in progress or complete. Apps without a valid source address have no source control.

GitHub release-download and archive addresses open the repository's main page. Other source addresses keep their path, including links to specific source files or directories. A direct `.ipk` download has no source link when its repository cannot be identified this way.

After a [settings backup](../../dashboard/server.md#glasshouse) is restored, the apps it listed that this TV lacks and the catalog has are shown above the catalog. **Install all** installs them one after another, each as if picked from the catalog, so it stops for any decision; **Dismiss** forgets the list.

### Other app catalogs

Catalogs other than the Homebrew Channel's, such as the one a developer keeps for a fork of an app. Pasting a catalog's address and choosing **Add catalog** lists its apps here, each with Install, Update or Uninstall (and Launch, once installed) and the catalog it is from, and they are checked for updates with the rest. A GitHub repository's page can be pasted in place of the address, and the dashboard reads the `repo.json` it keeps, as many such catalogs do. Each catalog shows how many apps it offers, or why it could not be read, and **Remove** takes it off the list; apps installed from it stay on the TV. Their apps show 12 at a time in a card grid, as the Homebrew Channel's do, with a search box once there are more than 12.

A catalog can include an app's manifest directly or link to a separate HTTPS manifest. If an app's manifest cannot be read, that app is skipped and the rest of the catalog still loads.

These apps are listed apart from the Homebrew Channel's, so an app both list, such as YouTube AdFree and a fork of it, shows in each, and Install or Update installs the one in that list. Where the TV has an LG store app under the same id, as YouTube is for YouTube AdFree and its forks, the catalog's app shows as not installed, and installing it asks before replacing the store's. One LG built into the TV under the same id, such as the app behind the Rakuten TV button, does not count as installed either. An app from an added catalog is never given root without asking, as for an install from a URL.

Apps here also show **View source** when their catalog declares a valid HTTPS source address, regardless of where the repository is hosted.

Adding or removing a catalog needs **Install app from a URL or file** turned on, or a token, since whoever runs a catalog chooses what it offers to install. Catalogs listed in `config.json` show here too.

### Install app from a URL or file

Installs an `.ipk` package from outside the catalog. Side-by-side **From URL...** and **Upload .ipk** panels download an `.ipk` from an http or https address (with an optional sha256 to check it against) or upload one from the browser. Both show the same preview modal as a catalog install.

It is off until it is switched on in this section (after a warning) or a token is set, since a package from outside the catalog can run anything on the TV. A request from the TV itself is always allowed.

## Background

### Apps in memory

Lists user-facing apps currently open or loaded in memory on the TV, sorted with the app in front (**In front**) first and then by resident memory (**{mb} MB**). Choosing **Close** stops an app's process and frees its memory right away, and **Close all** stops every listed app at once. Essential TV shell components, input overlays, the screensaver, AirPlay and Glasshouse's own views are left out and cannot be closed here.

### Apps kept ready in the background

LG keeps some apps loaded so they open faster, including ones that are never used, and each takes up memory. Each app is a tile with roughly how much memory it takes once loaded, and whether it is loaded now; choosing one switches it off, or keeps it ready again. A switched-off app's tile is dimmed and marked in orange, the colour the Apps tab uses for a change from LG's own setting.

Switching an app off frees its memory once the app is next closed or the TV restarts, and it then takes a few seconds longer to open. **Search**, LG's search and voice app, is listed too: LG loads it once at each start, and with it off Search opens about a second slower (on a C2, 1.35 s rather than 0.28 s), which matters little if the remote's microphone button is set to something else. Switching it back on returns it to LG's setting. Home, Live TV, the HDMI inputs and the other parts the TV relies on are not listed, and the section only appears on TVs that keep such a list. On webOS 11.2 the TV keeps none in its settings; the list comes from the preload manager itself, which is told about switched-off apps at each start and switch-on. Where the TV's settings and the preload manager disagree, an app either of them keeps ready is listed.

### Close LG's input apps when not in use

Live TV and each HDMI input are apps of LG's, and each stays loaded once it has been opened. With this on, each is closed after 5 minutes off screen, which frees its memory. On a B8 (webOS 4.4.3), Live TV and the four HDMI inputs together held about 275 MB of its 2 GB.

An input that has been closed opens as usual, about half a second slower. The one in front is never closed, nor one on screen beside another app. Live TV is closed only while **Open TV channels in** is set to Glasshouse on the [TV & Radio tab](../../dashboard/iptv/index.md), and not while LG is recording.

It is off until switched on, and shown only on TVs where it helps. Some load their input apps again within seconds of being closed, such as a C2 (webOS 9.2.2), and are not offered it.

### Turn off background services

Stops background services that most TVs don't need, such as the connected-car listener, the USB camera watcher, LG's voice control and microphone daemons, LG's usage logger, LG's diagnostics and telemetry uploaders, Live Pick and sports alerts. Only the services present on the TV are listed. A service switched off stays off across restarts, and is stopped again if something on the TV starts it.

**Voice Control & Microphone** also holds down LG's Alexa and ThinQ wake-word listeners and dynamic voice helpers (`voiceinput.sound`, `voiceinput.preprocessor`, `voiceinput.hidraw`, `voiceinput.network`, `voiceclick`) where the TV has LG's own list of services not to start: they keep calling or starting the voice services even with the units masked. Off, holding the Settings button can pause before opening on webOS 10 while Settings waits for the voice services (a short press still opens immediately).

**LG Account** is LG's account client. Settings waits for it before it opens, which with LG's servers blocked took up to 30 seconds on a B4 (webOS 10.3.2); off, Settings opened in under 2 seconds rather than 8. Off, anything that needs the LG account, such as signing in, ThinQ and the LG Content Store, stops working. Signing in then shows the QR code and its code, and over them LG's error `L/AM.007/999/AM.007.-1`, "Please try again later", which reads like a fault at LG's end but means only that LG Account is off: switch it back on to sign in, then off again if you like. Opening Apps can also stop at a spinner on a black screen, LG's sign-in page waiting; it goes once LG Account is on and the page is closed. It is offered on webOS 10 and 11, where LG's own list of services not to start holds it down; webOS 9 has no such list, and held down any other way, Settings waited for it longer.

The TV looking up every address on the home network, which a network-wide ad blocker such as Pi-hole shows as hundreds of requests, is switched off in [Devices and connectivity](../../dashboard/advanced.md#devices-and-connectivity), as **Network device scans**.

## Network

### VPN for apps

`lib/appvpn.js` asks [GlassTunnel VPN](https://github.com/Nougat00/GlassTunnel-VPN), a separate app, over its Luna service: `status` for its profiles and which app uses which, `assign` to change that, `prepare` before Glasshouse Home opens an app that has a VPN, and `upload` for the address of its page that takes `.conf` files. That address must be `http://` or `https://`, with no spaces or control characters: `lib/appvpn.js` checks it, and the dashboard again before it opens it. GlassTunnel holds the profiles, their keys, the choices and the tunnels, and follows the app on screen itself. Glasshouse stores nothing and runs none of its programs. Errors come from GlassTunnel in the dashboard's language.

The TV app has its own lists for it (`vpnRows` in `dashboard.html`), read again every three seconds while one is open. It shows the address for adding files as a code to scan, without Glasshouse's token.

An app opened from Glasshouse Home waits up to 1.5 seconds for its VPN's server to answer. Which apps have one is remembered from GlassTunnel's last answer, so opening any other app asks nothing.

### DNS app configuration

An app LG runs in a sandbox of its own, such as YouTube, can look names up with DNS servers of its own: 1.1.1.1, say, or a Pi-hole on the home network, while everything else on the TV keeps using the TV's. **Change** takes up to three IPv4 or IPv6 addresses, separated by commas or spaces, and **Use the TV's DNS** puts the app back; an app without its own shows **Using TV's DNS**.

**Change** also takes a single `https://` address for DNS over HTTPS, such as `https://dns.nextdns.io/` followed by a NextDNS profile ID, which also tells NextDNS which profile to use without linking the TV's IP address. Glasshouse then answers the app's lookups on the TV itself and sends each on over HTTPS. The app finds nothing while Glasshouse isn't running, as in the first minute after the TV starts, and when the address doesn't answer, its row says why. TVs on webOS 4 may not manage the HTTPS that most of these servers require.

A change takes effect the next time the app starts, including when LG starts it again in the background. An app is listed once it has been opened, since that is when its sandbox is made. Web apps all run in one shared process, so they can't have servers of their own, and the section only appears on TVs with app sandboxes. An app that picks its own DNS server, or uses DNS over HTTPS by itself, is not affected; YouTube uses the servers set here. DNS can't block YouTube's video ads, which come from the same servers as the videos.

## Notes

* Live TV, Settings, Home, the HDMI inputs, the Homebrew Channel and Glasshouse itself are protected: they can't be hidden or uninstalled. The two Glasshouse screen saver preview helpers stay out of the installed apps list.
* Everything on this tab also works from the TV app, except saved web pages, closing apps in memory and installing from a URL or a file, which are in the browser dashboard only.
* Apps that check they were installed from the LG store may refuse to run when installed another way, and apps built for a newer webOS than the TV runs may not launch.
