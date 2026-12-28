# Installing

You need a **rooted** LG TV, and a computer on the same network: a Mac, a Linux machine or a Windows PC.

[Tested TVs](tested-tvs.md) lists the models people have confirmed. Features differ between LG's software versions: see [Features by webOS version](features-by-version.md).

## 1. Root the TV

Root it with [this tool](https://github.com/throwaway96/dejavuln-autoroot/), and install the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel).

> [!CAUTION]
> Rooting often leaves telnet open, which lets anyone on your network control the TV without a password. [Switch to SSH](SECURITY.md#moving-from-telnet-to-ssh) when you can. It takes about five minutes.

## 2. Get the files {#1-get-the-files}

On the computer, open a terminal and run:

```bash
git clone https://github.com/rorygallagher2024/glasshouse.git
cd glasshouse/server
```

On Windows, install [Git for Windows](https://git-scm.com/download/win) first, and use its **Git Bash** window.

## 3. Install it

Find the TV's address in its network settings.

> [!IMPORTANT]
> Reserve that address for the TV in your router's settings. Otherwise the TV can get a new one after it has been off, and the dashboard stops opening at the old address.

??? note "How to reserve the address"

    1. Open your router's app or settings page, and find the TV in its list of devices.
    2. Look for **DHCP reservation**, **address reservation** or **static IP**.
    3. Reserve the address the TV has now. Nothing needs restarting.

    If your router can't do this, you can set the address in the TV's network settings instead. Choose one the router doesn't hand out to other devices, or two of them can end up with the same address.

Then run this with your TV's address:

```bash
./deploy.sh 192.168.1.50
```

It takes about ten seconds. Then:

* **On a phone or computer**, open `http://<tv-ip>:8080/`.
* **On the TV**, open **Glasshouse** from the home screen.

## 4. Set it up

The first time you open Glasshouse on the TV, it shows a code to scan with your phone and offers its recommended settings. You can change everything later. [The TV app](apps/tv-app.md#first-run-setup-wizard) shows each step.

![Welcome screen of the Glasshouse TV app setup wizard with web dashboard QR code](screenshots/tv-app-setup-welcome.png)

Glasshouse runs on the TV itself and sends no usage data anywhere.

[Getting the most out of Glasshouse](getting-started.md) suggests what to try first, from quicker menus to a single guide for live TV.

## If something goes wrong

??? failure "The connection is refused, or it asks for a password"

    Switch telnet on in the Homebrew Channel's settings, or run `./deploy.sh <tv-ip> --telnet`. To use SSH, [add your computer's key](SECURITY.md#moving-from-telnet-to-ssh) first.

??? failure "A Mac says it couldn't reach the TV"

    In **System Settings → Privacy & Security → Local Network**, switch on your terminal app. Then try again.

??? failure "The dashboard doesn't open, or has stopped opening"

    The TV's address may have changed. In the Glasshouse app on the TV, **System → Settings** shows the current one. [Reserve it](#3-install-it) so it doesn't change again.

    If the address is right, check whether Glasshouse is running:

    ```bash
    ssh root@<tv-ip> /var/lib/tvweb/tvwebctl status
    ```

    If it isn't, `/var/lib/tvweb/tvweb.log` on the TV says why.

??? failure "It says the dashboard is restricted to this TV"

    There is a mistake in the settings file. The TV app and `tvweb.log` name the file. Correct it and restart Glasshouse.

??? failure "OLED Care is missing on an OLED, or showing on an LCD"

    Set `"panel": "oled"` or `"panel": "lcd"` in `/var/lib/tvweb/config.json` on the TV, and restart Glasshouse.

??? failure "On webOS 2 or 3, Home shows LG's screen before Glasshouse's"

    A small program that takes the Home button is missing. [Build it](https://github.com/rorygallagher2024/glasshouse/tree/main/native/homerelay#building) on the computer, then install again.

??? failure "The Apps tab has no VPN for apps"

    Its program is missing. [Build it](https://github.com/rorygallagher2024/glasshouse/tree/main/native/vpn#building) on the computer, then install again.

## Settings file and options

For setting up several TVs, or without using the TV's screen.

Create `server/config.json` before you install, or `server/config.<tv-ip>.json` for one TV. The installer puts it on the TV the first time only. After that, change `/var/lib/tvweb/config.json` on the TV and restart Glasshouse.

```json
{
  "port": 8080,
  "token": "my-secret-token",
  "mqtt": {
    "enabled": true,
    "host": "192.168.1.50",
    "username": "lgtv",
    "password": "broker-password"
  }
}
```

??? note "Main settings"

    | Setting | Starts as | What it does |
    | :-- | :-- | :-- |
    | `port` | `8080` | The dashboard's port. The next three are used as well. |
    | `host` | `"::"` | Where it answers. `"127.0.0.1"` is the TV only. |
    | `token` | None | A [secret](SECURITY.md#a-token) needed to use the dashboard |
    | `readToken` | None | A second one that can read but not change anything |
    | `allowControl` | `true` | `false` makes Glasshouse read only |
    | `allowPower` | `true` | `false` removes power off, power on and restart |

??? note "Home Assistant (MQTT)"

    | Setting | Starts as | What it does |
    | :-- | :-- | :-- |
    | `mqtt.enabled` | `false` | Connects to the broker |
    | `mqtt.host` | None | The broker's address |
    | `mqtt.port` | `1883` | `8883` with TLS |
    | `mqtt.tls` | `false` | Encrypts the connection |
    | `mqtt.username`, `mqtt.password` | None | The broker login |
    | `mqtt.topicPrefix` | `"lgtv"` | The start of the TV's topics. Give each TV its own. |
    | `mqtt.discoveryPrefix` | `"homeassistant"` | Where Home Assistant looks for devices |

??? note "Everything else"

    Most of these are also switches in the dashboard.

    | Setting | Starts as | What it does |
    | :-- | :-- | :-- |
    | `panel` | Detected | `"oled"` or `"lcd"` |
    | `logging.level` | `"info"` | `"quiet"`, `"info"` or `"debug"` |
    | `ntp.server` | None | A [time server](ntp.md) for the TV's clock |
    | `syslog.server` | None | A [log server](syslog.md) |
    | `update.check` | `false` | Looks for a new release once a day |
    | `iconServer` | `false` | Shares app icons with other devices |
    | `muteDim` | `false` | Dims the picture while muted |
    | `screensaverPowerOffMinutes` | Off | Switches the TV off after a screen saver has been on this long, 1 to 1440 |
    | `idlePowerOff.minutes` | Off | Switches the TV off when the remote hasn't been used for this long, 1 to 1440 |
    | `idlePowerOff.volumeCounts` | `true` | Counts the volume buttons as use |
    | `idlePowerOff.skipGame` | `true` | Keeps the TV on in Game mode |
    | `allowNetworkDebugger` | `false` | Opens the web app inspector to the network |
    | `allowTileHiding` | `false` | [Experimental](experimental.md#hiding-home-screen-system-apps): hides LG's apps from Home |
    | `allowExperimentalScreensavers` | `false` | [Experimental](experimental.md#custom-screen-savers-on-webos-12-and-later): screen savers on webOS 12 |
    | `screen120Hz` | `false` | Experimental: [120 frames a second](120hz.md) |
    | `radio60Hz` | `false` | Experimental: [60 frames a second behind the radio](experimental.md#60-frames-a-second-behind-the-radio) |

??? note "Installer options"

    Add these after `./deploy.sh <tv-ip>`:

    | Option | What it does |
    | :-- | :-- |
    | `--app` | Adds the Glasshouse app to the TV's home screen |
    | `--no-app` | Leaves the app out |
    | `--telnet` | Uses telnet even where SSH works |
    | `--no-persist` | Runs only until the TV next restarts |

    For running the server by hand, see [Installing in detail](development/details/install.md).
