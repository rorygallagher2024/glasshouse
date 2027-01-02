---
search:
  exclude: true
---

# Picture in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Picture](../../dashboard/picture.md).

## Overview

The Picture tab gathers LG's picture settings in one place, grouped as LG's own
Picture menu groups them. On the web dashboard it has four views: **Settings**
(brightness, colour, clarity, motion and aspect ratio, with Reset and Export),
**Profiles**, **Advanced** (white balance and colour management, always open) and
**Test cards**. The mode and input on screen head Settings and Advanced, since both
change that mode. Advanced is left out when the TV offers neither section,
Profiles when there is nothing to list and changes are not allowed, and Test cards
when changes are not allowed. `?tab=picture&open=profiles`, `open=advanced` or
`open=cards` opens one. The TV app has the
same settings in one list.

Each TV shows only what its own menu offers: a setting the TV does not
describe, or hides, is left out, and one it greys out for the picture mode or
what is on screen is greyed out here too. A TV that describes none of its
picture settings, as some older webOS versions may, has no Picture tab.

TVs on webOS 4 and 5 have two colour temperatures: a slider from Warm 50 to
Cool 50, and a list from Cool to Warm 3 that LG keeps under White Balance. As
in LG's menu, **Colour temperature** is the list in Cinema, Expert and similar
modes, and in Game on webOS 5, and the slider in the others. Newer TVs have the
slider in every mode.

## The picture on screen

LG keeps a picture mode, and every adjustment to it, for each input. The tab
shows and changes the settings of the picture on screen: its mode heads the
tab, with the input and dynamic range they belong to, such as HDMI 4 in SDR,
or apps in Dolby Vision. Switching input or mode with the remote changes what
the tab shows within a few seconds.

A change marks the mode as adjusted, as LG's menu does, so LG's own **Reset**
puts it back.

## Picture profiles

A profile keeps your picture mode and settings under a name, such as Day or
Night. With none saved, the tab explains what they are for, with an example day,
and has the name field for the first one. After that each has a card, with the
test pattern drawn at its panel brightness, and the last card, **New profile**,
saves the picture on screen. While that picture is one of the profiles there is
nothing new to save, so the card names it and opens Settings instead.

Every card shows panel brightness, contrast, colour depth and sharpness. Under
them, **Changed from LG's defaults** names the other settings that differed from
the default of their picture mode when the profile was saved
(`getSystemSettingFactoryValue`, kept as `changed` with the profile), and **All
saved settings** lists all it holds. White balance and colour management are one
line each. A profile saved before this was kept, or on a TV that reports no
defaults, has the full list only.

**Use** switches to a profile, and **In use** marks the one that matches the
picture now. Once the picture matches none of them, **Replace with current
picture** saves it over one of the same dynamic range. That, and saving under a
name already in the list, asks first. **Settings** names the profile in use too. There is room for 20. The TV app lists
them too, and OK switches to one; profiles are saved in a browser.

A profile changes the input on screen, whichever input it was saved from. It
belongs to the kind of picture it was saved from: one saved from SDR never
changes HDR or Dolby Vision, and says **Only for SDR** while those are on
screen.

Switching writes over the settings of that picture mode for that input. If you
had not saved those in a profile, **Undo last change** brings them back, along
with the picture mode you were in. Only one change can be undone, so save a
careful calibration as a profile first.

**Use every day** gives a profile a time, such as 07:00 for Day and 21:00 for
Night. Each is then used from its time until the next one's. The TV keeps the
picture apart for each input, so each input changes when it is next on screen,
and a TV that was off changes when it is next on. Two things are left alone:

- **An input that is not on one of your profiles.** Its settings are saved
  nowhere, and would be lost.
- **A picture you change by hand.** It stays until the next set time.

Setting a time changes nothing until that time comes.

A time that comes while another kind of picture is on screen waits. With Night
saved from SDR for 17:00, an HDR film is left alone at 17:00, and SDR changes to
Night a few seconds after it is back on screen, where that input's SDR picture
is on a profile. If several times have passed, only the last counts. The page
says when times are waiting, when the picture on screen is on no profile, and
when only one profile has a time, so there is nothing to switch back to.

