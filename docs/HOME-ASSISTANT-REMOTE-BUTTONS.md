# Remote buttons

Run a Home Assistant automation from a button on the TV's remote. It needs the TV [connected over MQTT](HOME-ASSISTANT.md#setting-it-up-from-the-dashboard).

<div style="text-align: center; margin: 1.5rem 0;">
  <iframe width="315" height="560" src="https://www.youtube.com/embed/G1o166aweb0" title="Remote button events demonstration" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen style="max-width: 100%; border-radius: 8px;"></iframe>
</div>

These buttons work, if your remote has them:

| Buttons | Names to use in an automation |
| :-- | :-- |
| **Colours** | `red`, `green`, `yellow`, `blue` |
| **Channels** | `channelup`, `channeldown` |
| **Streaming** | `netflix`, `amazon` (Prime Video), `disneyplus`, `lgchannels`, `rakutentv`, `slingtv`, `movies`, `alexa` |
| **Voice** | `voice` (the microphone), `googleassistant` |
| **Menu / utility** | `homehub` (Home Hub / Input), `guide`, `multikey` (`?`), `screenremote` (`123`) |
| **Volume / mute** | `volume_up`, `volume_down`, `mute` |

> [!TIP]
> The button still does its usual job on the TV. To stop that, set it to **Home Assistant** on the [Remote tab](dashboard/remote.md#remote-keys); on webOS 11, first enable **Full remote keys (webOS 11)**.

`volume_up`, `volume_down` and `mute` are raw key presses from the remote. They are published even when the TV's own volume and mute controls are unavailable over Optical, so an automation can drive an external amplifier or soundbar instead. They are not offered on the Remote tab and send one event per press rather than repeating while held.

## Mapped presses and holds

On webOS 4 to 10, set a button’s Press or Hold to **Home Assistant** on the [Remote tab](dashboard/remote.md#remote-keys). On webOS 11, this mapping needs **Full remote keys (webOS 11)** enabled under **Server → Advanced → Experimental features**; it is off by default. This works for every button the remapper offers. A short press sends once; a hold starts after 600 ms and stops on release, without sending the press as well. Mapped presses keep the original button name as their event type, so existing press automations and the blueprint keep working. The mapped action replaces the raw event to avoid duplicates. With only Hold set, a short press of a button in the list above is still reported.

Mapped actions use the same `<topicPrefix>/events/button` MQTT topic and **Remote Button** event entity:

* A short press: `{"event_type":"guide","button":"guide","action":"press"}`.
* A hold starts: `{"event_type":"guide_hold_start","button":"guide","action":"hold_start"}`.
* The held button is released: `{"event_type":"guide_hold_stop","button":"guide","action":"hold_stop"}`.

Event names use the actual button in place of `guide`. Hold events mark the start and stop; repeats from the remote do not publish extra events. Messages are not retained. Raw events keep the button name as `event_type` and include `action: "press"`.

[Learned extra buttons](development/details/remote.md#test-and-learn-the-layout) send mapped events wherever the TV supports learning. Use `custom1` through `custom4` in automations. Renaming a button on the dashboard keeps its event ID.

For example, this automation brightens a light while Guide is held (replace `lgtv` with the configured topic prefix and `light.living_room` with the light). `mode: restart` cancels the running loop when the stop event arrives. The count also limits it to about 30 seconds if the TV or connection disappears before release:

```yaml
alias: Brighten while Guide is held
mode: restart
triggers:
  - trigger: mqtt
    topic: lgtv/events/button
    value_template: "{{ value_json.event_type }}"
    payload: guide_hold_start
    id: start
  - trigger: mqtt
    topic: lgtv/events/button
    value_template: "{{ value_json.event_type }}"
    payload: guide_hold_stop
    id: stop
actions:
  - if:
      - condition: trigger
        id: start
    then:
      - repeat:
          count: 100
          sequence:
            - action: light.turn_on
              target:
                entity_id: light.living_room
              data:
                brightness_step_pct: 5
            - delay:
                milliseconds: 300
```


## Without YAML

To switch lights, fans, blinds and more, use the blueprint: [![Open the blueprint in Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Frorygallagher2024%2Fglasshouse%2Fmain%2Fblueprints%2Fautomation%2Fglasshouse%2Fremote-button-toggle.yaml)

Choose the TV's **Remote Button**, the button, and what it controls. The blueprint accepts raw and mapped presses; holds use a separate automation.

??? note "If the button doesn't work"

    In Home Assistant, go to **Settings → Automations & scenes → Blueprints** and import:

    ```text
    https://raw.githubusercontent.com/rorygallagher2024/glasshouse/main/blueprints/automation/glasshouse/remote-button-toggle.yaml
    ```

## With YAML

This toggles a light with the red button:

```yaml
alias: "TV Remote: Red button toggles living room lights"
description: "Toggle living room lights when the red button is pressed on the TV remote"
trigger:
  - platform: state
    entity_id: event.lg_tv_remote_button
    not_from:
      - unknown
      - unavailable
    not_to:
      - unknown
      - unavailable
condition:
  - condition: template
    value_template: "{{ trigger.to_state.attributes.event_type == 'red' }}"
action:
  - action: light.toggle
    target:
      entity_id: light.living_room
mode: restart
```

Change `red` to another name from the table, and the action to what you want.

??? example "A different action for each colour button"

    ```yaml
    alias: "TV Remote: Colored button actions"
    description: "Actions for red, green, yellow, and blue remote buttons"
    trigger:
      - platform: state
        entity_id: event.lg_tv_remote_button
        not_from:
          - unknown
          - unavailable
        not_to:
          - unknown
          - unavailable
    action:
      - choose:
          # Red Button
          - conditions:
              - condition: template
                value_template: "{{ trigger.to_state.attributes.event_type == 'red' }}"
            sequence:
              - action: light.toggle
                target:
                  entity_id: light.living_room

          # Green Button
          - conditions:
              - condition: template
                value_template: "{{ trigger.to_state.attributes.event_type == 'green' }}"
            sequence:
              - action: cover.toggle
                target:
                  entity_id: cover.living_room_blinds

          # Yellow Button
          - conditions:
              - condition: template
                value_template: "{{ trigger.to_state.attributes.event_type == 'yellow' }}"
            sequence:
              - action: climate.set_preset_mode
                target:
                  entity_id: climate.living_room
                data:
                  preset_mode: "comfort"

          # Blue Button
          - conditions:
              - condition: template
                value_template: "{{ trigger.to_state.attributes.event_type == 'blue' }}"
            sequence:
              - action: scene.turn_on
                target:
                  entity_id: scene.movie_night
    mode: restart
    ```

??? note "Build it in Home Assistant's editor"

    1. Go to **Settings → Automations & scenes → Create automation**.
    2. Under **When**, choose **Entity → State** and pick **Remote Button**. Leave the rest empty.
    3. Under **And if**, add a **Template**: `{{ trigger.to_state.attributes.event_type == 'red' }}`
    4. Under **Then do**, add your action.

## Avoid surprises

* **Keep the `not_from` and `not_to` lines.** Without them, the last button pressed runs again each time the TV switches on.
* **Always name the button in a condition.** Every button uses the same entity, `event.lg_tv_remote_button`.
* **Use `mode: restart`.** Otherwise a second press is ignored while the first is still running.
* **Presses don't count while the TV is off**, or in the first moments after it starts from cold.

??? note "Several TVs"

    List each TV's entity in one trigger:

    ```yaml
    trigger:
      - platform: state
        entity_id:
          - event.lg_tv_remote_button
          - event.lg_c2_remote_button
        not_from:
          - unknown
          - unavailable
        not_to:
          - unknown
          - unavailable
    ```
