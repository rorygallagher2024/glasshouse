# PicCap

[PicCap](https://github.com/TBSniller/piccap) lights the wall behind your TV to match the picture. It sends the picture to [Hyperion](https://hyperion-project.org/) or [HyperHDR](https://github.com/awawa-dev/HyperHDR) on your network, which controls the lights.

Glasshouse switches it on and off for you, from the dashboard, a remote button or Home Assistant.

## Set it up

You need webOS 3 or later, and Hyperion or HyperHDR already running with your lights.

1. On the TV, open the **Homebrew Channel** and install **PicCap**.
2. Open PicCap and enter your Hyperion server's address. The port is usually `19445`.
3. Choose the settings below, then press **Save**.

| Setting | What to choose |
| :-- | :-- |
| **Capture backend** | `libvtcapture` on webOS 5 and later, `libdile_vt` on webOS 3 and 4 |
| **Resolution** | 160×90 or 320×180. Lights don't need more. |
| **Frame rate** | 25 to 30 |
| **Autostart** | Off, if Glasshouse or Home Assistant will switch it on |

## Switch it on and off

* **Dashboard:** the [Ambient Light](dashboard/ambient-light.md) tab, or below the volume on **Control**.
* **Remote:** set a button to **Ambient light** on the [Remote tab](dashboard/remote.md).
* **Home Assistant:** the **PicCap Capture** switch, once the TV is [connected](HOME-ASSISTANT.md#setting-it-up-from-the-dashboard).

??? example "Home Assistant: switch the lights on after sunset"

    ```yaml
    alias: "Ambient light after sunset"
    trigger:
      - platform: sun
        event: sunset
      - platform: state
        entity_id: binary_sensor.lg_tv_power
        to: "on"
    condition:
      - condition: state
        entity_id: binary_sensor.lg_tv_power
        state: "on"
      - condition: sun
        after: sunset
    action:
      - service: switch.turn_on
        target:
          entity_id: switch.lg_tv_piccap
    ```

## What it can see

| | |
| :-- | :-- |
| **HDMI inputs** | Yes |
| **YouTube, Plex, Jellyfin, Live TV** | Yes |
| **Netflix, Disney+, Prime Video on the TV** | Usually black, as they are copy protected. Use a streaming box on HDMI. |

Capturing uses some of the TV's processor. Switch it off for games if they stutter.

[PicCap in detail](development/details/piccap.md) has the MQTT topics, the commands for scripts and the settings file.
