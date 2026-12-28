---
search:
  exclude: true
---

# Installing in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Installing](../../install.md).

## Overview

## Quick start

1. Root the TV and install the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel).
2. Clone this repository on a computer on the same network as the TV.
3. Run `./deploy.sh <tv-ip>` from the `server/` directory.
4. Open `http://<tv-ip>:8080/` in a browser.

That's it. The dashboard is ready to use.

## Requirements

* A rooted LG webOS TV ([Root tool here](https://github.com/throwaway96/dejavuln-autoroot/)) with the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel).
* A computer on the same network to install from: a Mac, a Linux machine, or a Windows PC. The installation uses Git and requires no other software on the computer. The TV does not need internet access.

The MQTT bridge also needs an MQTT broker on the network. Home Assistant's Mosquitto add-on is one option, but any compatible MQTT broker works.

The models confirmed so far are listed under [Tested TVs](../../tested-tvs.md). LG names its webOS versions two ways; [webOS version numbers](../../tested-tvs.md#webos-version-numbers) gives both.

## Install steps

### 1. Get the files

> [!TIP]
> **Git is required.** On Windows, install [Git for Windows](https://git-scm.com/download/win), which also provides the Git Bash window used by the commands below. macOS and most Linux distributions already include Git or make it available through their standard package manager.

Download the project onto a computer on the same network as the TV.

```bash
git clone https://github.com/rorygallagher2024/glasshouse.git
cd glasshouse/server
```

### 2. Install the dashboard

Find the TV's address under Settings → Network on the TV, or in the router's list of devices. The installer automatically uses SSH if the TV has it, and falls back to the Homebrew Channel's telnet if not.

> [!CAUTION]
> Rooting an LG TV will often open an unauthenticated telnet server by default, leaving a root shell open on the local network. It is good practice to turn telnet off and turn SSH on, for more secure access, [moving from telnet to SSH](../../SECURITY.md#moving-from-telnet-to-ssh) takes about five minutes and is strongly recommended.

Then, from the `server/` directory in a terminal:

```bash
./deploy.sh <tv-ip>
```

For example:

```bash
./deploy.sh 192.168.1.50
```

The script takes about ten seconds to copy the server files and verify that the service is running. Once complete:

* **In your browser:** Open **`http://<tv-ip>:8080/`** on any phone, tablet, or computer on your home network.
* **On the TV:** Open the new **Glasshouse** tile on your TV's home screen using your remote (see [The TV app](../../apps/tv-app.md)).

> [!TIP]
> **Static IP recommendation:** Reserving a fixed DHCP IP address for the TV in your home router settings ensures the dashboard address never changes.

> [!NOTE]
> **Private & local by default:** The server runs directly on the TV and talks only to your local network. No analytics or telemetry leave your home. The TV reaches the internet only when checking for new Glasshouse releases.

## Configuration options

Glasshouse can be configured either directly on the TV screen with the remote or headlessly via `config.json` and command-line flags:

    When Glasshouse is installed, opening the app on the TV for the first time starts an interactive setup wizard designed for the remote and immediately shows a QR code for the web dashboard on your home network.

    *The setup wizard welcome screen with an immediate QR code for the web dashboard.*

    The wizard guides you through three key choices:

    * **Recommended setup**: Choose between Glasshouse's recommended settings for your TV's webOS version (on webOS 4 to 10: Glasshouse Bar, Glasshouse Input bar, Glasshouse Settings, Tracking & ads off, the Clock screen saver, and Stay connected when off where Always-on is supported; on webOS 11 and older webOS: Tracking & ads off, Clock screen saver, and Stay connected when off where supported) or keeping LG's defaults to decide later. Skipped automatically if you have already customised Glasshouse via the web dashboard, and also shown as a dismissible checklist card on the web dashboard for fresh installs.
    * **Active Standby (Always-on)**: On TVs that support Always Ready / Active Standby (such as the LG C2 or G2), defaults to on so Glasshouse and Home Assistant remain connected with the screen off and can switch the TV back on over the network.
    * **Home Assistant integration**: Connect your TV to Home Assistant via MQTT. The TV displays a QR code to scan with your phone, allowing you to enter your MQTT broker credentials easily from your mobile browser without typing on the TV remote.

    To keep the web dashboard private to the TV only, set `"host": "127.0.0.1"` in `/var/lib/tvweb/config.json`. Any choice made during setup can be changed at any time from the TV app's **System → Settings** or the web dashboard. For a full walkthrough with screenshots, see [The TV app setup wizard](../../apps/tv-app.md#first-run-setup-wizard).

    For headless installs, multi-TV households, or users who prefer configuring files directly, Glasshouse reads its settings from `/var/lib/tvweb/config.json` on the TV.

    To pre-configure a TV before installation, create a `server/config.json` file (or `server/config.<tv-ip>.json` if deploying to multiple TVs) in your cloned repository before running `./deploy.sh`. The installer automatically seeds the TV with that configuration on first deploy.

    #### Core settings

    These are the most common properties you can set in `config.json`:

    | Property | Default | Description |
    | :--- | :--- | :--- |
    | `port` | `8080` | Port for the web dashboard and REST API. Also set under Server → Advanced → Dashboard port; the three after it serve the phone handoff (`port + 1`), the icons (`port + 2`) and a Sonos soundbar's events (`port + 3`). |
    | `host` | `"::"` | Bind address. `"::"` listens dual-stack (IPv4 and IPv6), `"0.0.0.0"` listens on all IPv4 interfaces, and `"127.0.0.1"` keeps the dashboard private to the TV only. |
    | `token` | `""` | Optional access token. When set, every web dashboard visit and API request requires `?k=<token>`. The TV app automatically embeds this token into its phone pairing QR code. |
    | `readToken` | `""` | Optional read-only token for monitoring. The Server tab can generate it once `token` is set. See [Security](../../SECURITY.md#the-basics). |
    | `allowControl` | `true` | When `false`, disables remote TV controls (volume, inputs, screen on/off, app launch, toast). |
    | `allowPower` | `true` | When `false`, hides and refuses power off, power on, and reboot actions. |
    | `mqtt.enabled` | `false` | Enables the Home Assistant MQTT bridge. |
    | `mqtt.host` | `""` | IP address or hostname of your MQTT broker (e.g., `"192.168.1.5"`). |
    | `mqtt.port` | `1883` / `8883` | Broker port. Defaults to `1883` (plain) or `8883` when `mqtt.tls` is `true`. |
    | `mqtt.tls` | `false` | Encrypts the broker connection with TLS. |
    | `mqtt.username` | `""` | MQTT username (use a dedicated user restricted to the TV's topics). |
    | `mqtt.password` | `""` | MQTT password. |
    | `mqtt.topicPrefix` | `"lgtv"` | Root segment for published state topics and commands. |
    | `mqtt.discoveryPrefix` | `"homeassistant"` | Home Assistant MQTT discovery prefix. |

    An example `config.json` with Home Assistant enabled:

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

    #### Advanced and hardware settings

    Advanced settings can be adjusted in `config.json` or through the dashboard's Server and Tools tabs:

    | Property | Default | Description |
    | :--- | :--- | :--- |
    | `panel` | Auto | Overrides panel detection with `"oled"` or `"lcd"` if automatic detection does not detect your panel correctly. |
    | `logging.level` | `"info"` | Server logging verbosity: `"quiet"` (warnings/errors only), `"info"` (standard), or `"debug"` (verbose diagnostics). |
    | `ntp.server` | `""` | Hostname of an NTP server (e.g., `"pool.ntp.org"`) to synchronize the TV's clock on boot and hourly. |
    | `syslog.server` | `""` | Remote syslog server address to forward TV and Glasshouse logs over RFC 5424 UDP (port `514`). |
    | `allowTileHiding` | `false` | Experimental: allows hiding built-in LG system tiles and apps on the home screen. |
    | `allowExperimentalScreensavers` | `false` | Experimental: allows custom QML screensavers on webOS 12 and newer, which are untried there. Named `allowOnWebos10` before 0.105; that name is still read, and renamed when the server starts. |
    | `screen120Hz` | `false` | Experimental. `"all"` draws pages, menus and screen savers at up to 120 frames a second instead of 60, `true` leaves pages out. `"all"` is also a switch on the Server tab where the TV allows it. See [120 frames a second](../../120hz.md). |
    | `radio60Hz` | `false` | Experimental. Moves a TV that is at 50 frames a second to 60 before a radio station's wireframe picture. See [60 frames a second behind the radio](../../experimental.md#60-frames-a-second-behind-the-radio). |
    | `screensaverPowerOffMinutes` | unset (off) | Puts the TV in standby once a screen saver has been on this many minutes (1 to 1440). Also set from the Screensaver tab as **Power off after**, which offers 15 minutes to 4 hours and keeps any other number set here. |
    | `muteDim` | `false` | Lowers the panel brightness while the sound is muted. Also set from the Audio tab as **Dim the picture while muted**. |
    | `idlePowerOff` | unset (off) | Puts the TV in standby once its remote has not been used for `minutes` (1 to 1440), with a warning a minute before. `volumeCounts` (default `true`) counts the volume and mute buttons as use; `skipGame` (default `true`) keeps the TV on while the picture is in Game mode. Also set from the System tab as **Power off when the remote isn't used**. |
    | `allowNetworkDebugger` | `false` | Exposes the webOS app inspector on port `9998` over the local network for developers using `ares-inspect`. |
    | `iconServer` | `false` | Serves installed apps' icons, read-only and without a token, at `http://<tv-ip>:8082/icons/<appId>.png` (the dashboard's port plus two), for launchers on other devices. Home Assistant's Launch App select then lists each icon's address in `app_icons`. Also switched under **Advanced** on the Home Assistant tab. |
    | `update.check` | `false` | When `true`, automatically queries GitHub once daily for new Glasshouse releases. |

    #### Command-line flags

    **Installer flags (`./deploy.sh <tv-ip> [flags]`)**:

    * `--app`: Ensure the Glasshouse app tile is installed on the TV home screen.
    * `--no-app`: Omit installing the TV app tile (runs the background server only).
    * `--telnet`: Force connection over telnet even if SSH is available.
    * `--no-persist`: Run the server only until the next TV reboot (skips the boot persistence hook).

    **Server flags (`node tvweb.js [flags]`)**:

    Used when running the server directly in testing or custom scripts:

    * `--port <port>`: Overrides the configured listening port.
    * `--host <host>`: Overrides the configured bind address.
    * `--config <path>`: Loads a specific configuration file instead of `/var/lib/tvweb/config.json`.
    * `--no-mqtt`: Disables the MQTT bridge regardless of the configuration file.
    * `--no-control`: Disables remote control actions.
    * `--log-level <quiet|info|debug>` (or `-q` / `-d`): Sets logging verbosity.
    * `--emulate-setup`: Simulates the first-run setup wizard in non-destructive test mode without altering TV settings or restarting.

## Troubleshooting

* **After installing with `deploy.sh` on webOS 2 or 3, every press of Home shows LG's Home before Glasshouse's.** The small program that takes the Home button is missing. It is included when Glasshouse is installed from the [Homebrew Channel](../../install-homebrew-channel.md). To include it with `deploy.sh`, run `native/homerelay/build.py` first ([how](https://github.com/rorygallagher2024/glasshouse/tree/main/native/homerelay#building)).
* **After installing with `deploy.sh`, the Apps tab has no VPN for apps.** Its program has to be built first: run `native/vpn/build.py` ([how](https://github.com/rorygallagher2024/glasshouse/tree/main/native/vpn#building)), then install again. The Homebrew Channel version includes it.
* **Connection refused or password prompt during install.** The installer tries passwordless SSH first, then telnet. If SSH prompts for a password, make sure telnet is toggled **ON** in the TV's Homebrew Channel app settings, or run `./deploy.sh <tv-ip> --telnet` to connect directly over telnet. The installer can't type a password, so to use SSH, add your computer's key first: see [moving from telnet to SSH](../../SECURITY.md#moving-from-telnet-to-ssh).
* **"Couldn't reach the TV" on a Mac, though the TV is on.** macOS lets an app reach devices on your home network only once you have allowed it. Switch on your terminal app under System Settings → Privacy & Security → Local Network, then run the installer again.
* **Dashboard restricted to this TV.** The TV app names the configuration file that could not be loaded, and so does `tvweb.log`. Correct it and restart Glasshouse to restore the saved access settings.
* **Nothing on port 8080.** On the TV, `/var/lib/tvweb/tvwebctl status` says whether the server is running and `/var/lib/tvweb/tvweb.log` says why it is not.
* **Panel hours and OLED Care missing on an OLED TV**, or showing on an LCD one. Panel detection went the wrong way: set `"panel": "oled"` or `"panel": "lcd"` in `server/config.json` before a first deploy, or in `/var/lib/tvweb/config.json` on a TV that already has one.
