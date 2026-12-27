# Hue Sync

Philips' Hue Sync app matches your Hue lights to the TV's picture. Glasshouse switches it on and off, and changes its settings, without opening the app.

## Set it up

1. Install Philips' **Hue Sync** app on the TV, and connect it to your lights there.
2. Open the dashboard. The **Ambient Light** tab appears by itself.

## Switch it on and off

* **Dashboard or TV app:** the [Ambient Light](dashboard/ambient-light.md) tab. On the dashboard, it is also below the volume on **Control**.
* **Home Assistant:** the **Hue Sync** switch, once the TV is [connected](HOME-ASSISTANT.md#setting-it-up-from-the-dashboard).

It can take a few seconds to start, as the app sometimes needs asking more than once.

??? example "Home Assistant: switch it on for film night"

    ```yaml
    alias: "Hue Sync on at film night"
    trigger:
      - platform: time
        at: "20:00:00"
    action:
      - service: switch.turn_on
        target:
          entity_id: switch.lg_tv_huesync
    ```

## Settings {#sync-settings}

![Hue Sync settings in the web dashboard](screenshots/huesync-settings.png)

| Setting | Choices |
| :-- | :-- |
| **Brightness** | 0 to 100% |
| **Intensity** | Subtle, Moderate, High or Extreme |
| **Synchronization mode** | Video or Game |
| **Entertainment area** | The areas from your Hue app |
| **Background light** | On or off, for video and for games |
| **Automatic start** | On or off, with a notification or without |

You see only the ones your app has. Home Assistant gets them too.

> [!NOTE]
> These settings follow what was recorded from the app, and have not been confirmed on a TV yet.

[Hue Sync in detail](development/details/huesync.md) has the MQTT topics, the commands for scripts and the settings file.
