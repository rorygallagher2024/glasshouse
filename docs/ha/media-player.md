# Power and media player

Switch the TV on and off from Home Assistant, and get one card with all its controls.

## Switch the TV on

A TV in standby is asleep, so Home Assistant wakes it over the network with Wake-on-LAN.

1. In Glasshouse, go to **System → Power & standby** and switch on **Wake-on-LAN**.
2. In Home Assistant, go to **Settings → Devices & services → Add integration → Wake on LAN**.
3. Enter the TV's MAC address, from **Connections** on the TV's page in Home Assistant.
4. As the broadcast address, enter your network's, such as `192.168.1.255`. The TV's own address doesn't work.

This adds a button that wakes the TV.

> [!TIP]
> On TVs from 2022 on, [Stay connected when off](../dashboard/advanced.md#staying-connected-while-the-tv-is-off) keeps the TV reachable for most of the day. **Power On** then works without this.

### One switch for on and off

Add this to `configuration.yaml`, with your TV's MAC address:

??? example "Show the YAML"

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

    If you didn't add Wake on LAN as an integration, add a line with `wake_on_lan:` too.

### What you see while the TV is off

**Power** reads off, and settings such as volume keep their last value. Once the TV is asleep, live readings and controls are greyed out.

## One media player card

Home Assistant can't get a media player from MQTT alone. There are two ways to add one.

| | With an integration | Without one |
| :-- | :-- | :-- |
| **What to install** | [MQTT Media Player](https://github.com/grzegorz914/homeassistant-mqtt-media-player), from HACS | Nothing |
| **Set-up** | One switch | Copy some YAML |
| **App icons and media browser** | Yes | No |

### With an integration

1. Install MQTT Media Player 0.10.3 or newer from HACS.
2. In Glasshouse, on the **Home Assistant** tab under **Advanced**, switch on **Media player** and **Share app icons**.
3. Press **Save & restart**.

To switch the TV on from the card, turn on Wake-on-LAN as above.

### Without one

This uses Home Assistant's own universal media player, and the `LG TV` switch [from above](#one-switch-for-on-and-off). Add it to `configuration.yaml`:

??? example "Show the YAML"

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

It shows no title for what is playing. Play and pause work only in apps that respond to those buttons on the remote.
