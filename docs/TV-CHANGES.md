# What it changes on the TV

Glasshouse leaves LG's own files alone. It keeps its files in a folder of its own, and lays its changes over LG's, so most of them end when the TV restarts without it.

On webOS 11, LG keeps the hidden state of system tiles across restarts. Glasshouse restores the tiles it hid before uninstalling, rather than leaving them hidden after its files are removed.

| | What happens when you uninstall |
| :-- | :-- |
| **[Its own files](#its-own-files)** | Removed |
| **[Changes to how the TV runs](#changes-to-how-the-tv-runs)** | Gone once the TV restarts |
| **[Settings you change](#settings-you-change)** | Stay as you left them |

[Uninstalling](managing.md#uninstalling) has the steps.

## Its own files

| What | Where |
| :-- | :-- |
| **Glasshouse, its settings, screenshot approvals and other data** | `/var/lib/tvweb` |
| **What starts it with the TV** | `/var/lib/webosbrew/init.d/50-tvweb` |
| **A log of the last start** | `/var/lib/webosbrew/tvweb-boot.log` |
| **Apps** | The Glasshouse app, and one each for the bars, IPTV and add-ons you use |

These are kept in Glasshouse's folder only while you use the feature:

* **IPTV playlists and logins**, readable only by the TV's administrator.
* **Watch time**, for 13 months. **Clear history** on the Server tab deletes it.
* **Daily backups**, for the last seven days.

The Radio dashboard reads the current song from the TV’s memory. Opening the dashboard makes no extra connection to the station.

[Temporary IPTV pause recordings](dashboard/iptv/watching.md#pause-live-tv)
go on the USB stick and are cleared when the recording ends.

## Changes to how the TV runs

Glasshouse makes these again each time the TV starts, and only for the features you switch on.

| Feature | What it does |
| :-- | :-- |
| **Ad blocker** | Uses its own list of blocked addresses in place of the TV's `/etc/hosts` |
| **Glasshouse Home and launchers** | Open in place of LG's Home |
| **Screen savers and No Signal screens** | Show in place of LG's |
| **Hidden apps** | Are left out of the TV's list of apps |
| **Remote buttons** | Are read by Glasshouse before LG. A Home Assistant mapping consumes the button and sends press or hold start/stop events over MQTT |
| **Remote layout** | Saves local diagram edits and learned radio codes, including extra buttons, in `remote-layout.json` |
| **MR24 buttons dropped by firmware** | Glasshouse reads the remote's HID device while a shortcut is assigned |
| **Background services you switch off** | Are stopped, and stopped again if they come back |
| **LG's updates, when blocked** | Can't reach LG, or start |
| **Port 9998** | Glasshouse tries to block network access to the web app debugger over IPv4 and IPv6. The Server tab shows which rules it confirmed. |

??? note "Smaller ones"

    | Feature | What it does |
    | :-- | :-- |
    | **DNS for one app** | Changes the DNS servers that app sees |
    | **VPN for apps** | With the separate GlassTunnel VPN app installed, tells it which app uses which of its VPNs. GlassTunnel VPN changes the TV's routes and DNS |
    | **Sound system volume** | Asks the sound system for its volume over HDMI-CEC on supported TVs |
    | **Volume buttons for a Sonos or Bose** | On webOS 5 and later, takes the remote's volume buttons before the TV does and changes the soundbar's volume over your network. Every other button still goes to the TV |
    | **[Faster fullscreen switching](experimental.md#faster-fullscreen-switching)** | Shortens the transition for all fullscreen apps until switched off or Glasshouse stops |
    | **USB power** | Switches the sockets you chose off and on |
    | **Bluetooth off in standby** | Stops LG's Bluetooth service while the TV is off |
    | **Network time** | Sets the clock through the TV's own time service |
    | **Switch-off picture** | Shows Glasshouse's picture in place of LG's logo |
    | **Hidden input banner** | Stops LG's banner showing when you change input |
    | **120 frames a second** | [Experimental](120hz.md). Changes the running system's memory. |
    | **Remote buttons on webOS 11** | When **Full remote keys (webOS 11)** is switched on, uses Glasshouse's native key filter plugin with its config and socket in `/run/tvweb/keyfilter` (otherwise, a changed copy of an LG library on a few TVs) |

## Settings you change

These are the TV's own settings, as if you had changed them in LG's menus. Uninstalling doesn't put them back.

* Picture, sound, power, timers, pointer and OLED Care settings.
* Whole-TV DNS servers set under **Server → Advanced → Network → DNS servers**.
* Privacy agreements and log uploads you switched off. Glasshouse switches them off again if LG turns them back on, for as long as it is installed.
* Apps you installed or removed.
* SSH keys you added.

Three more stay after uninstalling, so put them back first:

| If you changed | Do this |
| :-- | :-- |
| **LG's Home layout** | **Put back LG's Home screen**, on the Home tab |
| **An input's device type** | **Set by the TV**, on the System tab |
| **Which apps LG keeps ready** | Switch each back on, on the Apps tab |

## What it connects to {#network}

Glasshouse answers on your own network, on port 8080. It connects out only for the things you use:

| Feature | Connects to | How often |
| :-- | :-- | :-- |
| **Updates** | GitHub | When you look, or daily if you switch that on |
| **Apps, add-ons and launchers** | The Homebrew Channel, GitHub and any catalogues you add | When you open or use them |
| **Home Assistant** | Your broker and your Home Assistant | All the time |
| **IPTV** | Your provider | Every night, and every six hours for the guide |
| **Missing logos for the TV's own channels** | GitHub | When you switch it on, and for new channels |
| **Bose soundbar** | Bose, for the sign-in | Only while Bose is selected, at startup, on wake and every few hours |
| **Weather from the internet** | Open-Meteo, with your place's coordinates | Every 30 minutes, while the screen is on |
| **News** | The feeds you add | Every 10 minutes, while they show |
| **Picture frame** | The museum or archive you pick, or your Immich server | While it shows |
| **Recommended on Glasshouse Home** | The streaming apps' own servers, for pictures | While it shows |
| **Wallpapers** | GitHub, or the video addresses you add | When you download a set, or while a video shows |
| **Search on Glasshouse Home** | LG, and your Jellyfin servers | When you search |
| **DNS for one app** | The DNS service you choose | When that app looks something up |
| **Network time** | Your time server | Every hour |

??? note "The addresses"

    | Feature | Addresses |
    | :-- | :-- |
    | **Weather** | `api.open-meteo.com`, `geocoding-api.open-meteo.com` |
    | **Bose soundbar** | `myboseid.bose.com`, `id.api.bose.io` |
    | **Cleveland Museum of Art** | `openaccess-api.clevelandart.org`, `openaccess-cdn.clevelandart.org` |
    | **Rijksmuseum** | `data.rijksmuseum.nl`, `id.rijksmuseum.nl`, `iiif.micr.io` |
    | **ESA** | `esawebb.org`, `esahubble.org`, `cdn.esawebb.org`, `cdn.esahubble.org` |
    | **Wikimedia Commons** | `commons.wikimedia.org`, `upload.wikimedia.org`, `thumb.wikimedia.org` |

??? note "Other ports"

    | Port | When it is open |
    | :-- | :-- |
    | **8081** | For up to ten minutes, while you type Home Assistant details on a phone |
    | **8082** | While **Share app icons** is on |
    | **8083** | While **Show the sound system's volume** is on with a Sonos connected, for the soundbar only |

[The full record](development/details/tv-changes.md) has every file, setting and service, and how each is undone.
