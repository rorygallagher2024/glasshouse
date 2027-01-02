---
search:
  exclude: true
---

# Home Assistant in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Home Assistant](../../HOME-ASSISTANT.md).

## Overview

[Home Assistant](https://www.home-assistant.io/) is a popular, open-source home automation platform designed with a local-first philosophy, prioritizing privacy, reliability, and full control over your smart home ecosystem.

Glasshouse connects a rooted LG webOS TV to Home Assistant both ways:

* **The TV in Home Assistant:** readings (temperatures, processor and memory, HDMI signal, picture mode, OLED panel wear, what is playing) and controls (power, inputs, volume, playback, picture presets, screen off, apps), over MQTT. [Entities](../../HOME-ASSISTANT-ENTITIES.md) lists every one.
* **The remote in Home Assistant:** the colour keys, streaming buttons, channel keys and voice buttons arrive as [remote button events](../../HOME-ASSISTANT-REMOTE-BUTTONS.md) for automations, whatever they do on the TV.
* **Home Assistant on the TV:** a [control bar](#home-assistant-control-bar) of your lights, heating and blinds over whatever is playing, the same on [Glasshouse Home](../../dashboard/home/rows.md#home-assistant), [questions on screen](#8-ask-a-question-on-the-tv) answered with the remote, a [doorbell camera](#10-a-doorbell-camera-on-the-tv) with buttons such as Unlock, [notifications](#3-a-doorbell-notification-on-the-tv), and on Glasshouse Home the [weather](#6-the-weather-on-glasshouse-home), [values at a glance](../../dashboard/home/clock.md#values-from-home-assistant) and a [board](#9-a-board-on-glasshouse-home), plus [screen savers](../../dashboard/screen-savers.md#home-assistant-ambient) showing your readings.

Everything stays on your network. With [Home Assistant Cloud](https://www.nabucasa.com/) or your own remote access, the TV can be watched and controlled from anywhere without exposing the TV itself to the internet.

---

## Why MQTT?

Home Assistant connects to local devices and bridges using standard communication protocols. Glasshouse uses **MQTT** (Message Queuing Telemetry Transport), an industry-standard, lightweight, event-driven messaging protocol designed for IoT and home automation.

In this setup:

1. **The TV as Publisher & Subscriber**: The TV publishes state updates (such as power state, active input, or volume) whenever they change, and subscribes to command topics to receive actions from Home Assistant.
2. **The MQTT Broker**: Communication flows through an **MQTT broker**, a lightweight server on your local network that relays messages between devices. The standard choice for Home Assistant is the official [Mosquitto broker add-on](https://github.com/home-assistant/addons/tree/master/mosquitto), which can be installed with a single click.
3. **Automatic MQTT Discovery**: Glasshouse follows Home Assistant's **MQTT Discovery** standard. As soon as the TV connects to the broker, it publishes configuration payloads that automatically register the TV and all its sensors, switches, buttons, and select menus. No manual YAML configuration is required.

---

## Setup & Configuration

Connecting Glasshouse to Home Assistant takes only a few minutes.

### Prerequisites

1. An operational Home Assistant installation.
2. An MQTT broker running on your network. If you do not have one yet:
   - In Home Assistant, navigate to **Settings** → **Add-ons** → **Add-on Store**.
   - Search for **Mosquitto broker**, install it, and start the add-on.
   - Navigate to **Settings** → **Devices & Services** and ensure the **MQTT** integration is configured (Home Assistant prompts to set it up automatically once Mosquitto is running).
3. Dedicated MQTT credentials for the TV (recommended; see [Hardening the MQTT bridge](../../SECURITY.md#hardening-the-mqtt-bridge)).

### Setting it up from the dashboard

Open the dashboard in a browser, go to the **Home Assistant** tab (`/?tab=mqtt`) and press **Set up** under **Let Home Assistant see and control this TV**. Each connection's form stays folded until its **Set up** is pressed, a search result in it is opened, or something is saved for it, and **What Home Assistant gets** until a broker is saved. It takes three steps:

1. **A broker:** have one running, such as Home Assistant's Mosquitto add-on with the MQTT integration.
2. **Where it is, and a login for it:** the broker address and credentials. If Home Assistant's address is already set above, the broker address is filled in from it, which is right for Mosquitto; change it if your broker runs elsewhere. The port is under **Advanced**: left blank, it is `1883`, or `8883` with TLS.
3. **Connect:** switches **Connect to the broker** on and saves, as the switch and **Save & restart** would.

The server saves `config.json` on the TV and restarts itself; the dashboard reconnects automatically after a few seconds. Home Assistant discovers the TV within seconds of the bridge connecting under **Settings** → **Devices & Services** → **MQTT**.

A live strip from Glasshouse to the broker animates each update, shows the round-trip ping time and reports a refused login or an unreachable broker at once. Once the TV is connected, the settings fold away behind a line naming the broker and the TV's name in Home Assistant, and **Change connection** shows them again.

#### If the TV cannot reach the broker

Measured on an installation where Home Assistant sits behind a reverse proxy. Each of these looks the same from
the dashboard, a strip that never completes, and neither says what went wrong:

- **Use the broker's own address on the network, not Home Assistant's public name.** The broker address is prefilled
  from Home Assistant's address above, which is right when that address is the box itself. If it is a name that
  resolves to a router or a proxy (DDNS, Cloudflare, a tunnel), the TV dials a host where 1883 is not open at all and
  the attempt **hangs**; there is no refused login to see, because nothing answers. Put the broker's LAN address in
  **Change connection**.
- **Anonymous connections are refused.** The Mosquitto add-on answers `rc=5 NOT AUTHORIZED` to a connection with no
  credentials, which the dashboard reports as a refused login. With no `logins` configured there is no user to
  authenticate as, so add one for the TV, see [Hardening the MQTT bridge](../../SECURITY.md#hardening-the-mqtt-bridge) —
  rather than trying to connect without credentials.
- **A TV on its own VLAN needs a rule.** If the set is on an IoT segment and the broker elsewhere, permit
  TV → broker on TCP 1883. Until then the broker's own log stays silent, because the packets never arrive.

A connection refused at once means the path exists and the login is wrong; a connection that hangs means there is no
path. That distinction saves the most time, and the broker's log only helps in the first case.

Once it is connected, **Try it** shows what Home Assistant can do with the TV:

- **Send a test** sends a [notification](#4-a-notification-with-an-icon) or a [question](#8-ask-a-question-on-the-tv) to the TV through your broker, on the TV's own command topic, as an automation in Home Assistant would. A question's answer reaches Home Assistant as usual.
- **Copy automation** copies one for Home Assistant that sends a notification, asks a question, or shows a [doorbell camera](#10-a-doorbell-camera-on-the-tv), with this TV's topic prefix and entity IDs already in it. In Home Assistant, add an automation, choose **Edit in YAML**, paste it, and change the entities marked `# yours` to your own. Where copying isn't allowed, the automation is shown under the cards to copy by hand.

### Setting it up from a config file

For setting up multiple TVs from one computer or keeping settings under version control, configure `config.json` directly:

From `server/`:

```bash
cp ../config.example.json config.json
```

Set the broker details under `mqtt` and set `enabled` to `true`, then run `./deploy.sh <tv-ip>`. Leaving `device.name` and `device.model` empty lets the TV report its own model and firmware at runtime.

`deploy.sh` only installs this file if the TV does not already have one, preventing settings saved from the dashboard from being overwritten. To replace an existing configuration, edit it through the dashboard or remove `/var/lib/tvweb/config.json` first.

### Multiple TVs on the same broker

Each TV on the same broker needs a unique `topicPrefix` and `device.id`, otherwise they overwrite each other's state and disconnect each other. Both are editable from each TV's own dashboard.

For config-file deployments, `deploy.sh` checks for `server/config.<tv-ip>.json` before falling back to `server/config.json`, keeping per-TV settings from being overwritten by a shared file.

### Which settings live where?

The dashboard can change the broker, credentials, topic prefix and device identity, the settings that decide *where* telemetry goes, along with the Home Assistant API URL and token used by screen savers and Glasshouse Home's values at a glance.

`port`, `host`, `allowControl`, `allowPower` and `token` are file-only. They decide *who can reach the server at all*, and a web UI able to widen its own exposure would defeat the point of setting them. `readToken` can be generated or removed from the Server tab, but only in a dashboard opened with the `token`. `syslog` is file-only too. `allowTileHiding`, `allowExperimentalScreensavers`, `allowNetworkDebugger`, `prometheus.enabled` and `ntp` can be set in `config.json` or from the Server tab, and `iconServer` from the Home Assistant tab ([App icons](#app-icons-for-launchers)).

Edit those in `config.json` and redeploy, or edit `/var/lib/tvweb/config.json` on the TV and restart.

`apps.hosts` is file-only as well. `apps.hosts` lists the hostnames, beyond IP addresses and `localhost`, that may be used to install apps, and to open the dashboard at all where it has no password or token and the name is not a home network's ([Names a website can have](security.md#names-a-website-can-have)) (e.g. `"apps": { "hosts": ["lgtv.local"] }`). `apps.repos` lists further catalogs served over HTTPS in Homebrew Channel format, which the Apps tab's **Other app catalogs** also adds to and removes from. `apps.sideload: true` allows installing from a URL or an uploaded file; a request with the token is allowed already. The Apps tab's switch sets it once someone allows it on the TV.

`fetch.ip` is file-only too: `"fetch": { "ip": "4" }` or `"6"` makes the TV's curl use that address family first. Without it, a connection that fails is retried with `-6`, then `-4`.

`allowPower` defaults to true: who on the network can use controls is decided by network exposure and `token`. Setting `"allowPower": false` hides and refuses power off, power on, and reboot, both in the dashboard and in Home Assistant.

> [!NOTE]
> Give the TV its own MQTT user with a restricted topic ACL rather than reusing the main Home Assistant credentials. See [Hardening the MQTT bridge](../../SECURITY.md#hardening-the-mqtt-bridge).

### Running one half without the other

| Mode | `web.enabled` | `mqtt.enabled` |
| :--- | :------------ | :------------- |
| Dashboard and MQTT | `true` | `true` |
| Dashboard only *(default)* | `true` | `false` |
| MQTT only | `false` | `true` |

With the dashboard disabled, the server acts purely as an MQTT bridge with no web interface, which is the safer shape if everything is driven from Home Assistant (the dashboard is an unauthenticated control endpoint unless `token` is set). Note that this also removes the settings UI, so an MQTT-only install is configured by file. With both disabled, the server exits rather than idling.

### PicCap and Hue Sync

Where [PicCap](../../piccap.md) or the [Hue Sync](../../huesync.md) app is installed, Home Assistant gets a **PicCap Capture** or **Hue Sync** switch under Controls & Media, which starts and stops its capture or streaming, as the [Ambient Light](../../dashboard/ambient-light.md) tab does. Each is discovered while its app answers on the TV and removed when it stops answering or is uninstalled, and nothing is asked of either on a TV without it. Switching its entity off in Home Assistant also stops Glasshouse checking its state every 30 seconds.

Over MQTT they are the retained state topics `<topicPrefix>/state/piccap/power` and `<topicPrefix>/state/huesync/power`, and the command topics `<topicPrefix>/command/piccap/power` and `<topicPrefix>/command/huesync/power`, each `ON` or `OFF` (commands need `allowControl`). Telemetry carries `piccap.power` and `huesync.streaming` while each answers. Their own pages have setup and automation examples.

### Using MQTT without Home Assistant

The bridge is a plain MQTT publisher, so any client that speaks MQTT can read it. Telemetry is published as JSON to `<topicPrefix>/telemetry`, availability to `<topicPrefix>/status`, and commands are accepted on `<topicPrefix>/command/*`.

```bash
mosquitto_sub -h <broker> -t 'lgtv/#' -v
```

Node-RED, Telegraf into InfluxDB, or scripts subscribing to that topic work the same way. The Home Assistant Discovery messages are simply ignored by non-Home Assistant clients.

### Reading Home Assistant entities

The **Home Assistant** tab (`/?tab=mqtt`) sets up two separate connections. A card for each at the top of the tab says what it gives you and whether it is set up:

* **Let Home Assistant see this TV** (the MQTT bridge) publishes the TV's telemetry, sensors, and settings to your broker and receives remote control commands from Home Assistant.
* **Show Home Assistant on the TV** (the Home Assistant API, set up under **Connect to Home Assistant**) connects straight from the TV to Home Assistant over HTTP/HTTPS (using Home Assistant's REST API, without MQTT) so built-in screen savers, custom QML screen savers and Glasshouse Home's [values at a glance](../../dashboard/home/clock.md#values-from-home-assistant) can read live entities from your smart home.

*The Home Assistant tab starts with a card for each connection: reading Home Assistant into the TV's control bar, screen savers and Glasshouse Home, and letting Home Assistant see and control the TV.*

#### Connection diagnostics

The dashboard reads saved connection status while the tab is open. The TV calculates elapsed times using its own clock. The latest discovery count resets when MQTT reconnects. These are outgoing messages without delivery receipts. The count does not confirm that Home Assistant created the entities.

**Check TV in Home Assistant** requests the device registry once over the existing authenticated WebSocket. The TV checks the saved MQTT device ID and returns only whether the lookup succeeded and a matching entry exists. An unavailable registry gives an inconclusive result. A matching entry can outlast a connection and does not verify every entity or command.

#### Configuring the Home Assistant API

Open Glasshouse in a browser, go to the **Home Assistant** tab and find **Connect to Home Assistant**. It takes three steps (or set `homeAssistant.url` and `homeAssistant.token` in `config.json`):

1. **Your Home Assistant's address:** the one you open it at in a browser, for example `http://192.168.1.10:8123` or `http://homeassistant.local:8123`.
2. **A token:** **Open the token page** opens your profile's **Security** page at that address. There, under **Long-lived access tokens**, choose **Create token**, name it Glasshouse, copy the token and paste it into Glasshouse.
3. **Connect:** if your address uses `https://` with a self-signed certificate or a LAN IP address, switch **Verify certificate** off (or set `homeAssistant.tlsRejectUnauthorized` to `false` in `config.json`). Instead of turning verification off, the root that signs Home Assistant's certificate can be copied to `/var/lib/tvweb/mqtt-ca.pem` and tvweb restarted: Home Assistant's REST, camera and WebSocket connections try the TV's built-in roots first and use that file only when the certificate is refused, remembering that choice for that address. A public Home Assistant certificate therefore stays trusted while the file holds a private root for MQTT. The file must contain every root Home Assistant needs that the TV itself lacks; the MQTT broker still verifies against the file instead of the built-in list. Then click **Save**. The settings apply at once, without restarting the server, and Glasshouse checks the connection. **Test connection** checks without saving. To change the address later, enter the token again with it: Glasshouse sends the saved token only to the address it was saved for.

Choosing entities and changing the connection are done from a phone or computer. Nothing on the TV itself, such as an add-on or the TV's web browser, can read the list of entities or change the connection.

A live strip draws Glasshouse and Home Assistant as the MQTT section's strip draws Glasshouse and its broker: it reads **Reachable** with Home Assistant's response time and how long ago Glasshouse last read an entity, **Off**, or **Unreachable** with the reason. Once connected, the address and token fold away behind a line saying where Glasshouse is connected, and **Change connection** shows them again. You can switch **Use Home Assistant** off at any time to disable Home Assistant screen savers while keeping your saved address and token.

Glasshouse keeps a connection open to Home Assistant's WebSocket API, `/api/websocket`, and Home Assistant sends it each change to the entities the control bar, Glasshouse Home and the screen savers use, as it happens. A change made elsewhere, such as a wall switch or another app, shows on the open control bar and Glasshouse Home's Home Assistant row within about a second. Until the connection is up, and while it reconnects after a drop, Glasshouse asks over HTTP instead, every five seconds on the bar and every ten on Glasshouse Home. The strip adds **pushing changes** or **reconnecting…**.

If your setup can't keep a WebSocket open, set `homeAssistant.updateMode` to `"polling"` in `config.json` and Glasshouse only ever asks over HTTP.

Once enabled and connected, the API is used in three places. While it is off or unconfigured, none of them offers it.

**On Glasshouse Home**, [values at a glance](../../dashboard/home/clock.md#values-from-home-assistant) shows up to four entities beside the clock, picked on the **Home** tab: a bin collection, a parcel on its way, a share price.

**On the Screensaver tab**, two Home Assistant screen savers appear:

* [**Home Assistant: Ambient**](../../dashboard/screen-savers.md#home-assistant-ambient): shows the TV clock, date, and up to three configurable entities with optional custom display labels.
* [**Home Assistant: Data Display**](../../dashboard/screen-savers.md#home-assistant-data-display): cycles sequentially through 2 to 100 entities one at a time on black.

**On the TV screen over whatever is playing**, the **Home Assistant control bar** opens a single-row overlay bar of up to 16 interactive Home Assistant tiles (`light`, `switch`, `input_boolean`, `climate`, `fan`, `cover`, `lock`, `media_player`, `scene`, `script`, `button`, `input_button`, `camera`, and read-only sensors) from a remote key or Quick Access slot.

**From the remote's microphone button**, [Home Assistant voice](#home-assistant-voice) sends what you say to Home Assistant's Assist and shows its answer on the TV.

Custom QML screen savers added on the TV can read Home Assistant entities too. Each declares what it needs in `saver.json`, and Glasshouse serves only those entity IDs at local URLs, so the Home Assistant token never reaches a QML file. Those URLs carry Glasshouse's own dashboard token, where one is set, as the stats URL does. A saver that wants every value at once declares `ha-all` instead and is handed one address, `/api/homeassistant`, which answers with all of its entities in a single request. See [Screen saver design principles](../SCREENSAVER-DESIGN.md#a-screen-savers-own-values) for the manifest and QML format.

#### Home Assistant control bar

1. Set up **Connect to Home Assistant** above so the **Home Assistant control bar** section appears underneath.
2. Add up to 16 entities, with optional custom display labels, and put them in order from left to right by dragging their grips or with the arrow buttons. The entity picker beside **Add an entity** opens a dialog with search, types and areas down the left and the entities in a grid on the right, grouped by their Home Assistant area, with unavailable entities marked and listed last. Areas need a token from an administrator: Glasshouse reads them through Home Assistant's template API, which only administrators may use, so with a token from a user made for the TV, as [Security](../../SECURITY.md) recommends, the entities are listed without areas. Glasshouse asks once for that address and token, as Home Assistant logs each refusal as a failed login. It lists only the types the bar can show (**Other types** shows the rest), and stays open while entities are clicked one after another, each added as it is clicked, until **Done** or the bar is full. Cameras are listed with **Video** where the TV plays the camera's video (a camera with a stream, on webOS 8 and later) or **Stills only** where it shows the camera's pictures, and **Video cameras** narrows the list to the first. Clear **Control** beside an entity to have the TV show it without changing it, on the bar and on Glasshouse Home's row alike, for a child's TV say. The server refuses any change to it, whichever page asks. The list is included in [settings backups](../../dashboard/server.md).
3. Assign **Home Assistant bar** to a button on the [**Remote** tab](../../dashboard/remote.md) (webOS 4 to 11 keys, [Magic Remote buttons on webOS 2](../../dashboard/remote.md#webos-2), and Quick Access keys 1 to 9), or click **Open on TV** to try it straight away. **Button hints** shows which remote buttons do what, above the bar and on Glasshouse Home's row.
4. On the [**Home** tab](../../dashboard/home/rows.md#home-assistant), Glasshouse Home can show the same entities as a **Home Assistant** row, and Glasshouse Bar can add a tile that opens the control bar.
5. On the TV, **Left** and **Right** (or the Magic Remote pointer) move between tiles. The Magic Remote wheel scrolls a long row or moves the highlight when all tiles fit on screen. **OK** toggles a light, switch, climate device, cover, lock or media player, or runs a scene or script; a climate device switched back on returns to the mode it was in, such as **Dry**; sensors are shown, not toggled, and **OK** on one opens its card, where **Left** and **Right** choose 6 or 24 hours of history, and up to 30 days for a sensor with long-term statistics. A temperature sensor shows the humidity named beside it (`sensor.x_temperature` and `sensor.x_humidity`), and **Up** and **Down** switch the card between them. **Up** and **Down** on the bar (on Glasshouse Home's row, **Ch +** and **Ch -**, or the on-screen step buttons) step a light's brightness, a thermostat's target, a fan's speed or a cover. Holding **OK** on a tile (with the arrows or the pointer), or clicking a light's colour dot, opens the entity's card in the middle of the screen, the same card as on [Glasshouse Home](../../dashboard/home/rows.md#home-assistant): its state, its last 24 hours, and every choice it offers, sliders and modes included. **Back** closes the card, and then the bar. **OK** on a camera closes the bar and opens the camera, live where the TV can play its video and as its pictures otherwise, in a window at the top right, or full screen where its full-screen button is set on the dashboard (in place of **Control**, as watching changes nothing). **OK**, or a click on the button in the picture's top right corner, makes it fill the screen and puts it back in its window, for that time only. As on the dashboard, the button is grey for the window and white for full screen. On webOS 8 and later the video plays on through the change, and on older TVs it starts again. **Back** closes it, and it closes itself after an hour; Home Assistant hears nothing of it, unlike a [doorbell camera](#10-a-doorbell-camera-on-the-tv) it sends. Only the entities on the bar can be controlled from it, and the Home Assistant token never leaves the TV's server. **Back**, or a click above the bar, closes it.

To protect an OLED panel, a camera watched full screen loses its name a few seconds after the picture appears, until an arrow button is pressed or the pointer moves. One in a window moves by 2 pixels every half minute, and its **LIVE** label goes in the same way. So does the button that changes its size, and **OK** works without it. The pointer brings them back when it moves over the picture.

The bar shows a centred row of cards. The selected card turns white. Coloured bars show levels such as brightness and blind position.

The bar's colour and transparency are on the [Appearance tab](../../dashboard/appearance.md). Active devices keep their state colours.

| Default | Transparency on |
| --- | --- |

#### Home Assistant voice

Hold the remote's microphone button, ask, and let go: Home Assistant's [Assist](https://www.home-assistant.io/voice_control/) hears it and acts, and its answer shows at the top of the screen over whatever is playing. LG's voice assistant is not used, so its terms need not be accepted.

1. Set up **Connect to Home Assistant** above so the **Voice** section appears under the control bar's.
2. Switch on **Voice on the microphone button**. Switching it off puts back what the button did before.
3. Under **Assist pipeline**, choose which of your Home Assistant's voice assistants hears it, with its speech-to-text, language and conversation agent, or leave it on **Preferred** for the one Home Assistant prefers.
4. Optionally, under **Speak replies on**, pick a Home Assistant `media_player` speaker to read Assist's reply aloud using the pipeline's text-to-speech voice (`announce: true`; works with speakers that accept audio playback such as Sonos, Google Cast, HomePod or Music Assistant, not Alexa Media Player Echo entities), or **This TV** to hear it through the TV's own sound, over whatever is on. **This TV** is offered where the TV has the speech output LG's own spoken guidance uses; the TV lowers the programme's sound a little while the reply plays, and a new press stops a reply still being spoken. It fetches the reply from the address set under **Connect to Home Assistant**. A TV without an MP3 player of its own, such as a B8 on webOS 4, asks Home Assistant for the answer's words as a WAV instead, in the same assistant's voice. When a speaker is selected, **Dismiss card quickly** can be switched on so the on-screen card hides after a few seconds while the speaker finishes reading.
5. Another button can be set to **Home Assistant voice** on the [**Remote** tab](../../dashboard/remote.md#available-actions) instead.

Everything said until the button is let go is heard, pauses included. LG's voice input service ends a stream after 10 seconds. When that comes early in a press, which can start on a stream already running, Glasshouse opens another, so a press can last 12 seconds.

Asked something back, such as **Which lamp?**, hold the button again within a minute of the answer and reply: Home Assistant takes it as part of the same conversation. After a minute the next request starts a new one.

On webOS 11 it is the microphone button only, which LG's newer remotes mark **AI**: no other button can be set to it there. The card is drawn by Glasshouse's own overlay, which takes the remote's other buttons while it is up: they do nothing until the answer shows, and then close it and carry on to the app underneath.

If LG's own assistant opens as well, set the **AI** button to **Nothing** on the [**Remote** tab](../../dashboard/remote.md). Set to open something there, the button does that instead of listening.

For a request that names no room, such as "turn on the lights", Home Assistant uses the area of the TV's MQTT device: set it in Home Assistant under **Settings → Devices & services → MQTT**. This needs [MQTT](#setting-it-up-from-the-dashboard) connected.

On the TV, a capsule drops in at the top with a level meter while the button is held, then **Thinking** with what was heard, then the answer, which stays for a time that suits its length. A tap shows how to use it, and nothing heard or an error from Home Assistant is said there too. A request of up to 12 seconds is heard.

It needs a TV where Glasshouse can read the remote's microphone. On webOS 9 (an OLED42C24LA) and webOS 11 (a C6, webOS 11.1) that is LG's voice input service, and on webOS 4 (an OLED65B8SLC), which has no such service, LG's remote service, `lginput2`. Where the TV cannot do it, the **Voice** section and the **Home Assistant voice** choice stay hidden. While it is on, the voice input service keeps running even with **Voice Control & Microphone** switched off under [background services](../../dashboard/apps.md#turn-off-background-services); LG's voice assistant stays off.

Some voices, such as ElevenLabs', read directions from the reply, for example `[laughs]` or `[speaks softly]`. The card leaves out one to three lower-case words in square brackets; the spoken reply still gets them.

---

## Entities

Once connected to the MQTT broker, Home Assistant discovers the TV as a single device. [Entities](../../HOME-ASSISTANT-ENTITIES.md) lists every one it publishes.

### Entity Selection

You can choose which entity categories are published under **What Home Assistant gets** on the dashboard's **Home Assistant** tab (`/?tab=mqtt`), or fine-tune individual entities under **Advanced**. When a category or entity is disabled, `tvweb` publishes an empty discovery payload so Home Assistant unregisters the entity immediately, without leaving orphaned unavailable entities.

Categories:
* **Controls & Media** (`controls`): Power, volume, mute, playback buttons, apps, and input sources.
* **OLED Care** (`oled`): Panel on-time, pixel refresher countdowns, and burn-in protections.
* **Video & HDMI Signal** (`video`): Active picture mode, dynamic range, refresh rate, VRR, ALLM, and link mode.
* **System & Telemetry** (`system`): CPU, RAM, swap, SoC temperature, network rates, and storage health.
* **Diagnostics & Settings** (`diagnostics`): Standby light, logo light, sleep timer, ad blocker, and update status.

Four categories of the TV's own additional settings start **off** and appear only once turned on:

* **Picture settings** (`picture_settings`): the rest of the Picture tab's settings, such as contrast, colour, gamma, white balance, colour management, clarity and motion.
* **Sound settings** (`sound_settings`): the rest of the Sound tab's settings, such as installation type, audio priority, AV sync and sound sharing.
* **Input settings** (`input_settings`): each HDMI input's audio format, and HDMI Deep Colour for the input on screen.
* **Other settings** (`other_settings`): Magic Remote pointer speed and size, and the TV's debug and fault log uploads.

---

## App icons for launchers

Glasshouse can share the TV's app icons with other devices on the network, so a dashboard or a launcher elsewhere can show the TV's apps as tiles. Home Assistant does not draw them by itself: the **Launch App** entity keeps its one icon and lists apps by name. The icons' addresses arrive as attributes of that entity, for a dashboard card or another app to use.

### Switching it on

1. Open the dashboard's **MQTT** tab, set **Share app icons** to **Enabled**, and select **Save & restart**.
2. The TV then serves each installed app's icon at `http://<tv-ip>:8082/icons/<appId>.png`. Anyone on the network can fetch them, and so tell which apps are installed.

### What Home Assistant receives

Open **Launch App** (`select.lg_tv_app`) and expand **Attributes**, or find it under **Developer tools** → **States**:

* **App ids** (`app_ids`): each app's name and its app id, which stays the same when an app's title changes.
* **App icons** (`app_icons`): each app id and its icon's address, only while icons are shared.
* **App colors** (`app_colors`): each app id and the background colour the app declares, as `#rrggbb`, where it declares one.

### Adding the icons to a dashboard

1. Open a dashboard, select the pencil (**Edit dashboard**), then **Add card**.
2. Pick **Manual** at the bottom of the list, which takes the card as YAML.
3. Paste one of the cards below, change `select.lg_tv_app` to the TV's own entity if its device id is not `lg_tv`, and select **Save**.

Every installed app, with its icon and name:

```yaml
type: markdown
title: TV apps
content: >
  {% set ids = state_attr('select.lg_tv_app', 'app_ids') or {} %}
  {% set icons = state_attr('select.lg_tv_app', 'app_icons') or {} %}
  {% for name, id in ids.items() if id in icons %}
  <img src="{{ icons[id] }}" height="48" alt=""> {{ name }}
  {% endfor %}
```

A row of tiles that each open an app. Each `option` is a name from the Launch App list, and each `image` the address from **App icons**:

```yaml
type: grid
columns: 4
square: true
cards:
  - type: picture
    image: http://192.168.1.20:8082/icons/netflix.png
    tap_action:
      action: perform-action
      perform_action: select.select_option
      target:
        entity_id: select.lg_tv_app
      data:
        option: Netflix
  - type: picture
    image: http://192.168.1.20:8082/icons/youtube.leanback.v4.png
    tap_action:
      action: perform-action
      perform_action: select.select_option
      target:
        entity_id: select.lg_tv_app
      data:
        option: YouTube
```

The icons are plain `http`. A browser showing Home Assistant over `https`, as through Home Assistant Cloud, blocks them as mixed content, and the cards show no pictures there.

## Example automations

### 1. Screen off while music plays (Spotify, AirPlay)
Save OLED panel hours and eliminate burn-in risk when streaming audio:

```yaml
alias: "TV: Turn Off Screen for Music"
trigger:
  - platform: state
    entity_id: sensor.lg_tv_active_app
    to: "spotify"
    for:
      seconds: 30
condition:
  - condition: state
    entity_id: switch.lg_tv_display_panel
    state: "on"
action:
  - service: switch.turn_off
    target:
      entity_id: switch.lg_tv_display_panel
```

### 2. Dim the lights for Dolby Vision
Trigger an ambient lighting scene whenever 4K Dolby Vision playback begins:

```yaml
alias: "Cinema: Dim Lights on Dolby Vision"
trigger:
  - platform: state
    entity_id: sensor.lg_tv_dynamic_range
    to: "Dolby Vision"
action:
  - service: scene.turn_on
    target:
      entity_id: scene.movie_night
```

### 3. A doorbell notification on the TV
Display a notification directly on the TV when a doorbell rings:

```yaml
alias: "Notify TV on Doorbell"
trigger:
  - platform: state
    entity_id: binary_sensor.front_doorbell_motion
    to: "on"
action:
  - service: text.set_value
    target:
      entity_id: text.lg_tv_screen_notification
    data:
      value: "Motion detected at front door"
```

To see who is at the door, with the camera's picture and buttons such as **Unlock**, send a [camera card](#10-a-doorbell-camera-on-the-tv) instead.

### 4. A notification with an icon

`<topicPrefix>/command/notify/<type>` shows its text as one of LG's three toasts:

- `standard` (also plain `notify`): the toast at the bottom center, text only.
- `advanced`: the same toast, with an icon to the left of the text.
- `light`: the small toast that slides down at the top right, with a small icon.

webOS 4.4 does not show the `advanced` toast, so there it is shown as `standard`, without the icon.

Text opening with an icon name between colons, as `:washer: The washing machine is done`, shows that icon; the name and the spaces after it are not shown. The icon is a PNG in `toast-icons/` in the server's folder on the TV, so `washer` is `/var/lib/tvweb/toast-icons/washer.png`. An `@` and an absolute path, as `:@/usr/palm/notificationmgr/images/alert-notification-icon.png:`, uses any image on the TV, such as LG's own. A white glyph of 72 px on a transparent background suits both sizes.

```yaml
alias: "Washing machine done"
trigger:
  - platform: state
    entity_id: binary_sensor.washing_machine_running
    to: "off"
action:
  - action: mqtt.publish
    data:
      topic: lgtv/command/notify/light
      payload: ":washer: The washing machine is done"
```

The payload can also be JSON, `{"message": ":washer: Done", "sound": true}`. `sound` is `true` for a chime, `false` for none, or a sound's name: `chime` (the default), `doorbell`, `alert` or `ping`; left out, **Notification sound** on the Appearance tab decides, as it does for plain text and the Screen Notification entity. A camera card's `sound` works the same. A name Glasshouse does not know plays the chime, and is logged. JSON without a `message` is shown as it was sent.

The chime plays once the TV has accepted the notification or card, at the TV's volume and over what is playing. None plays while the TV is off, over a spoken voice reply or another chime, or on a TV without PulseAudio's `ptts` output. Questions, a camera opened from the Home Assistant bar, and Glasshouse's and LG's own messages have none.

### 5. Switch to an input by its port, whatever it is called
Input Source lists inputs by the names given to them in the TV's settings, such as `Apple TV (HDMI2)`, so an automation that selects a name stops working when the input is renamed. Its `input_ids` attribute maps each option to its port, which stays the same:

```yaml
alias: "TV to HDMI 2"
trigger:
  - platform: state
    entity_id: input_boolean.games_night
    to: "on"
action:
  - service: select.select_option
    target:
      entity_id: select.lg_tv_input_source
    data:
      option: >-
        {% for name, id in state_attr('select.lg_tv_input_source', 'input_ids').items() if id == 'hdmi2' %}{{ name }}{% endfor %}
```

### 6. The weather on Glasshouse Home
Glasshouse Home shows the weather next to the clock from what Home Assistant sends it, while the Home tab's **Weather** setting is **From Home Assistant**, as it is unless changed. **From the internet** shows the weather for a place you choose without Home Assistant ([Home tab](../../dashboard/home/index.md)). This sends a `weather` entity's condition and temperature whenever it changes, every 30 minutes, and when Home Assistant starts. Weather not updated for 3 hours is hidden, and sending an empty value takes it away at once.

```yaml
alias: "Weather on the TV"
trigger:
  - platform: state
    entity_id: weather.home
  - platform: time_pattern
    minutes: "/30"
  - platform: homeassistant
    event: start
action:
  - service: text.set_value
    target:
      entity_id: text.lg_tv_weather
    data:
      value: >-
        {{ {'condition': states('weather.home'),
            'temp': state_attr('weather.home', 'temperature'),
            'unit': state_attr('weather.home', 'temperature_unit'),
            'city': 'Glasgow'} | to_json }}
```

The temperature is shown as sent, unless **Temperature** on the Home tab is set to °C or °F: with `unit`, it is then converted. `unit` and `city` are optional.

### 7. Your own lines on Glasshouse Home
Glasshouse Home shows up to four lines of your own beside the clock, each an icon, a label and a value. The Home tab's **Home Assistant: values at a glance** can read them from entities with no automation at all ([Home tab](../../dashboard/home/clock.md#values-from-home-assistant)); with **Sent by an automation** chosen there, an automation writes them instead, for text the entities do not have. This sends the next bin collection and the next post delivery whenever one changes and when Home Assistant starts. The list goes straight to the command topic, as `text.set_value` takes 255 characters at most. They stay until the next push; an empty payload takes them away.

```yaml
alias: "Lines on Glasshouse Home"
trigger:
  - platform: state
    entity_id:
      - sensor.bin_collection
      - sensor.post_delivery
  - platform: homeassistant
    event: start
action:
  - action: mqtt.publish
    data:
      topic: lgtv/command/homeInfo
      payload: >-
        {{ [
          {'icon': 'mdi:trash-can', 'label': 'Bin',
           'value': 'in ' ~ state_attr('sensor.bin_collection', 'days') ~ ' days'},
          {'icon': 'mdi:mailbox', 'label': 'Post',
           'value': 'in ' ~ states('sensor.post_delivery') ~ ' days'}
        ] | to_json }}
```

### 8. Ask a question on the TV
`<topicPrefix>/command/ask` shows a question over the picture with a button for each answer, chosen with the remote's arrows and OK or with the pointer. Back dismisses it, and it goes away by itself after `timeout` seconds (30 unless given, at most 600). The question's app is put on the TV the first time one is asked, which takes a few seconds; after that it opens at once. A question with no `options` gets Yes and No in the TV's language. `keyDelay`, in seconds up to 10, has it ignore the remote for that long after it comes up, so a key pressed for the app behind it neither answers nor dismisses it. A ring in the card's corner fills up meanwhile and the buttons stay dimmed; then the ring goes. `"look": "corner"` draws it as a smaller card in the bottom right corner with Glasshouse's mark, as the question about a new release is, instead of the card in the middle of the screen. Like the other commands, it is refused when control is switched off in `config.json`.

The blueprints in `blueprints/automation/glasshouse` are listed on the Home Assistant tab once MQTT is connected, and under [Ready made](../../ha/automations.md#ready-made). Each link goes to my.home-assistant.io with the blueprint's address on GitHub's main branch and nothing about the TV, and the browser is sent on to the owner's own Home Assistant. A blueprint someone has imported does not change with the file until they import it again.

For a yes/no question there is a blueprint that needs no YAML: [![Open the blueprint in Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Frorygallagher2024%2Fglasshouse%2Fmain%2Fblueprints%2Fautomation%2Fglasshouse%2Fask-on-tv.yaml)

Its form asks what puts the question up, the question and its buttons, how long it waits, which phones to ask at the same time, and what to do on Yes, on No and when nobody answers. An answer on a phone takes the question off the TV and the notification off the other phones. Without the button, import `https://raw.githubusercontent.com/rorygallagher2024/glasshouse/main/blueprints/automation/glasshouse/ask-on-tv.yaml` under **Settings → Automations & scenes → Blueprints**.

The rest of this section is for writing the automation by hand, for more than two answers or a question that needs more than the form has.

The answer fires `event.lg_tv_question_answer`: its event type is `answer` with the chosen option's `id` in its `choice` attribute, or `dismissed`, `timeout`, `replaced` (another question, or a camera card, took its place), `closed` or `failed` (the TV would not show it). Its `id` attribute is the question's, so one automation can tell its own question from another's. Up to four options; without any, the buttons are Yes and No (`yes`, `no`). `focus` picks the option focused at first, counted from 0.

Sending the question's `id` to `<topicPrefix>/command/askClose` takes it off the screen, with `closed`, as when the same question was answered in a phone notification. An empty payload closes whichever question is up.

```yaml
alias: "Cinema lights?"
trigger:
  - platform: state
    entity_id: media_player.formuler
    to: playing
action:
  - action: mqtt.publish
    data:
      topic: lgtv/command/ask
      payload: >-
        {{ {'id': 'cinema', 'title': 'Cinema mode?', 'message': 'Dim the lights by the TV',
            'options': [{'id': 'yes', 'label': 'Yes'}, {'id': 'no', 'label': 'No'}],
            'timeout': 25} | to_json }}
  - wait_for_trigger:
      - trigger: state
        entity_id: event.lg_tv_question_answer
        attribute: event_type
    timeout: "00:00:35"
  - condition: template
    value_template: >-
      {{ wait.trigger is not none and wait.trigger.to_state.attributes.id == 'cinema'
         and wait.trigger.to_state.attributes.choice == 'yes' }}
  - action: scene.turn_on
    target:
      entity_id: scene.cinema
```

### 9. A board on Glasshouse Home
With the Home tab's **Home Assistant: board** set to **Sent by an automation**, an automation can put a titled list of up to twenty lines beside the lines, shown four at a time, such as today's matches. Glasshouse fetches nothing for it: the lines come from whatever integration you choose, and its terms are between you and it. With `minutes`, the board goes that long after the last push, so results that stop coming are not left up; an empty payload takes it away at once. It is not kept across a restart.

This sends the matches of the teams followed with [Team Tracker](https://github.com/vasqued2/ha-teamtracker) whenever one of them changes:

```yaml
alias: "Board on Glasshouse Home"
trigger:
  - platform: state
    entity_id:
      - sensor.team_tracker_malmo
      - sensor.team_tracker_arsenal
action:
  - action: mqtt.publish
    data:
      topic: lgtv/command/homeBoard
      payload: >-
        {% set ns = namespace(lines=[]) %}
        {% for s in ['sensor.team_tracker_malmo', 'sensor.team_tracker_arsenal'] %}
          {% set a = states[s].attributes %}
          {% if states(s) in ['PRE', 'IN', 'POST'] %}
            {% set score = a.team_score ~ '–' ~ a.opponent_score if states(s) != 'PRE' else '–' %}
            {% set ns.lines = ns.lines + [{'label': a.team_name ~ ' ' ~ score ~ ' ' ~ a.opponent_name,
                                           'value': a.clock if states(s) == 'IN' else (a.kickoff_in or '')}] %}
          {% endif %}
        {% endfor %}
        {{ {'title': 'Football today', 'minutes': 30, 'lines': ns.lines} | to_json }}
```

### 10. A doorbell camera on the TV
To see who is at the door, send the doorbell's camera to `<topicPrefix>/command/haCamera`. A card slides into a corner over whatever is playing, with the camera's live picture, a title and message under it (beside it in a compact card), and up to four buttons. It closes by itself after `timeout` seconds, or when a button or Back is pressed; without buttons, OK closes it too. A `large` or `full` card has a button in the picture's top right corner, for the pointer: a click makes the card fill the screen, or puts it back in a window, without an answer to Home Assistant or a change to its `timeout`. The button and the `LIVE` badge fade after five seconds, and come back when the pointer moves over the picture or an arrow button is pressed. A card stays up for its `timeout` without a key press on the remote: the TV's screen saver does not start over it, and the TV does not close it after two minutes. A card with a picture and buttons also has a round arrow button before them, which starts its `timeout` again to keep watching, without an answer to Home Assistant; `'extend': false` leaves it out. It needs the [Home Assistant API](#configuring-the-home-assistant-api) set up, since Glasshouse fetches the picture from Home Assistant with the token saved there. The camera app is put on the TV the first time a card is sent, which takes a few seconds.

```yaml
alias: "Doorbell on the TV"
triggers:
  - trigger: state
    entity_id: event.front_doorbell
conditions:
  - condition: state
    entity_id: event.front_doorbell
    attribute: event_type
    state: ring
actions:
  - action: mqtt.publish
    data:
      topic: lgtv/command/haCamera
      payload: >-
        {{ {'id': 'doorbell', 'title': 'Someone is at the door', 'message': 'Front door',
            'camera': 'camera.front_doorbell',
            'options': [{'id': 'unlock', 'label': 'Unlock'}, {'id': 'dismiss', 'label': 'Dismiss'}],
            'focus': 1, 'timeout': 30} | to_json }}
  - wait_for_trigger:
      - trigger: state
        entity_id: event.lg_tv_camera_answer
    timeout: "00:00:35"
  - condition: template
    value_template: >-
      {{ wait.trigger is not none and wait.trigger.to_state.attributes.id == 'doorbell'
         and wait.trigger.to_state.attributes.choice == 'unlock' }}
  - action: lock.unlock
    target:
      entity_id: lock.front_door
```

| Field | What it does |
| :---- | :----------- |
| `camera` | The `camera.*` entity to show. A name that is missing or not a camera entity, such as a typo, leaves the card without a picture, with a line in the TV's log, so the alert still shows. |
| `id` | Named in the answer, so an automation can tell its own card's answer from another's. `camera` unless given. |
| `title`, `message` | The lines under the picture, up to 200 characters each. Both optional. A compact card shows them beside the picture, two lines of each at most. |
| `options` | Up to four buttons, each an `id` and a `label` (up to 40 characters). None unless given. |
| `focus` | The button focused at first, counted from 0. Focusing Dismiss keeps a stray OK from unlocking the door. |
| `position` | `top-right` (unless given), `top-left`, `bottom-right` or `bottom-left`. |
| `size` | `large` (unless given), the picture over the text (a portrait camera's picture is made smaller, so the text and buttons stay on the screen), `compact`, a 700 px banner with a 240x180 picture beside the title, the message and the buttons (shrinking to the picture alone when `title`, `message` and `options` are all omitted), or `full`, the picture filling the screen at its own shape with the title, message and buttons over its top. |
| `timeout` | Seconds before it closes by itself: 30 unless given, at most 600. |
| `extend` | `false` leaves out the round arrow button, so the card always closes after `timeout` seconds. `true` unless given. |
| `polite` | `true` leaves a camera opened on the TV to watch, from Glasshouse Home or the control bar, where it is: this card is not shown, and `failed` fires. A camera left behind another app does not count. `false` unless given. |
| `video` | `false` keeps the picture as stills, about two a second at most, and never starts the camera's video. `true` always plays the video, even on a TV whose own picture goes black under it (below). Unless given, the card plays the video where the TV can. |
| `keyDelay` | Seconds, up to 10, the card ignores the remote after it comes up, Back included, so a key pressed for the app behind it neither answers nor closes it. A ring in the card's corner fills up as they pass, the seconds left inside, then turns into an X, which the pointer can click to close it. None unless given. |

`event.lg_tv_camera_answer` fires when the card ends: `answer` with the button's `id` in its `choice` attribute, or `dismissed` (Back), `timeout`, `replaced` (another camera card, or a question, took its place: the TV shows one of the two at a time), `closed` or `failed` (the TV would not show it). Its `id` attribute is the card's. Sending the card's `id` to `<topicPrefix>/command/haCameraClose` takes it off the screen, as when the door was answered elsewhere; an empty payload closes whichever card is up. A camera card and a [question](#8-ask-a-question-on-the-tv) are separate, but the TV shows one at a time: the newer takes the other's place.

The picture is Home Assistant's MJPEG stream for the camera at first, at the frame rate it gives: about two frames a second for a UniFi G4 Doorbell Pro, and at most two for a camera Home Assistant makes the stream from stills for. On pop-up cards (`large` and `compact`), a `LIVE` badge appears in the top-left corner of the picture once live footage is streaming (over WebRTC, HLS, or a multi-frame MJPEG feed); full-screen cards leave the picture uncluttered without the badge. The card then asks Home Assistant for the camera's HLS stream, its full-rate video, and shows that in its place once it plays, a few seconds later (eight on a camera with a keyframe every two seconds). That needs:

- a camera Home Assistant has an HLS stream for, in H.264. A camera in H.265 keeps the stills: point the card at an H.264 stream of it, such as a camera's substream added as its own camera entity. A camera with no HLS stream can play over WebRTC instead (below).
- a TV whose browser has WebCodecs with an H.264 decoder: a C3 on webOS 11.2 has it. The video is decoded in software, which took about 1.2 of the C3's cores for 1080p while the card was up. A TV that cannot keep up, or has no WebCodecs, keeps the stills in pop-up cards (older TVs on webOS 4 to 7 fall back to native `<video>` for full-screen HLS where the TV's pipeline is free), as does a card whose HLS stream does not start.
- Home Assistant's websocket connection (`updateMode` left at `websocket`), which is how a stream is asked for.

Some cameras play in Home Assistant's dashboard only over WebRTC, with no HLS stream: a Ring doorbell's live view (`camera.front_door_live_view`) is one. For those, the card asks Home Assistant for a WebRTC session instead and shows its video in the stills' place, about two seconds after the card comes up on a C2 (webOS 9.2) or B8 (webOS 4.4) with a Ring Doorbell Pro 2. The last still stays on screen until the video's first frame, as a Ring camera's stills stop once its live view starts, and a spinner covers the picture while the video is on its way. On webOS 8 and later (Chrome 94+), the TV reads or decodes the track onto a canvas. On webOS 4 to 7 (such as a B8 on Chrome 53), WebRTC plays natively in `<video>`, in pop-up cards as well as full screen. The stills stay up until that video is running, which took about 11 seconds on a C1 (webOS 6) with a UniFi doorbell. The Glasshouse server passes the session's setup between the TV and Home Assistant, so Home Assistant's token stays on the server; the video itself comes from the camera's side, which for Ring is Ring's servers.

Some of these TVs, such as an OLED55A16LA on webOS 6, black out their own picture while a pop-up card plays video, though the sound carries on. A B8 does not. Glasshouse notices within about two seconds and changes the card to stills, which brings the picture back. After two such cards in a row, later pop-up cards start with stills, so the picture stays on. An update to the TV's software makes Glasshouse try the video again, as does sending a card with `"video": true`, which always plays it. Full-screen cards always play the video, as they cover the picture anyway.

A camera that has both, as Home Assistant's dashboard shows it, plays over WebRTC first: the card asks Home Assistant which stream types the camera has (`camera/capabilities`, as the dashboard does), and where they include WebRTC and HLS it tries WebRTC, going on to HLS if no frame has come within eight seconds. WebRTC's picture is within about a second of live; Home Assistant's HLS stream starts several seconds behind and can fall further behind as it runs. A camera Home Assistant restreams through its built-in go2rtc, such as a Frigate camera, is one: on a G5 (webOS 11.2) its video came about 0.7 s after the card. A camera with HLS alone, or a Home Assistant that does not answer, plays HLS as before.

Where the TV's browser hands over the connection's encoded frames (encoded insertable streams, as on webOS 11), the card decodes them itself with WebCodecs, in software, as it decodes HLS, and draws them the same way. A G5 decodes a WebRTC track in hardware into frames that read as black, so this is how the video shows there. Elsewhere the track's frames are read as they are.

The server fetches both with the [Home Assistant API](#reading-home-assistant-entities) settings on the **Home Assistant** tab, so those must be set up: without them a card with a camera is not shown and `failed` fires. Like the other commands, the card is refused when control is switched off in `config.json`.

---

### 11. Send a message to an add-on
An [add-on](../../dashboard/addons.md) that can receive messages from Home Assistant shows what an automation sends to `<topicPrefix>/command/addon`: `id` is the add-on, `message` is what to show, in the form the add-on's own page describes, and `open` opens it. Only that add-on can read the message, and nothing comes back to Home Assistant. Like the other commands, it is refused when control is switched off in `config.json`. A message that is not taken leaves a line in the TV's log saying why.

```yaml
action:
  - action: mqtt.publish
    data:
      topic: lgtv/command/addon
      payload: >-
        {{ {'id': 'football', 'name': 'goal', 'open': true, 'minutes': 5,
            'message': {'title': 'Goal', 'score': '2–1'}} | to_json }}
```

The fields are listed in [Messages from Home Assistant](../WRITING-ADDONS.md#messages-from-home-assistant).

### 12. Put a TV channel on
On a TV with channels of its own (aerial, satellite or cable), the **Channel** select lists them by number and name. Selecting one opens it in Live TV, or in Glasshouse where [Open TV channels in](../../dashboard/iptv/index.md) is set to that. An automation can also publish the channel's number or its name to `<topicPrefix>/command/tvChannel`, so it need not match the select's text exactly:

```yaml
alias: "News at ten"
trigger:
  - platform: time
    at: "22:00:00"
condition:
  - condition: state
    entity_id: binary_sensor.lg_tv_power
    state: "on"
action:
  - service: mqtt.publish
    data:
      topic: lgtv/command/tvChannel
      payload: "101"
```

### 13. Switch a light on the TV's USB
On a TV that has [USB power](../../dashboard/advanced.md#usb-power), the **USB Power** switch turns a light plugged into one of its USB sockets on and off. It switches the sockets ticked there together, except one the TV is using, such as for a drive. With only the light's socket ticked, it leaves a charger in another alone. To have it as a light, open the switch's settings in Home Assistant and set **Show as** to **Light**.

```yaml
alias: "Light behind the TV at sunset"
trigger:
  - platform: sun
    event: sunset
action:
  - service: switch.turn_on
    target:
      entity_id: switch.lg_tv_usb_power
```

The switch sets **USB power** to **On** or **Off**, so using it replaces **Off while the TV is off**. It works while the TV is off only as long as the TV stays on the network.

## Universal Media Player Setup

Home Assistant's own MQTT discovery has no `media_player` platform, so Glasshouse cannot create one through discovery alone. Two ways to still get one media control card:

### Through a separate integration

With [grzegorz914/homeassistant-mqtt-media-player](https://github.com/grzegorz914/homeassistant-mqtt-media-player) (v0.10.3 or newer) installed through HACS, turning on **Media player** under **Advanced** on the dashboard's Home Assistant tab (`universalMediaPlayer` under `mqtt` in `config.json`) publishes one real `media_player` entity: power, volume, mute, sound output, play/pause/stop/skip, the current app or input's icon as the card's cover (through the icon server, so `iconServer` needs to be on too), and a media browser of the TV's inputs and installed apps with the same icons. **Save & restart** applies it, and a change made in `config.json` needs the server restarted.

Where IPTV has a lineup, **IPTV** is one of the card's sources, and picking it opens IPTV's guide: on Glasshouse Home while it is in use, otherwise in the Glasshouse IPTV app. A channel is picked in the media browser.

While the TV is off, in Active Standby or asleep, the card shows off with only power left, at the moment **Power** reads off. Switching it on sends a Wake-on-LAN packet to the TV's MAC address, which Glasshouse gives the integration once it knows it, so the TV needs Wake-on-LAN or Wake on Wi-Fi turned on.

### Through Home Assistant's own universal media player

Home Assistant's `universal` media player puts the discovered power, volume, mute, playback and input controls together in one, for a media control card on a dashboard, with no other integration to install. It takes a title only from another media player, so it shows none. Play and pause are sent as the remote's Play and Pause keys, so they work only in apps that act on those keys: the TV's own player does, and the Jellyfin app resumes with Play but ignores Pause.

Add the following to `configuration.yaml`. Power uses the `LG TV` switch from [Switched off, and back on](#switched-off-and-back-on). The entity IDs start with the TV's `device.id`: for one set to `lg_c9`, `select.lg_tv_input_source` is `select.lg_c9_input_source`.

```yaml
media_player:
  - platform: universal
    name: "LG OLED TV"
    unique_id: lg_oled_tv_media_player
    children: []
    commands:
      turn_on:
        action: switch.turn_on
        target:
          entity_id: switch.lg_tv
      turn_off:
        action: switch.turn_off
        target:
          entity_id: switch.lg_tv
      volume_up:
        action: mqtt.publish
        data:
          topic: "lgtv/command/volume"
          payload: "+1"
      volume_down:
        action: mqtt.publish
        data:
          topic: "lgtv/command/volume"
          payload: "-1"
      volume_set:
        action: number.set_value
        target:
          entity_id: number.lg_tv_volume
        data:
          # Home Assistant passes the level from 0 to 1 as volume_level.
          value: "{{ (volume_level * 100) | round | int }}"
      volume_mute:
        action: switch.toggle
        target:
          entity_id: switch.lg_tv_mute
      media_play:
        action: button.press
        target:
          entity_id: button.lg_tv_play
      media_pause:
        action: button.press
        target:
          entity_id: button.lg_tv_pause
      media_play_pause:
        action: button.press
        target:
          entity_id: button.lg_tv_play_pause
      media_stop:
        action: button.press
        target:
          entity_id: button.lg_tv_stop
      select_source:
        action: select.select_option
        target:
          entity_id: select.lg_tv_input_source
        data:
          option: "{{ source }}"
    state_template: >-
      {% if not is_state('switch.lg_tv', 'on') %}off
      {% elif states('sensor.lg_tv_play_state') in ['playing', 'paused'] %}{{ states('sensor.lg_tv_play_state') }}
      {% else %}on{% endif %}
    attributes:
      is_volume_muted: switch.lg_tv_mute
      volume_level: number.lg_tv_volume|volume_level
      source: select.lg_tv_input_source
      source_list: select.lg_tv_input_source|options
```

---

## Switched off, and back on

When the TV is switched off, its entities stay available and show a switched-off TV: **Power** reads off, readings of what is on screen (active app, player state, video signal, HDMI details) read `Off`, and settings that still hold, such as picture mode and volume, keep theirs. While the TV is still up in Active Standby (with **Stay connected when off** on, or during panel compensation), live measurements such as SoC temperature keep reporting, once a minute rather than every 10 seconds, and controls keep working. With **Stay connected when off**, it still sleeps for five hours every night (01:00 to 06:00 unless moved under **Advanced &rarr; Nightly power-down**). Once it is asleep in standby, both are greyed out: a measurement would be stale, and nothing on the TV could act on a control. Everything, Power included, goes unavailable if the server stops while the TV is on, and so it does for a TV that goes from Active straight to Suspend, as an LCD does: it is asleep within milliseconds, too soon to tell the broker, so Home Assistant learns of it once the connection has been silent for about 15 seconds.

A TV in standby is asleep and cannot receive commands, so it is switched back on over the network with Wake-on-LAN.

1. Turn on **Wake-on-LAN** on the TV: in the web dashboard under **System &rarr; Power & standby**, on the TV dashboard under **System &rarr; Power**, or in LG's menu under **Settings &rarr; General &rarr; Mobile TV On**. Wake-on-LAN works over Ethernet and, on most models, Wi-Fi.
2. In Home Assistant, add the **Wake on LAN** integration (**Settings &rarr; Devices &amp; services &rarr; Add integration &rarr; Wake on LAN**) with the TV's MAC address. The address is listed under **Connections** on the TV's device page in Home Assistant, and as the **MAC Address** sensor. A TV has one MAC address for Ethernet and another for Wi-Fi: use the one Glasshouse lists, which is the connection in use. As the broadcast address, give the network's (`192.168.1.255` on a `192.168.1.x` network), not the TV's own: a TV asleep does not answer at its address, so a packet sent there never leaves Home Assistant.

This creates a button that wakes the TV from standby. To make one switch that shows whether the TV is on and turns it on or off, add a template switch to `configuration.yaml`, with the TV's MAC address. If it already has a `template:` key, add the `switch:` entry under it:

```yaml
template:
  - switch:
      - name: "LG TV"
        unique_id: lg_tv_power_switch
        icon: mdi:television
        state: "{{ is_state('binary_sensor.lg_tv_power', 'on') }}"
        turn_on:
          # Wakes a TV that is asleep in standby.
          - action: wake_on_lan.send_magic_packet
            data:
              mac: "AA:BB:CC:DD:EE:FF"
          # Wakes a TV that is still up in Active Standby, which ignores the
          # packet above. Unavailable while the TV is asleep, hence the
          # continue_on_error.
          - action: button.press
            continue_on_error: true
            target:
              entity_id: button.lg_tv_power_on
        turn_off:
          - action: button.press
            target:
              entity_id: button.lg_tv_power_off
```

The `wake_on_lan.send_magic_packet` action needs `wake_on_lan:` in `configuration.yaml` if the integration was not added through the UI. Entity IDs start with the device name, `lg_tv` by default; a TV with its own name in `config.json` uses that instead.

Hue Sync also discovers supported [sync settings](../../huesync.md#sync-settings):
brightness, intensity, Video/Game mode, entertainment area, per-mode background
light, automatic start and automatic-start notifications. Controls share retained
JSON settings state and use
separate command topics. The existing streaming entity and topics are preserved.
