# Picture

LG's picture settings in one place. **Settings** has brightness, colour, clarity and motion, **Profiles** has the ones you have saved, **Advanced** has white balance and colour management, and **Test cards** has full-screen cards for advanced users.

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

1. On **Settings**, choose a picture mode and change any settings you want to keep.
2. On **Profiles**, type a name and press **Save**.
3. Press **Use** to switch to it later.

Each card names the smaller settings that were different from LG's defaults when you saved it, such as Super resolution. **All saved settings** lists everything the profile will change.

The profile in use is marked **In use** on its card, and named at the top of **Settings**. If you change the picture by hand, neither shows until it matches a profile again.

To change a profile, switch to it, adjust the picture, then press **Replace with current picture** on its card.

**Use every day** switches by itself, at a set time or at **Sunrise** or **Sunset**, up to two hours before or after. **Off** takes the time away. **Undo last change** goes back one step.

With two or more times set for the same kind of picture, a **Schedule** shows the day from midnight to midnight. Brighter blocks are brighter profiles, and SDR, HDR and Dolby Vision each have a row once you schedule them.

### SDR, HDR and daily times

The TV keeps separate pictures for SDR, HDR and Dolby Vision, so a profile only changes the kind it was saved from.

Say Night is an SDR profile set for 17:00:

| At 17:00 | What happens |
|---|---|
| You are watching SDR | The picture changes to Night |
| You are watching HDR | Nothing changes. When you go back to SDR, it changes to Night |
| The TV is off | It changes to Night when you next watch SDR |
| You have changed the SDR picture by hand | Nothing changes until you press **Use** on a profile |

Each input has its own picture too. Press **Use** once on each input that should follow the times.

### Location for sunrise and sunset

For sunrise and sunset, Glasshouse uses the town of your [weather](home/clock.md#weather) on Glasshouse Home. Without one, enter your latitude and longitude once for all profiles. The times are worked out on the TV, and a location you enter isn't sent anywhere.

??? note "Good to know"

    * The schedule shows when profiles are due, which may not be what is on screen.
    * A profile works on any input.
    * Using a profile replaces that mode's settings. Save a careful calibration as a profile first.
    * With only one time set, that profile stays on. Give another one a time to switch back.
    * A setting the TV has greyed out when you save isn't part of the profile. The page names the main ones.
    * Aspect ratio, Just Scan, TruMotion and Video Range aren't part of a profile.
    * You can have 20. They stay on this TV and aren't in a [backup](server.md#backup).

With [Home Assistant](../HOME-ASSISTANT.md) and a light sensor, the profile can [follow the light in the room](../ha/automations.md#ready-made).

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

## Test cards

For advanced users. The **Test cards** tab has full-screen cards at exact video levels, to check dark and bright detail, greyscale and sharpness, or to measure HDR peak brightness with a meter.

![The test cards, five in SDR and eight in HDR10](../screenshots/picture-test-cards.png)

Press a card to show it on the TV. With the remote, left and right change the card, **OK** shows or hides the text, and **Back** closes. In the TV app, **Test cards** is in the Picture list.

| Card | What is on it |
|---|---|
| Black level | Bars at 17 to 31, on black at 16 |
| White level | Bars at 232 down to 196, on white at 235 |
| Colour | 75% colour bars |
| Greyscale | Steps of 10%, and a smooth ramp |
| Sharpness | Dark and light lines and rings on mid grey |
| Highlights (HDR10) | Bars from 400 to 10,000 nits |
| 1% to 100% window (HDR10) | 10,000 nit white over that share of the screen, for measuring peak brightness |

The TV keeps separate picture settings for apps, for each input, and for SDR and HDR. The cards play as an app, so what they show is the app's picture. To use the same settings on an input, save them as a [profile](#picture-profiles) and press **Use** there.

??? note "Good to know"

    * SDR cards are 8-bit BT.709 in limited range. HDR cards are 10-bit HDR10, with BT.2020 and 10,000 nits in their metadata.
    * The HDR cards are there only on a TV that says it has HDR.
    * The first card takes a little longer, as the TV installs the small app that shows them.
    * To look after the panel, the TV's screen saver comes on over a card as usual. Press a button on the remote to see the card again.
    * A card also closes by itself: an HDR card after 5 minutes, an SDR card after an hour. Changing card or pressing **OK** starts the time again.

## On the TV

The [TV app](../apps/tv-app.md) has the same settings. Press **OK** on a slider, change it with **Left** and **Right**, and press **OK** again to finish. **Up** and **Down** move in bigger steps.

![Picture settings in the G3's TV app, with Contrast selected](../screenshots/picture-g3-tv.png)
