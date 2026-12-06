# Picture

The Picture tab gathers LG's picture settings in one place, grouped as LG's own
Picture menu groups them: brightness, colour, clarity, motion and aspect ratio,
with white balance and colour management folded below. The TV app has the same
tab.

Each TV shows only what its own menu offers: a setting the TV does not
describe, or hides, is left out, and one it greys out for the picture mode or
what is on screen is greyed out here too. A TV that describes none of its
picture settings, as some older webOS versions may, has no Picture tab.

![Picture settings on a G3 in the web dashboard](../screenshots/picture-g3-desktop.png)

## The picture on screen

LG keeps a picture mode, and every adjustment to it, for each input. The tab
shows and changes the settings of the picture on screen: its mode heads the
tab, with the input and dynamic range they belong to, such as HDMI 4 in SDR,
or apps in Dolby Vision. Switching input or mode with the remote changes what
the tab shows within a few seconds.

Under the mode header, the web dashboard shows:

* **Mode fingerprint**: four summary pills (**Accuracy**, **Brightness**, **Motion**, and **Latency path**) calculated from the live settings and hardware state, plus a **Range mismatch** warning when an active HDMI source sends Full RGB into a Limited Video range (or the reverse).
* **Incoming signal, scaling & motion, and latency path**: three pipeline cards combining HDMI InfoFrames, scaler windows (`1:1 Native` vs scaled) where reported, panel refresh rate, MEMC interpolation state, and hardware low-delay bypass flags (`VPQ_LOW_DELAY_MODE` / ALLM) with the specific settings adding processing or frame buffering.
* **Picture pipeline**: five interactive stages (**Scale and crop**, **Clarity and NR**, **Tone and contrast**, **Colour and white balance**, **Motion (FRC)**). Selecting any stage explains in plain language what those active settings are changing and whether they add latency.
* **Hardware engine**: a collapsible inspector at the bottom of the tab (shown when the TV's video driver exposes live `/proc/lgtv-driver` or `/proc/lg/hdmi20` data) displaying active hardware flags, silicon picture registers, white-balance RGB gain bars, film cadence detection, HDMI mastering metadata, and Pixel Shift / CPC state.

A change marks the mode as adjusted, as LG's menu does, so LG's own **Reset**
puts it back.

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

![Picture settings in the G3's TV app, with Contrast selected](../screenshots/picture-g3-tv.png)
