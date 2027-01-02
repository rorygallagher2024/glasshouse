---
search:
  exclude: true
---

# Remote buttons in Home Assistant in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Remote buttons in Home Assistant](../../HOME-ASSISTANT-REMOTE-BUTTONS.md).

## Overview

Capture presses of the four colored buttons (**Red**, **Green**, **Yellow**, and **Blue**), the streaming buttons (**Netflix**, **Prime Video**, **Disney+**, **LG Channels**, **Rakuten TV**, **Movies** and **Alexa**), the **Google Assistant** button, the **microphone**, **Channel up** / **Channel down**, and **Volume up**, **Volume down** and **Mute** on an LG Magic Remote or IR remote to trigger automations in Home Assistant.

---

## Overview

Most LG remotes include dedicated colored buttons (traditionally used for teletext or HbbTV interactive services). This feature listens directly to input events from the remote control on webOS and publishes each press to Home Assistant as an [Event entity](https://www.home-assistant.io/integrations/event/).

Because it is exposed as an `event` entity rather than a `sensor`, every press fires an event in Home Assistant—even if you press the same button multiple times in succession.

Presses always reach Home Assistant, whatever the button is set to under [Remote keys](../../dashboard/remote.md#remote-keys) on the Remote tab, and the button still does what it is set to there: a streaming button opens its app, and the microphone starts voice control. To stop the TV acting on a button as well, set it to **Home Assistant** (or **Nothing**, where offered): the press then does nothing on the TV and still reaches Home Assistant. The choice is offered for the buttons listed here while MQTT is on. Which buttons a remote has depends on the model and region. The streaming buttons have been tried on a C4 with webOS 10.3.1, and the microphone and Google Assistant on a C2's MR22 remote with webOS 9.2.2.

  <iframe width="315" height="560" src="https://www.youtube.com/embed/G1o166aweb0" title="Remote button events demonstration" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen style="max-width: 100%; border-radius: 8px;"></iframe>

> [!NOTE]
> - **Server Must Be Running**: Remote button event detection requires the Glasshouse background server to be running on the TV. It does not run while the TV is powered off or in deep standby.
> - **Cold-Boot / Start-up Delay**: Following a cold-boot or power-on, the server starts up via the webosbrew `init.d` script (`50-tvweb`). Remote button presses sent before the server completes its start-up sequence will not be captured.
> - **Standby with Quick Start+**: When Quick Start+ is enabled in LG settings, the TV enters a low-power suspend state rather than a full system shutdown, allowing the background service to be ready immediately when the TV wakes.
> - **Preventing Power-On Ghost Triggers**: When the TV powers off, the event entity transitions to `unavailable`. In Home Assistant automations, always add `not_from: [unknown, unavailable]` and `not_to: [unknown, unavailable]` to state triggers so the transition back to available does not re-fire the last recorded event.

---

## Home Assistant Entity

| Entity | Type | Event Types | Topic |
|---|---|---|---|
| `event.lg_tv_remote_button` | `event` | `red`, `green`, `yellow`, `blue`, `channelup`, `channeldown`, `netflix`, `amazon` (Prime Video), `disneyplus`, `lgchannels`, `rakutentv`, `slingtv`, `movies`, `alexa`, `googleassistant`, `voice` (the microphone), `homehub` (Home Hub / Input), `guide`, `multikey` (`?`), `screenremote` (`123`), `volume_up`, `volume_down`, `mute` | `lgtv/events/button` |

When a button is pressed, the server publishes a JSON payload to the event topic:

```json
{
  "event_type": "red",
  "button": "red"
}
```

---

## Setting Up Automations

### Toggle something with a button, without YAML

For a button that toggles, switches on or switches off lights, switches, fans, covers or input booleans, there is a blueprint: [![Open the blueprint in Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Frorygallagher2024%2Fglasshouse%2Fmain%2Fblueprints%2Fautomation%2Fglasshouse%2Fremote-button-toggle.yaml)

Its form asks for the TV's Remote Button entity, the button, what it controls and whether to toggle, switch on or switch off. To have the button do nothing on the TV itself, set it to **Home Assistant** on the [Remote](../../dashboard/remote.md#remote-keys) tab. Without the button, import `https://raw.githubusercontent.com/rorygallagher2024/glasshouse/main/blueprints/automation/glasshouse/remote-button-toggle.yaml` under **Settings → Automations & scenes → Blueprints**. For anything more, such as a different action by time of day, write the automation as below.

### Event received, from Home Assistant 2026.7

Home Assistant's own **Event received** trigger (`event.received`) takes the Remote Button entity and one or more of the event types discovery names. It came in 2026.4 as a Labs preview and is on for everyone from 2026.7. It fires for the same button twice in a row, and skips the first state after `unavailable`, so the TV switching on does not repeat the last press. The [guide](../../HOME-ASSISTANT-REMOTE-BUTTONS.md#make-an-automation) uses it. This was read in Home Assistant 2026.12.4's source and tests, not tried with a TV.

Glasshouse does not publish MQTT device triggers as well. They would list each button a second time, and Home Assistant is itself moving from device triggers to event entities: Nanoleaf's were removed in 2026.11. The event types must keep their names and none may be dropped from discovery, as Home Assistant ignores one it was not told of, and people's automations and the blueprint name them.

### Using a state trigger, on any version

1. Go to **Settings** → **Automations & Scenes** → **Create Automation**.
2. Under **When** (Triggers), choose **Entity** → **State**, select entity **Remote Button** (`event.lg_tv_remote_button`), and leave the attribute and the from and to states empty, so every press triggers it.
3. Under **And if** (Conditions), add **Template** with `{{ trigger.to_state.attributes.event_type == 'red' }}`, using the button wanted: a color (`red`, `green`, `yellow`, `blue`), a channel key (`channelup`, `channeldown`), a streaming button (`netflix`, `amazon`, `disneyplus`, `lgchannels`, `rakutentv`, `slingtv`, `movies`, `alexa`), a menu/utility key (`homehub`, `guide`, `multikey`, `screenremote`), `googleassistant` or the microphone, `voice`, or a volume or mute key (`volume_up`, `volume_down`, `mute`).
4. Under **Then do** (Actions), add any action you want (e.g. toggle lights, run a script, set a scene).

The button is checked in a condition rather than in the trigger's **Attribute** and **To** fields: a trigger on the attribute fires only when it changes, so pressing the same button twice in a row would run the automation once.

### Volume and mute keys

`volume_up`, `volume_down` and `mute` are published from raw evdev key-downs forwarded by `lib/remotebuttons.js` (`onAnyKey` → `anyKeyPressed` in `tvweb.js`, Linux key codes 115, 114 and 113) through `mqttBridge.onRemoteButton`. They do not come from the remapper's `BUTTON_CODES` / `KEYS` lists, so they are always reported regardless of how the keys are mapped, and `ha.js` names them explicitly in `event_types` so Home Assistant accepts them. Only the initial press is reported: held-key evdev repeats (value `2`) are ignored by `remotebuttons.js`. They do not change the TV's own level; over Optical the TV refuses volume and mute changes itself, so the events are meant for automations controlling an external amplifier or soundbar.

---

### YAML Examples

#### Example 1: Toggle Living Room Lights with the Red Button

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

#### Example 2: Cinema Mode with the Blue Button

```yaml
alias: "TV Remote: Blue button activates cinema mode"
description: "Dim lights and set cinema scene"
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
    value_template: "{{ trigger.to_state.attributes.event_type == 'blue' }}"
action:
  - action: scene.turn_on
    target:
      entity_id: scene.movie_night
mode: restart
```

#### Example 3: The Microphone Toggles the Ambient Light

Set the microphone to **Home Assistant** under Remote keys too, so a press no longer starts LG's voice control as well.

```yaml
alias: "TV Remote: microphone toggles the ambient light"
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
    value_template: "{{ trigger.to_state.attributes.event_type == 'voice' }}"
action:
  - action: light.toggle
    target:
      entity_id: light.tv_ambient
mode: restart
```

#### Example 4: Handling All Four Buttons in a Single Automation

You can handle all four colored buttons within a single automation using a `choose` action:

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

---

## Automation Tips & Gotchas

### 1. Preventing Power-On Ghost Triggers

This is for state triggers. **Event received** skips that change by itself.

When the TV powers off or enters deep standby, the Glasshouse background server stops and Home Assistant marks `event.lg_tv_remote_button` as `unavailable`.

When the TV powers back on, Home Assistant transitions the entity from `unavailable` back to its restored state—which still retains the attributes of whichever button was last pressed (even if hours or days ago).

A bare state trigger (`trigger: state` with no filters) treats this recovery as a state change and fires your automation on TV power-on! To prevent ghost triggers, **always filter out `unknown` and `unavailable` states** in your triggers:

```yaml
trigger:
  - platform: state
    entity_id: event.lg_tv_remote_button
    not_from:
      - unknown
      - unavailable
    not_to:
      - unknown
      - unavailable
```

### 2. Every Button Fires the Same Entity

The colored buttons and the streaming buttons (Netflix, Prime Video and the rest) all fire `event.lg_tv_remote_button`. An automation triggered by every press, such as one that sets a light to the color pressed, also runs for a streaming button, so it needs a condition naming the buttons it is for:

```yaml
condition:
  - condition: template
    value_template: >-
      {{ trigger.to_state.attributes.event_type in ['red', 'green', 'yellow', 'blue'] }}
```

The examples above each name their button, so they are not affected.

### 3. Improving Responsiveness (`mode: restart`)
Home Assistant automations default to `mode: single`. If you press Red and then quickly press Green while the network call for Red is still in flight (e.g. communicating with smart bulbs over Wi-Fi), Home Assistant silently drops the Green button press.

Always set **`mode: restart`** at the bottom of remote button automations so that subsequent button presses immediately interrupt any in-flight actions and execute the new command:

```yaml
mode: restart
```

For smart lights (such as LIFX or Philips Hue), also specify `transition: 0` in the `light.turn_on` action data so colors and brightness snap instantly rather than slowly fading.

### 4. Controlling from Multiple LG TVs
If you have multiple LG TVs running Glasshouse (e.g. an OLED B8 and an OLED C2), you can list all their remote event entities under a single trigger:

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

---

## Technical Details

- **Input Devices**: webOS exposes remote input streams via `/dev/input/event*` devices (`LGE RCU` for infrared, `LGE M-RCU` for Bluetooth Magic Remotes).
- **Non-Invasive**: The listener reads the Linux kernel input stream passively without injecting binaries or intercepting system processes.
- **Disconnected Devices**: A device that disconnects is closed, and input devices are looked for again every five seconds, so a remote that comes back is picked up and a stale device cannot keep a CPU core busy.
- **Debouncing**: Hardware keypresses across duplicate event devices are automatically debounced within 200 ms to prevent double-triggering.
- **Automatic Discovery**: On supported hardware, the entity is discovered automatically; on unsupported hardware or emulators, the discovery entity is withheld.
