# Doorbell camera

Show a camera on the TV when someone rings, with buttons such as Unlock. It needs [both connections](../HOME-ASSISTANT.md) set up.

![Graphite doorbell notification with a sample picture, Unlock and Dismiss. Dismiss is selected.](../screenshots/ha-camera-card.jpg)

To set it up without YAML, use [Show a camera](automations.md#ready-made).

Choose the card colour and transparency in [Appearance](../dashboard/appearance.md). Black is always solid.

Publish to `lgtv/command/haCamera`. This example unlocks the door when you press **Unlock**:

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

**Copy automation**, under **Try it** on the Home Assistant tab, copies one with your TV's names filled in.

## Options

| Field | What it does |
| :-- | :-- |
| `camera` | The camera to show |
| `title`, `message` | Text with the picture |
| `options` | Up to four buttons, each with an `id` and a `label` |
| `focus` | Which button is highlighted first, counted from 0. Choose **Dismiss** so a stray press doesn't unlock the door. |
| `position` | `top-right`, `top-left`, `bottom-right` or `bottom-left` |
| `size` | `large`, `compact` or `full` |
| `timeout` | Seconds before it closes: 30, or up to 600 |
| `sound` | `true` plays a chime, `"doorbell"` a ding-dong, and `false` nothing ([all the sounds](messages.md#play-a-sound)). Left out, it follows [Notification sound](messages.md#play-a-sound). |
| `id` | Names the card, so you can tell its answer from another's |

??? note "More options"

    | Field | What it does |
    | :-- | :-- |
    | `extend` | `false` removes the round button that keeps the card up for longer |
    | `polite` | `true` doesn't interrupt a camera you are already watching |
    | `video` | `false` shows only still pictures. `true` always plays video. |
    | `keyDelay` | Seconds to ignore the remote at first, up to 10 |

=== "Compact"

    ![Compact Black card with the picture beside the doorbell message and an outline around Dismiss.](../screenshots/ha-camera-card-compact.jpg)

=== "Compact, picture only"

    ![Compact Blue-grey card showing only the doorbell picture.](../screenshots/ha-camera-card-compact-picture.jpg)

## Video or still pictures

The card starts with still pictures, about two a second, and changes to video when the TV and camera can do it. **LIVE** shows when it is moving.

If it stays on still pictures:

* The camera may be sending H.265. Use an H.264 stream, such as its lower-quality one.
* The TV may not be able to decode it. Newer TVs can do more.

Some TVs, such as an OLED55A16LA on webOS 6, lose their own picture while a card plays video. Glasshouse notices and changes to still pictures.

[Home Assistant in detail](../development/details/home-assistant.md) covers how the video is chosen, and what was measured on each TV.

## The answers

`event.lg_tv_camera_answer` fires when the card closes, with the same types as [a question](messages.md#with-yaml). To close a card, publish its `id` to `lgtv/command/haCameraClose`.

The TV shows a camera or a question, not both. The newer one replaces the other.
