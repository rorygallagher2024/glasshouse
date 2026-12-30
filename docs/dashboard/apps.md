# Apps

Install, update and remove apps, and stop the ones you don't use from taking up memory.

## Installed

### Manage applications

See which apps are installed and which were running when the list loaded. Filter a long list by name, publisher or app ID. When the TV reports app sizes, choose **Largest first** to see what takes up the most space.

Choose **Launch** (the play button on phones) to open an app on the TV. The bin button asks for confirmation before removing the app and its data.

![Sample library with app sizes, running indicators and the Largest first option](../screenshots/apps-manage.png)

LG's built-in apps can't be uninstalled, but you can [hide them](home/lg-home.md#hide-home-screen-system-apps).

### Remove LG-pushed apps

LG sometimes adds promotional apps by itself. This removes new ones as they arrive. It is on to begin with, and leaves alone any that were there before Glasshouse.

### Saved web pages

Add web pages to the home screen, or rename and remove the ones saved from the TV's browser.

![Saved web pages, two pages with Edit and Remove buttons, and the fields for adding another](../screenshots/apps-saved-pages.png)

If you have the [Chromium browser](https://github.com/sarahahzub/WebOS-Chromium), **Open pages in** lets Glasshouse's launchers use it. LG's Home always uses LG's browser.

## Catalog

### Install homebrew apps

Browse and install apps from the Homebrew Channel. Each download is checked before it is installed, and **View source** opens the app's own page.

![Install homebrew apps, with category filters, a search box and the Homebrew Channel catalog](../screenshots/apps-install.png)

After you restore a [settings backup](server.md#glasshouse), the apps you had are offered here. **Install all** brings them back.

### Other app catalogs

Some developers keep a catalog of their own. Paste its address, or its GitHub page, and press **Add catalog**. Its apps are then listed and checked for updates too.

If an app replaces one from LG's store, such as YouTube AdFree, you are asked first. This needs **Install app from a URL or file** switched on.

### Install app from a URL or file

Install an `.ipk` file from a link or from your computer.

![Install app from a URL or file while it is off, with the button that turns it on](../screenshots/apps-sideload.png)

> [!WARNING]
> An app from outside the catalog can do anything on the TV, so this is off until you switch it on. The TV then asks, and you allow it there with the remote.

## Background

### Apps in memory

See which apps are loaded and how much memory each takes. **Close** frees it straight away.

### Apps kept ready in the background

LG keeps some apps loaded so they open faster, even ones you never use. Switch off those you don't need. They still work, but take a few seconds longer to open.

![Apps kept ready in the background, each as a tile with the memory it takes when loaded](../screenshots/apps-preload.png)

### Close LG's input apps when not in use

Live TV and each HDMI input stay in memory once opened. This closes each one after five minutes off screen, which freed about 275 MB on a B8. An input then opens about half a second slower.

It is off to begin with, and shown only on TVs where it helps.

### Turn off background services

Stop services most people don't need, such as LG's voice control, usage reports and sports alerts. A service you switch off stays off after a restart.

![Turn off background services, each with what it does, its memory or effect, and a Disabled button](../screenshots/apps-services.png)

??? note "Before you switch off LG Account"

    LG's Settings can open much faster without it, mostly when LG's servers are blocked. But signing in, ThinQ and the LG Content Store stop working. If you see error `L/AM.007/999/AM.007.-1`, switch **LG Account** back on.

??? note "Voice control on webOS 10"

    With **Voice Control & Microphone** off, holding the Settings button can pause before Settings opens. A short press still opens it at once.

## Network

### VPN for apps

Give an app a VPN that is on whenever the app is on screen. YouTube can use one VPN and Jellyfin another. This needs [GlassTunnel VPN](https://github.com/Nougat00/GlassTunnel-VPN), a separate app for WireGuard and AmneziaWG. The section appears once it is installed.

1. Press **Add .conf files**. A page of GlassTunnel VPN's opens, where you pick the files from your VPN provider or your own server. You can pick several at once.
2. Under the profiles, choose an app and its profile. **All other apps** sets one for everything else on the TV.
3. The TV app has the same under **Apps → VPN for apps**. **Add .conf files** shows a code there to scan with your phone.
4. For a server at home, open GlassTunnel VPN on the TV, choose the profile's **Only these addresses** and enter the server's address, such as `192.168.50.10`, or its network, `192.168.50.0/24`. That VPN is then on for every app, without choosing one here, and the rest of the TV's traffic stays outside it. Before GlassTunnel VPN 1.2.0 this was called **Networks**, and the profile still had to be chosen for an app.

??? note "Good to know about VPNs"

    - One VPN for all traffic is used at a time, that of the app on screen. Anything other apps load in the background goes through it too.
    - VPNs limited to some addresses work beside each other and beside one for all traffic, so one app can reach servers in several homes. The homes need different addresses. Each can be disconnected in GlassTunnel VPN.
    - A VPN for all traffic stays on for five minutes after you go back to the Home screen. It goes off at once when you open an app without one. In standby every VPN is off.
    - GlassTunnel VPN keeps the files and the keys in them. Glasshouse never sees them, and they aren't in its backup.

### DNS app configuration

Give an app its own DNS server, such as a Pi-hole. Press **Change** and enter up to three addresses, or one `https://` address for DNS over HTTPS. It takes effect the next time the app starts.

This works for apps LG runs separately, such as YouTube, once they have been opened. DNS can't block YouTube's video adverts.

??? note "Good to know about DNS over HTTPS"

    * A NextDNS address with your profile ID, such as `https://dns.nextdns.io/abc123`, uses that profile.
    * The app has no internet while Glasshouse isn't running, such as in the first minute after the TV starts.
    * TVs on webOS 4 may not manage the HTTPS most of these servers need.

## Good to know

* Live TV, Settings, Home, HDMI inputs, the Homebrew Channel and Glasshouse can't be hidden or uninstalled.
* The TV app has everything here except saved web pages, closing apps, and installing from a link or file.
* Some store apps refuse to run when installed another way, and some need a newer webOS.
* On webOS 2, icons for apps such as Netflix stay after you uninstall them. Hide them under **Rows and tiles** on the **Home** tab.
