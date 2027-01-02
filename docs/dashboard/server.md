# Server

Glasshouse's own settings: updates, a password, backups, and options for developers.

## General

![Server overview with the installed version, memory use and uptime above update settings and release notes](../screenshots/server.png)

### Glasshouse

The overview shows the installed version, how much memory the Glasshouse server uses and how long it has been running. Uptime starts over when the server restarts, even if the TV stays on.

**Check now** looks for an update. **Install** appears when one is available. The newest release summary opens first. Select another version to read its notes.

| Setting | What it does |
| :-- | :-- |
| **Check for updates daily** | Looks once a day |
| **Ask on the TV** | Offers a new version on the TV shortly after you switch it on. It doesn't interrupt what you are watching. |
| **Install updates automatically** | Installs a new version by itself, three days after it comes out. Useful for a TV nobody looks after. |
| **Update pop-up** | Offers it in this browser |

Automatic updates are installed while the TV is off. Many TVs stop completely when switched off, so those update about a minute after you next switch them on. Glasshouse restarts to finish, which takes a few seconds. An update waits while a channel is playing or a recording is running or about to start.

If you installed with `deploy.sh`, **Roll back** returns to the version before. [Updating](../managing.md#updating) has other ways.

### This TV

* **TV name** is what the dashboard and Home Assistant call the TV.
* **App on the TV's home screen** adds or removes the [TV app](../apps/tv-app.md).

### Viewing and privacy

| Setting | What it does |
| :-- | :-- |
| **Password** | Asks for a password on other devices. Each stays signed in for 90 days. |
| **Watch time** | Counts how long each app and input is used, for the [Metrics tab](metrics.md#watch-time) |

Forgotten the password? Switch it off on the TV, in the Glasshouse app under **System → Settings**.

> [!NOTE]
> A password doesn't protect the TV while telnet is open. [Security](../SECURITY.md#a-password) explains.

### Backup

**Settings backup** saves your settings to a file, to restore on this TV or another. It lists your apps too, so you can install them again from the [Apps tab](apps.md).

**Daily backup** keeps the last seven on the TV.

??? note "What is and isn't in a backup"

    | Saved | Not saved |
    | :--- | :--- |
    | Sound, device and HDMI settings | Picture and game settings, which suit one panel |
    | Power settings and the 12-hour clock | On and Off Timers, OLED care |
    | Ad blocking, your hosts list and privacy choices that are off | Privacy choices that are on. Agree to those on the TV. |
    | Remote keys and Quick Access | Hidden system apps, and blocking TV updates |
    | Screen saver and its power off time, and Notification sound | Hue Sync's settings |
    | Glasshouse Home's layout and the [Timeshift](iptv/watching.md#pause-live-tv) setting | The selected launcher, wallpapers, and IPTV playlists |
    | Saved web pages and add-on settings | The add-ons themselves |
    | | Faster fullscreen switching, which depends on the exact TV software |
    | Logging, time server and daily update check | Password, port, tokens, MQTT and Home Assistant |
    | | A new address to send logs to |

    Settings the other TV doesn't have are skipped, and the dashboard says how many.

### About Glasshouse {#about}

**[Share compatibility report](metrics.md#system-info)** opens the same preview as Metrics → System info. It’s also available from **About** at the bottom of the dashboard.

What Glasshouse stands for, with links to report a problem, the source code, the [privacy policy](../privacy-policy.md), the [licences](../licences.md) and [Buy me a coffee](https://buymeacoffee.com/rorygallagher2024).

## Advanced

You don't need to change anything here for everyday use.

![Advanced: the dashboard port and time server under Network, Pointer input under Touchpad, Prometheus metrics, the web app debugger and SSH keys under Developer, then the experimental features](../screenshots/server-advanced.png)

### Automatic updates

Shown only while **Install updates automatically** is on.

* **Wait before installing:** how long a version must be out before it is installed: **Straight away**, 1, 2, 3, 5 or 7 days. Three days is recommended, so that a version withdrawn in that time never reaches the TV.

### Network

* **Dashboard port:** change it from 8080 if another app needs that port, as Stremio does.
* **Set the clock from a time server:** use [a time server](../ntp.md) on your own network.
* **Internet connection:** choose how webOS checks whether the TV is online when your router blocks internet access or LG's servers.

| Choice | What it does |
| :-- | :-- |
| **LG check** | Leaves it to LG |
| **Custom check** | Checks a website you choose. That site sees your public IP address. |
| **Simulate internet access** | Tells apps the TV is online. It doesn't give them internet access. |

The last two still need your router to answer DNS for `lgtvonline.lge.com`. Some TVs, such as a C2 on webOS 9.2.2, normally only check DNS without sending a web request, so the dashboard notes this and keeps simulation standing by.

* **DNS servers:** choose **Automatic** (your router's DNS servers) or **Custom** (up to three IPv4 or IPv6 addresses, with quick-fill buttons for Cloudflare, Quad9 and Google) for the whole TV. Per-app DNS on the [Apps tab](apps.md) still overrides this for individual apps.

### Touchpad

**Pointer input** sets how the [Control tab](control.md)'s touchpad talks to the TV. Leave it at 120 updates a second unless the pointer isn't smooth.

### Developer

| Setting | What it does |
| :-- | :-- |
| **Prometheus metrics** | Turns on the [Prometheus endpoint](../PROMETHEUS.md) |
| **Read-only token** | Lets a monitoring tool read the TV's state but change nothing |
| **Web app debugger** | Allows passwordless network access to the TV’s web apps. Leave it off. Expand the status to see whether IPv4 and IPv6 are blocked or the debugger is listening for connections. |
| **SSH keys** | Adds and removes the keys that can log in to the TV |

The read-only token and SSH keys need a [token](../SECURITY.md#the-basics) set in `config.json`.

> [!CAUTION]
> **Delete the key file** stops every SSH key at once. From the next restart, SSH then uses the password `alpine`, which everyone knows.

**No network exposure detected** describes the last check. On this TV, the firewall blocks IPv4 and the debugger isn’t listening on IPv6. Reopen the details to check again.

![Web app debugger with network access off, IPv4 blocked and IPv6 not listening](../screenshots/server-debugger.png){ width="350" }

### Experimental features

On TVs with verified software, **Faster fullscreen switching** lets the remote respond sooner when opening Home or changing apps.

See [Experimental features](../experimental.md) and [120 frames a second](../120hz.md).
