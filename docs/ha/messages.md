# Notifications and questions

Show a message on the TV from Home Assistant, or ask something and act on the answer. Both need the TV [connected over MQTT](../HOME-ASSISTANT.md#setting-it-up-from-the-dashboard).

The examples use `lgtv` as the TV's topic prefix, and `lg_tv` at the start of its entity names. Change them if yours differ. **Copy automation**, under **Try it** on the Home Assistant tab, copies one with yours filled in.

## Show a notification

![A light toast at the top right, with a gear icon](../screenshots/notify-light.png)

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

To see who is there, use a [camera card](cameras.md).

### Choose the style and icon

Publish to `lgtv/command/notify/<type>` to choose how it looks:

| Type | What you see |
| :-- | :-- |
| `standard` | Text at the bottom of the screen |
| `advanced` | The same, with an icon. webOS 4.4 leaves out the icon. |
| `light` | A small message at the top right, with an icon |

Start the message with an icon's name between colons:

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

`:washer:` shows `washer.png` from `/var/lib/tvweb/toast-icons/` on the TV. Make icons white on a transparent background, 72 pixels across.

??? example "What the other two look like"

    ![An advanced toast at the bottom, with a gear icon](../screenshots/notify-advanced.png)

    ![A standard toast at the bottom, text only](../screenshots/notify-standard.png)

### Play a sound

Turn on **Notification sound** under **Remote tools & utilities** on the [Control tab](../dashboard/control.md), and notifications and [camera cards](cameras.md) come with a chime.

An automation can choose for itself. Send JSON with a `message` and a `sound`:

```yaml
action: mqtt.publish
data:
  topic: lgtv/command/notify/light
  payload: '{"message": ":washer: The washing machine is done", "sound": true}'
```

| `sound` | What happens |
| :-- | :-- |
| left out | Follows the switch |
| `true` | Plays the chime |
| `false` | Stays silent |
| `"chime"` | Two rising notes, the same as `true` |
| `"doorbell"` | A ding-dong |
| `"alert"` | Two quick bursts of beeps, for something urgent |
| `"ping"` | One short, soft note |

## Ask a question

A question over the picture, answered with the remote.

![A question over the TV's picture, Turn the lights on?, with Yes focused, No beside it, and the time left as a bar under them](../screenshots/ha-question.jpg)

### Without YAML

For yes or no, use the blueprint: [![Open the blueprint in Home Assistant](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Frorygallagher2024%2Fglasshouse%2Fmain%2Fblueprints%2Fautomation%2Fglasshouse%2Fask-on-tv.yaml)

Fill in the question, what triggers it, and what to do for each answer. It can ask your phones at the same time.

??? note "If the button doesn't work"

    In Home Assistant, go to **Settings → Automations & scenes → Blueprints** and import:

    ```text
    https://raw.githubusercontent.com/rorygallagher2024/glasshouse/main/blueprints/automation/glasshouse/ask-on-tv.yaml
    ```

### With YAML

Publish the question to `lgtv/command/ask`, then wait for the answer:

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

| Field | What it does |
| :-- | :-- |
| `id` | Names the question, so you can tell its answer from another's |
| `title`, `message` | The text |
| `options` | Up to four buttons, each with an `id` and a `label`. Yes and No if left out. |
| `focus` | Which button is highlighted first, counted from 0 |
| `timeout` | Seconds before it goes away: 30, or up to 600 |
| `keyDelay` | Seconds to ignore the remote at first, up to 10, so a stray press doesn't answer it |
| `look` | `"corner"` shows a smaller card at the bottom right |

??? note "The answers"

    `event.lg_tv_question_answer` fires with one of these event types:

    | Type | Meaning |
    | :-- | :-- |
    | `answer` | A button was pressed. `choice` has its `id`. |
    | `dismissed` | Back was pressed |
    | `timeout` | Nobody answered |
    | `replaced` | Another question or a camera card took its place |
    | `closed` | You closed it from Home Assistant |
    | `failed` | The TV couldn't show it |

    To close a question, publish its `id` to `lgtv/command/askClose`. An empty message closes whichever is showing.