**Sunrise** and **Sunset** store the event and a whole-minute offset from −120 to
+120 on the profile (`pictureTime` takes `{ "event": "sunset", "offset": -30 }`
in place of a clock time). The place is kept once, for every profile. It is the
weather's on Glasshouse Home while the weather comes from the internet, or else
the one set with `picturePlace`, and it is rounded to one decimal place: sunset
moves by about a minute. The place is used on the TV only, is not in a settings
backup or a log, and is in `/api/picture` only while a profile follows the sun.
Without one those profiles wait. The dashboard shows when each comes next, so a
missing minus sign is noticed.

The TV's time zone is not used for a place. It names one city for a whole zone:
by London, sunset in Glasgow would be up to 45 minutes out.

The existing minute check estimates crossings of the standard 90.833° zenith
using [US Naval Observatory solar coordinates](https://aa.usno.navy.mil/faq/sun_approx).
It compares UTC instants for the nearby dates, including offsets across
midnight, with the TV’s local clock schedules. The most recent event wins.
There is no new event when the sun does not cross the horizon. Times are
approximate, particularly near the poles.

With [Home Assistant](../../HOME-ASSISTANT.md) over MQTT, the TV has a **Picture
Profile** list to switch with, so an automation can choose one. This switches to
Night at sunset:

```yaml
alias: "TV to Night at sunset"
trigger:
  - platform: sun
    event: sunset
action:
  - action: select.select_option
    target:
      entity_id: select.lg_tv_picture_profile
    data:
      option: "Night"
```

A profile that does not fit what is on screen, such as one for SDR during an HDR
film, is not used, and the server's log says why.

A profile holds what LG's own menu offers in that picture mode, white balance
and colour management included. Video Range is left out, since it follows the
source, and so are the aspect ratio, Just Scan and TruMotion, which the TV
keeps for each app and input. If the TV refuses a setting, the others are
changed and the refused one is named. Profiles stay on the TV and are not part
of a backup, as the settings suit the panel.

### The schedule

With two or more times for the same dynamic range, Profiles starts with the day
from midnight to midnight. Each profile lasts from its time to the next one for
that range, across midnight too, and a row is drawn for each range with a time.
The heading is for the range on screen where it has a schedule, otherwise the
first that does. A block is lighter for a higher panel brightness, and its label
keeps to the wider side of the **Now** line. Sunrise and sunset use each
profile's `next`, so one waiting for a location is left out, and today's line can
be a minute from today's own sunset once that has passed.

It is the plan, not the picture on screen: an input that is not on one of the
profiles is left alone.

## Test cards

`lib/testcards.js` shows full-screen cards for quick checks by advanced users:
black level, white level, colour, greyscale and sharpness in SDR, and a
highlights card and seven white windows in HDR10. They state what is on them
and give no advice on the settings. They are not enough for a calibration, which
measures one patch of grey or colour at a time: these show many at once.

Each card is a 10 second video of a still picture, 1920x1080 at 30 frames a
second, which loops: H.264 for SDR and HEVC Main 10 for HDR10. It is video
because the TV's picture settings do not act on what a page draws
([TV research](../tv-research/screensavers-and-display.md#picture-settings-act-on-video-not-on-pages-c2-webos-922-b8-webos-443)),
and because only video puts the TV in HDR. The 13 take about 1.1 MB on the TV
and about 50 KB of the download, being the same frame over and over.
`scripts/testcards` draws and encodes them.

A hidden app, `com.tvweb.testcard`, is installed the first time a card is shown
and opens `assets/testcard.html` from the server. The page asks `/api/testcard`
twice a second for the card and its words in the TV's language. Changing card
does not open the app again. The same question is how the page learns to close,
and how the server notices it has gone: after 4 seconds without one. Only the
TV may ask.

* **The text** on a card is dim and goes after 6 seconds, so that nothing else
  lights the screen while it is measured. OK brings it back.
* **The Picture tab** follows the card: with an HDR card up, it has the HDR
  settings for apps.
* **HDR cards** are listed only where the TV's `tv.model.supportHDR` is true.
* **Closing** opens what was on the screen before, then the page closes itself.
* **The screen saver** is never held back: a still card left up is a burn-in risk.
  On a C2 and a B8 it comes on after two minutes without a button pressed.
  Choosing a card on the dashboard ends it.
* **A card left alone** closes after an hour, and an HDR card after 5 minutes.
* **In standby** a card is refused, with the reason under the cards.

SDR levels are BT.709 limited range, 8 bits. The black card's bars are at 17,
18, 19, 20, 22, 24, 27 and 31 on 16; the white card's at 232, 229, 226, 222,
217, 211, 204 and 196 on 235; the colour card has 75% bars.
The videos were compared with their drawings, every pixel of every frame: the
flat areas are exact, but for 14 pixels of the sharpness card's grey that are off
by one level. A few pixels along the edges are not exact.
HDR levels are PQ in BT.2020 limited range, 10 bits. The highlights card's bars
are at 400, 600, 800, 1,000, 1,500, 2,000, 4,000 and 10,000 nits. The windows
are code 940, which is 10,000 nits, on black, and match their share of the
screen to within 0.05%. The metadata says 10,000 nits too, so the TV maps that
white to the most it can show.

## LG's defaults, and Reset

Each setting that a picture mode's Reset puts back shows LG's default for the
mode and input on screen. A slider has a short mark under its track at LG's
value; on the web dashboard, clicking the mark puts that one setting back. A
list labels LG's value **(default)**. A switch set differently from LG says
**Default value: On** (or Off) in its description. In the TV app, a setting
that differs shows its default value under its name. The mode itself,
Filmmaker Mode, energy saving, Reduce Blue Light, aspect ratio, Just Scan and
TruMotion have none, since the mode's Reset leaves them alone.

**Reset** (under the settings, and at the end of the TV app's tab) does what
the Reset in LG's own Picture menu does: every setting of the picture mode on
screen, for the input on screen, goes back to LG's defaults, and the mode is
no longer marked as adjusted. Other inputs and picture modes, and the per-app
settings, stay as they are. The web dashboard asks first, and the TV app asks
for OK a second time. It cannot be undone; **Export JSON** beforehand keeps a
record of the values. A mode locked by an ISF calibration is not reset here,
as LG's menu asks for the calibrator's PIN first.

## Export current settings

On the web dashboard, **Export JSON** downloads the picture settings for what is on screen now, as the TV reports them, including aspect ratio, Just Scan and TruMotion for that app or input. Nothing on the TV changes. The file is for keeping or comparing; it cannot be loaded back.

## What each TV shows

Which settings appear, the choices each offers and each slider's range come
from the TV itself, so a TV shows what its own menu has: Local Dimming only on
an LCD, Dynamic Tone Mapping only for HDR video, Video Range only on an HDMI
input. A setting LG greys out, such as Gamma in Filmmaker Mode, is greyed out
here too and cannot be changed. Aspect ratio, Just Scan and TruMotion are kept
for each app and input, and show while video is on screen.

Hidden settings and choices LG marks inactive cannot be written. If a change
is refused, the web tab restores the value read from the TV.

White balance has LG's **Method** where the TV offers one: 2 points uses the
gain and offset, and a multipoint method (10 or 22 points on a C2, 20 on a B8)
adds a table on the web dashboard with red, green, blue and luminance at each
signal level. In HDR, LG offers 10 or 22 points by code value instead, and
the table names each point by its code value, as LG's menu does. Only the
points of the method chosen are shown, as in LG's menu.
The gain and offset stay, since they still change the picture with a
multipoint method on. The TV app has the method but not the table.

**Reset white balance**, at the end of the White balance section on the web
dashboard, puts the method, gain, offset and every point of the picture mode on
screen back to LG's defaults, as Reset in LG's White Balance menu does. It asks
first, and leaves other inputs and picture modes alone.

On TVs that have them, **AI** has LG's AI Picture, AI Brightness and AI Genre
Selection. They are not part of a picture mode, so a picture profile does not
carry them. LG greys out AI Picture and AI Genre Selection in some modes, such
as Game.

Colour management follows LG's **Colour adjustment** where the TV has one, as
a C2 does: it heads the section, and the colours are greyed out until it is set
to **User Selection**. On a TV without it, such as a B8, colour management
stands on its own. In the game picture modes the colours are greyed out, since
Game mode ignores them.

Screen Off in the energy saving step is not offered, as it blanks the screen.
Some TVs, such as those sold in Europe, ask on screen to confirm any other step
but Auto, and go back to Auto if it is cancelled there.
While Gallery is on screen the picture is locked.

## On the TV

In the TV app, OK on a slider starts adjusting it, with a bar under its value,
as in LG's menu. Left and Right change it by one, faster while held; Up and
Down jump a tenth of its range; OK or Back finish. The TV takes each value as
it changes. Outside a slider, Left and Right switch tabs as everywhere else in
the app. OK cycles a choice or switches a setting.
Moving to another slider while a change is still being saved keeps both
adjustments; a refused change does not discard another row's pending value.
