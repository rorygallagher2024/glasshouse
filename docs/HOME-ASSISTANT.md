# Home Assistant

Connect the TV to [Home Assistant](https://www.home-assistant.io/), to control one from the other. The connection stays on your own network.

Under **What you can do**, choose a task to open its controls or instructions. If a connection is missing, the shortcut opens its setup first. For example, notifications need MQTT, while a doorbell camera notification also needs the API.

![Home Assistant connections and shortcuts for TV controls, notifications, cameras and more](screenshots/mqtt.png)

Select **API** to show Home Assistant on the TV, or **MQTT** to let Home Assistant control the TV. Each line opens its own settings. A solid green line means that connection is working. The MQTT line shows the TV’s connection to the broker.

**Last check** shows when the TV last checked the API. If **Live updates** says it’s reconnecting, the API may still answer while changes to your devices are delayed.

**Discovery messages sent** counts the entries Glasshouse sent to the broker. With the API connected for live updates, press **Check TV in Home Assistant** to see whether Home Assistant lists this TV under MQTT. If the list is unavailable, check **Settings → Devices & services → MQTT** in Home Assistant.

There are two connections, and you can use either or both:

| Connection | What it gives you |
| :-- | :-- |
| **[Let Home Assistant see this TV](#setting-it-up-from-the-dashboard)** | The TV's controls and readings in Home Assistant, for dashboards and automations |
| **[Show Home Assistant on the TV](#configuring-the-home-assistant-api)** | Your lights, sensors and cameras on the TV's screen |

## What you can do

<div class="grid cards" markdown>

-   <span id="home-assistant-control-bar"></span>**[Control bar](ha/control-bar.md)**

    ---

    Lights, heating and blinds in a row over what you are watching.

-   <span id="home-assistant-voice"></span>**[Voice](ha/voice.md)**

    ---

    Hold the microphone button and ask Home Assistant.

-   <span id="8-ask-a-question-on-the-tv"></span><span id="4-a-notification-with-an-icon"></span><span id="3-a-doorbell-notification-on-the-tv"></span>**[Notifications and questions](ha/messages.md)**

    ---

    Show a message on the TV, or ask something and act on the answer.

-   <span id="10-a-doorbell-camera-on-the-tv"></span>**[Doorbell camera](ha/cameras.md)**

    ---

    See who is at the door, with buttons such as Unlock.

-   <span id="example-automations"></span><span id="6-the-weather-on-glasshouse-home"></span><span id="7-your-own-lines-on-glasshouse-home"></span><span id="9-a-board-on-glasshouse-home"></span><span id="11-send-a-message-to-an-add-on"></span><span id="13-switch-a-light-on-the-tvs-usb"></span>**[Automation examples](ha/automations.md)**

    ---

    Ready to copy: dim the lights, switch input, show the weather and more.

-   <span id="universal-media-player-setup"></span><span id="through-a-separate-integration"></span><span id="switched-off-and-back-on"></span>**[Power and media player](ha/media-player.md)**

    ---

    Switch the TV on from Home Assistant, and get one card for all its controls.

-   **[Remote buttons](HOME-ASSISTANT-REMOTE-BUTTONS.md)**

    ---

    Run an automation from a button on the TV's remote.

-   **[Entities](HOME-ASSISTANT-ENTITIES.md)**

    ---

    Every control and reading the TV adds to Home Assistant.

</div>

Your readings can also show beside the clock on [Glasshouse Home](dashboard/home/clock.md#values-from-home-assistant) and as a [screen saver](dashboard/screen-savers.md#home-assistant-ambient).

## Let Home Assistant see this TV {#setting-it-up-from-the-dashboard}

This uses MQTT, a small messaging service that Home Assistant can run for you.

**In Home Assistant**, if you don't have MQTT yet:

1. Go to **Settings → Add-ons → Add-on Store**, and install and start **Mosquitto broker**.
2. Go to **Settings → Devices & services** and set up **MQTT** when it is offered.
3. Make a [login just for the TV](SECURITY.md#hardening-the-mqtt-bridge).

**In Glasshouse**, open the **Home Assistant** tab and, under **Let Home Assistant see and control this TV**, press **Set up**:

1. Enter the broker's address and the login. With the Mosquitto add-on, the address is Home Assistant's own.
2. Press **Connect**. Glasshouse restarts.

Once Home Assistant discovers the TV, look under **Settings → Devices & services → MQTT**. **Try it** sends a test message to the TV.

![The MQTT connection showing discovery messages, the last publish and confirmation that Home Assistant lists the TV](screenshots/ha-broker.png)

To stop or start sharing the TV later, use **Connect to the broker**, then **Save & restart**. While something isn't saved, the tab says **Unsaved changes**, and **Discard** puts it back. You can open other tabs without losing it.

??? failure "It doesn't connect"

    | What you see | What to do |
    | :-- | :-- |
    | **It keeps trying** | Use the broker's address on your network, such as `192.168.1.10`, not a public name. If the TV is on its own network (VLAN), allow it to reach the broker on port 1883. |
    | **The login is refused** | Check the login. The Mosquitto add-on doesn't accept connections without one. |

### Choose what Home Assistant gets {#entity-selection}

Once the TV is connected, switch whole groups on or off under **What Home Assistant gets**. **Advanced** has each one. The TV's picture, sound, input and other settings are off to begin with.

<span id="piccap-and-hue-sync"></span>With [PicCap](piccap.md) or [Hue Sync](huesync.md) installed, Home Assistant gets a switch for each.

## Show Home Assistant on the TV {#configuring-the-home-assistant-api}

<span id="reading-home-assistant-entities"></span>On the **Home Assistant** tab, under **Show Home Assistant on the TV**, press **Set up**:

1. Enter the address you open Home Assistant at, such as `http://homeassistant.local:8123`.
2. Press **Open the token page**. Under **Long-lived access tokens**, create one named Glasshouse, and paste it in.
3. Press **Save**. To try a different address or token first, use **Test connection**. The status above still shows the saved connection.

![The API connection showing live updates, the last check and Test connection](screenshots/ha-api.png)

Changes in Home Assistant then show on the TV within about a second. The token stays on the TV, and nothing on the TV's screen can read it.

??? note "If your address starts with https://"

    With a self-signed certificate, or an IP address, switch **Verify certificate** off. To keep it on, copy the certificate that signs Home Assistant's to `/var/lib/tvweb/mqtt-ca.pem` on the TV and restart Glasshouse.

??? note "If your network can't keep a WebSocket open"

    Set `homeAssistant.updateMode` to `"polling"` in `config.json`. Glasshouse then asks for changes every few seconds.

## More

[Advanced set-up](ha/advanced.md) covers config files, several TVs, sharing app icons, and using MQTT without Home Assistant.
