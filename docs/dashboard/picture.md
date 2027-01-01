# Picture

LG's picture settings in one place. **Settings** has brightness, colour, clarity and motion, **Profiles** has the ones you have saved, and **Advanced** has white balance and colour management.

![Picture mode, input and SDR format with four changes from LG’s defaults](../screenshots/picture-overview.png)

You see only what your TV's own menu has, and settings LG greys out are greyed out here.

## The picture on screen

The TV keeps separate settings for each input, picture mode and kind of picture (SDR, HDR or Dolby Vision). This tab changes the ones for what is on screen now, named at the top.

* Open **Differences from LG’s defaults** to see the default value on the left and the current value on the right. This list appears only when Glasshouse can compare a setting with a default reported by the TV and finds a difference.
* **LG's default** is marked on each setting. Click the mark under a slider to go back to it.
* **Reset** puts back the whole picture mode, for this input only. It can't be undone.
* **Export JSON** saves the settings to a file, to keep or compare. You can't load it back.

## Picture profiles

A bright room and a dark one need different settings. Save each as a profile, then switch with one press, or at a time of day.

![The day's schedule, with Day until 15:33, then Evening and Night, above the saved profiles](../screenshots/picture-profiles.png)

1. On **Settings**, choose a mode and adjust it until it looks right.
2. On **Profiles**, type a name and press **Save**.
3. Press **Use** to switch to it later.

To change a profile, switch to it, adjust the picture, then press **Replace with current picture** on its card.

**Use every day** switches by itself, at a set time or at **Sunrise** or **Sunset**, up to two hours before or after. **Off** takes the time away. **Undo last change** goes back one step.

With two or more times set for the same kind of picture, a **Schedule** shows the day from midnight to midnight. Brighter blocks are brighter profiles, and SDR, HDR and Dolby Vision each have a row once you schedule them.

For sunrise and sunset, Glasshouse uses the town of your [weather](home/clock.md#weather) on Glasshouse Home. Without one, enter your latitude and longitude once for all profiles. The times are worked out on the TV, and a location you enter isn't sent anywhere.

??? note "Good to know"

    * The schedule shows when profiles are due. An input you have changed by hand keeps its own picture.
    * A profile works on any input, but only for the kind of picture it was saved from. One saved from SDR never changes HDR.
    * Using a profile replaces that mode's settings. Save a careful calibration as a profile first.
    * At a set time, an input changes when it is next on screen. If you have changed its picture by hand, or it isn't on one of your profiles, it is left alone.
    * Aspect ratio, Just Scan, TruMotion and Video Range aren't part of a profile.
    * You can have 20. They stay on this TV and aren't in a [backup](server.md#backup).

??? example "Switch to Night when the lights go off with Home Assistant"

    This needs [Home Assistant over MQTT](../HOME-ASSISTANT.md).

    ```yaml
    alias: "TV to Night with the lights off"
    trigger:
      - platform: state
        entity_id: light.living_room
        to: "off"
    action:
      - action: select.select_option
        target:
          entity_id: select.lg_tv_picture_profile
        data:
          option: "Night"
    ```

## White balance and colours

These are on **Advanced**, which appears only if your TV has them. They belong to the picture mode and input named at the top.

![White balance on the Advanced tab, with the method and a slider for each colour](../screenshots/picture-advanced.png)

* **Method** chooses between two points and 10, 20 or 22, where your TV has them. The table of points is on the web dashboard only.
* **Reset white balance** puts back white balance and nothing else.
* **Colour management** may need LG's **Colour adjustment** set to **User Selection** first. It has no effect in game modes.

## On the TV

The [TV app](../apps/tv-app.md) has the same settings. Press **OK** on a slider, change it with **Left** and **Right**, and press **OK** again to finish. **Up** and **Down** move in bigger steps.

![Picture settings in the G3's TV app, with Contrast selected](../screenshots/picture-g3-tv.png)
