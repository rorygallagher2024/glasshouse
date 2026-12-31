# Automation examples

Copy one into Home Assistant: add an automation, choose **Edit in YAML**, paste it, and change the names to your own.

They need the TV [connected over MQTT](../HOME-ASSISTANT.md#setting-it-up-from-the-dashboard), and use `lgtv` as its topic prefix and `lg_tv` at the start of its entity names.

## Around the room

??? example "Turn the screen off while music plays"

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

??? example "Dim the lights for Dolby Vision"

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

<span id="switch-a-light-on-the-tvs-usb"></span>

??? example "Switch a light on the TV's USB at sunset"

    This needs [USB power](../dashboard/advanced.md#usb-power). Tick only the light's socket there, so nothing else is switched.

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

    To have it as a light in Home Assistant, open the switch's settings and set **Show as** to **Light**. It works while the TV is off only if the TV stays on the network.

## On the TV

??? example "Switch to an HDMI input"

    This finds the input by its port, so it still works after you rename it.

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

??? example "Put a TV channel on"

    For TVs with an aerial, satellite or cable. Send the channel's number or name.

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

## On Glasshouse Home

<span id="the-weather"></span>

??? example "Show the weather"

    On the **Home** tab, set **Weather** to **From Home Assistant**. Weather older than three hours is hidden. `unit` and `city` are optional.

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

<span id="your-own-lines"></span>

??? example "Show your own lines beside the clock"

    You can show up to four values [without an automation](../dashboard/home/clock.md#values-from-home-assistant). Use this for text your entities don't have, with **Sent by an automation** chosen. An empty message removes them.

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

<span id="a-board"></span>

??? example "Show a board, such as today's matches"

    A titled list of up to 20 lines, shown four at a time. Set **Home Assistant: board** to **Sent by an automation** on the **Home** tab. `minutes` is how long it stays after the last update. This one uses [Team Tracker](https://github.com/vasqued2/ha-teamtracker).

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

## Add-ons

<span id="send-a-message-to-an-add-on"></span>

??? example "Send a message to an add-on"

    For an [add-on](../dashboard/addons.md) that can receive messages. Only that add-on can read it. [Messages from Home Assistant](../development/WRITING-ADDONS.md#messages-from-home-assistant) lists the fields.

    ```yaml
    action:
      - action: mqtt.publish
        data:
          topic: lgtv/command/addon
          payload: >-
            {{ {'id': 'football', 'name': 'goal', 'open': true, 'minutes': 5,
                'message': {'title': 'Goal', 'score': '2–1'}} | to_json }}
    ```
