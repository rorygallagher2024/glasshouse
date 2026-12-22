# Remote

The **Remote** tab, `/?tab=remote`, sets what the remote's buttons do, and the Magic Remote's pointer. It has three parts:

* **Quick Access:** what holding a number key opens.
* **Remote keys:** what the other buttons do, such as the streaming buttons, the color keys and the channel keys.
* **Pointer:** the Magic Remote pointer's speed and size.

The tab is left out on a TV that has neither.

## Quick Access

![Quick Access, number keys 1 to 9, each with what it opens](../screenshots/apps-quick-access.png)

Holding a number key from 1 to 9 opens what it is set to: an app, an HDMI input or Live TV. Holding 0 shows the list on the TV. The keys are laid out like the remote's number pad; choose one to see its choices. A change applies straight away, and the TV's own Quick Access list shows it too.

* **Default** puts the key back as it was before Glasshouse changed it.
* **None** makes the key open nothing, including one LG set itself, such as its help on 9.
* **App not installed** shows for a key LG set for an app that is not on the TV, as it does for some regions' channel apps.
* A key set to a live TV channel on the TV shows the channel. It can be changed here, but not set to another channel.

## Remote keys

![Remote keys as tiles in streaming buttons, voice assistant buttons, color keys and other keys, each showing what the key does, with buttons on remotes sold elsewhere folded at the end](../screenshots/apps-remote-keys.png)

Each button is a tile showing what it does now, grouped as **Streaming buttons**, **Voice assistant buttons**, **Channel keys**, **Color keys** and **Other keys**. Choose a tile to see its choices beneath the row. A change applies straight away, on every screen, and lasts across restarts.

Home, Back, volume, mute and power cannot be changed.

### What a key can do {#available-actions}

| Choice | What it does |
| :----- | :----------- |
| **Default** | What the button does on a TV without Glasshouse. |
| **Nothing** | The button does nothing. |
| **An app, an HDMI input or Live TV** | Opens it. |
| **Glasshouse** | Opens one of Glasshouse's own: Glasshouse Home, the [Glasshouse IPTV guide](iptv.md#electronic-programme-guide-epg), [Glasshouse Bar](launchers.md#glasshouse-bar), the [Home Assistant control bar](../HOME-ASSISTANT.md#home-assistant-control-bar), the [input bar](inputs.md#glasshouse-input-bar) or the dashboard. |
| **[App switcher](#app-switcher)** | Shows recent apps and inputs over the picture. |
| **Add-ons** | Opens an installed [add-on](addons.md), or one of the ways it can be opened, such as a compact view. A button set to an add-on that has since been removed, or revoked, shows **Default** and does what it does by default; it opens the add-on again should it be installed again. |
| **Home** | Opens Glasshouse Home where it has taken LG's Home's place, and LG's Home otherwise. |
| **Screen off** | Turns the picture off while the sound plays on. Any button turns it back on. |
| **LG signal info (VRR, HDMI)** | Opens LG's hidden signal info overlay, which LG shows when Green is pressed 7 times: the HDMI signal and VRR details. Another press moves it to the next corner. It shows only while an HDMI input is in front. Offered on webOS 4 to 10, where Glasshouse's key filter runs, and not on webOS 11. The Control tab has the same as buttons. |
| **Brightness up** / **Brightness down** | Steps the panel brightness, and shows a level bar. See [Brightness keys](#brightness-keys). |
| **Power off** | Puts the TV in standby when the button is let go. On a Magic Remote's radio buttons, this turns one TV off without the infrared reaching another beside it. |
| **Ambient light** | Turns [PicCap](../piccap.md)'s capture on or off. Offered where PicCap is installed. |
| **Buttons** | Acts as **OK**, or sends **Play**, **Pause**, **Stop**, **Rewind**, **Fast forward**, **Volume up**, **Volume down**, **Mute**, or **Red**, **Green**, **Yellow** or **Blue**. Volume repeats while held, and works a soundbar on HDMI ARC. |
| **Home Assistant** | Does nothing on the TV, and leaves the button to your [Home Assistant automations](../HOME-ASSISTANT-REMOTE-BUTTONS.md). |
| **Home Assistant voice** | Hold the button and speak to ask Home Assistant's Assist, with its answer shown at the top of the screen. See [Home Assistant voice](../HOME-ASSISTANT.md#home-assistant-voice). Offered where Home Assistant is connected and the TV can read the remote's microphone. |
| **Input switcher** | Opens LG's quick input picker, where the TV has one (such as a C5 on webOS 11). |
| **Screenshot** | Saves a picture of the screen in the chosen mode and size. Offered for keys with a known evdev code on TVs that use the compositor key filter, once screenshots are switched on in [Tools](tools.md#screenshots). A press on a recognized IR or Magic Remote takes one while the server runs, and the TV shows a notice. |

Home Assistant hears the streaming buttons, the color keys, the microphone and Google Assistant as [remote button events](../HOME-ASSISTANT-REMOTE-BUTTONS.md) whatever they are set to, while MQTT is on.

On webOS 11 fewer choices are offered: see [webOS 11](#webos-11).

### App switcher

On supported TVs with webOS 4 to 10, choose a button under **Remote keys**, then **Glasshouse → App switcher**. It works with any launcher, including Minimal, Meridian, Prism 3D and Solstice. If the TV lists **Recent**, it can be assigned like any other button. This leaves **Home** and **Back** alone. The most recent available destination is selected first. Press the same button again to step through the strip, use **Left** and **Right**, or turn the wheel. **OK** opens the selection. **Back** dismisses the strip.

![App switcher with sample previews and an Apple TV input](../screenshots/app-switcher.png)

For an app marked **×**, press **Down** to select **Close** and **OK** to confirm, or click **×** with the pointer. Press **Up** from the cards and **OK** for **Close all**. This closes only apps marked **×** in the strip. **Back** cancels the selection. Inputs and the app on screen cannot be closed here.

Previews use the last picture webOS saved. An icon or initial takes its place when there is no picture. Apps hidden from Home or Recent apps and hidden inputs are omitted.

### Which buttons are listed

The tab lists the buttons the TV's software knows, which can be more than your remote has: a Magic Remote has no color or Guide keys, and a standard remote has no streaming buttons. Setting a button your remote lacks does nothing and does no harm.

* **Display only buttons for your remote** (on by default) hides the buttons none of your remotes have. It shows where every remote paired with the TV, or used in the last 30 days, is one Glasshouse knows fully ([Remotes](../development/remotes.md)). Off, those buttons come back under **Buttons on other remotes**. A button you have changed always shows.
* **Buttons on remotes sold elsewhere** holds buttons only sold on remotes in other countries, such as Hulu in the US or BBC iPlayer in the UK.
* A button goes by the name printed on your remote: with an MR25GA, the microphone key is listed as **AI**.
* Where none of your remotes has number keys and **Display only buttons for your remote** is on, **Quick Access** is hidden unless a slot is already set (in which case it starts closed).

### Brightness keys

**Brightness up** and **Brightness down** change the OLED Light (or Backlight on an LCD) for the current picture mode and input, by the **Brightness step**: 10 out of 100 unless changed, from 5 to 25. Holding the button repeats. Set one button to each.

Each press shows the level in Glasshouse's own bar. **Level bar style** chooses its look: vertical at the right edge like the TV's volume bar, horizontal low on the screen, or **No bar**. Both settings are under **Brightness key settings**, at the bottom of the tab, once a button is set to Brightness.

On Glasshouse Home, a channel key set to Brightness steps the [Home Assistant tile](home.md) in focus instead, where that tile can step.

### Sound system volume

With a receiver or soundbar on HDMI ARC or eARC, the TV's own volume bar can keep showing the level the sound system first reported. **Show the sound system's volume**, at the bottom of the tab, shows its real level in the TV's volume bar instead, as it changes, whichever remote changes it. It takes effect only while the TV's sound goes out over ARC, and only where the sound system reports its volume to the TV. Some TVs, among them those on webOS 4 and 5, keep no record of those reports, and there the setting is offered only with a [Sonos soundbar connected](#with-a-sonos-soundbar). Between its reports, the TV's own volume buttons move the level by the sound system's step, which Glasshouse learns, such as half a level on a Denon receiver.

On webOS 11, where Glasshouse cannot draw in the TV's volume bar, the level is shown in a bar of Glasshouse's own at the right edge instead, with a speaker icon that is crossed while the sound system is muted. The TV's own volume bar and mute icon are hidden once the sound system reports its level and a volume button has been pressed, for as long as the sound goes out over ARC, and come back when it no longer does or the setting is switched off. A sound system that never reports its level, or reports it only as the TV comes on, leaves the TV's own bar as it is. A press of another key while the bar is up closes it, and the arrows, **OK** and **Back** are passed on to what is on the screen; other keys are not. Once Glasshouse has learned the sound system's step, after four presses, each press is shown at once rather than when the sound system reports it; while a key is held, the sound system's later reports do not take the bar back, and its last one is shown once the key is let go.

#### With a Sonos soundbar

On a TV that keeps no record of the sound system's reports, connect the soundbar under **Sonos** on the [Audio tab](audio.md#sonos-soundbars) and the setting appears here. Glasshouse then asks the soundbar for its level after each press of a volume button, so the bar follows a moment behind the press. A change made in the Sonos app or on the soundbar shows at the next press. If the soundbar does not answer, the TV's own bar is left as it is. It is not offered on webOS 4, where the bar cannot be drawn. A TV that does keep the record goes on using it, with or without a Sonos connected.

#### On the dashboards

While the setting follows a sound system over ARC, on any webOS, the volume on the dashboards is the sound system's own level rather than the TV's count of its keys, which moves one for each press whatever the sound system moves (a Sonos Beam moves two). It shows once the sound system has reported its level since the server started, with **−** and **+** to step it in place of the slider, which would set the TV's count instead. Home Assistant's volume keeps the TV's count.

### Volume display

**Volume display**, below the sound system setting, changes how the TV's volume looks when you turn it up or down: **LG's own** bar, a **Dial** at the right edge, or a **Slim bar** low on the screen, in the same grey as Glasshouse's brightness bar. LG's mute icon stays as it is. With a sound system's volume shown, it uses the same look. **Dimmer in HDR** draws the dial or slim bar darker while HDR video plays, where white is much brighter; it is on unless you switch it off. Shown only on TVs where it can take the place of LG's volume bar, which the TV is checked for; not on webOS 4 or 11.

### Dim the picture while muted

![Dim the picture while muted, switched on, under Volume display](../screenshots/remote-mute-dim.png)

**Dim the picture while muted**, below Volume display and off by default, darkens the screen when the sound is muted, so commercials take less attention, and brings the brightness back with the sound. It lowers the TV's own panel brightness to 1, so everything on screen dims, LG's menus included, and the dashboards and Home Assistant show the lowered value meanwhile. Set the brightness while it is dimmed and yours is kept. In the TV app it is on the Picture tab.

![The same switch in the TV app, near the end of the Picture tab](../screenshots/picture-mute-dim-tv.png)

### Channel keys

**Channel up** and **Channel down** can be changed on webOS 4 to 10, and on some webOS 11 TVs. While set, the key no longer changes the channel anywhere, Live TV included; **Default** brings that back.

### Microphone and other buttons

* **Microphone:** set to anything else, it no longer starts voice control, for a press or a hold. Set to **Home Assistant voice**, holding it asks Home Assistant instead; the **Voice** switch on the Home Assistant tab sets this too.
* **?**, **123** and **Home Hub** on MR25 remotes can be changed where the TV's software names them, as on webOS 10. Set, a button takes both its press and its hold.
* **Text**, **T.Opt**, **Live Zoom** and **AD**, on remotes sold with a TV tuner such as the MR18, can be changed on webOS 4 to 10. Text and T.Opt are teletext's: outside Live TV, LG only says "This function is not available" for them, so they are good buttons to give a job. The **123** button can be changed on webOS 4 too.

### Number keys

**1** to **9** and **0** can each be set like any other button, under **Number keys**. A number key set here no longer types its number, in Live TV or when entering a PIN, and holding it no longer opens what [Quick Access](#quick-access) sets for it. **Default** brings both back. The group shows only where your remote has number keys.

### Keyboard keys (F1 to F12) {#keyboard-keys}

With a USB keyboard plugged into the TV, its **F1** to **F12** keys can be set like a remote's buttons, under **Keyboard keys (F1 to F12)** at the end of **Remote keys**. The section is folded until a key in it is set. On a full-size keyboard these are the top row's own keys; on a compact one whose top row sends media keys, hold **Fn** with them.

**Default** leaves a key to the TV, so F5 still opens quick settings. Set to an app, an input, nothing or an action, the key does that instead, including on F2, F4, F5, F7 and F10 to F12, which LG otherwise uses for the inputs panel, Home, quick settings, LG Channels, mute and the volume.

Ctrl with an F-key can't be set: the TV acts on it before Glasshouse sees it. The section appears where Glasshouse can take these keys, webOS 4 to 10.

### How it works

Glasshouse puts its own filter first in the TV's key handling, so a button it has changed never reaches the app on screen: a color key set here no longer works teletext on Live TV, for example. The filter works from the moment the TV starts, before Glasshouse itself. Setting every button back to **Default**, or running `tvwebctl restore-keys` on the TV, takes the filter out. See [Remote keys through the compositor's filter chain](../IMPLEMENTATION.md#remote-keys-through-the-compositors-filter-chain).

> [!WARNING]
> **LG Input Hook:** if [LG Input Hook](https://repo.webosbrew.org/apps/org.webosbrew.inputhook/) is installed from the Homebrew Channel, it takes the streaming buttons first, and Glasshouse cannot change them. Uninstall it and restart the TV.

## Pointer

**Pointer speed** (Slow, Normal or Fast) and **Pointer size** (Small, Medium or Large) are the two settings in LG's own Pointer options menu, changed here the same way. A change applies at once and lasts across restarts. A setting the TV does not have, or keeps but does not show in its own menu, is left out, and so is the section when neither is there.

## webOS 11

On webOS 11 (LG's webOS 26), LG keeps the button settings itself, and allows less:

* **Can be changed:** the streaming buttons, Apps, Guide, Home Hub (MR25 remotes), AI, Alexa and **?** (press and hold separately). On some TVs also **Input**, **Channel up** and **Channel down**. Search, Info, Home and 123 cannot.
* **Choices:** mostly opening an app or an input. **Screen off**, **Brightness**, **Ambient light**, and **Red** / **Green** / **Yellow** / **Blue** are offered on Netflix, Prime Video, Home Hub and, where they can be changed, the channel keys. **Nothing** shows LG's "This function is not supported" notice. **OK**, the media buttons, **Power off**, **Home Assistant** and add-ons are not offered.
* **Color keys** can open an app, an input or the input switcher while Glasshouse runs. The key still reaches the app on screen too, so **Nothing** is not offered.
* **Guide** works on Home and in apps. While Live TV or an HDMI input is on screen, the TV opens its own guide instead, except on one known TV build when the key opens the Glasshouse IPTV guide.
* **Guide**, **Input** and the **channel keys** need a small change to LG's key handling on the TVs Glasshouse knows. Setting one restarts the TV's screen once, about 35 seconds, and again each time the TV starts. If Live TV is on screen, the restart waits until you leave Live TV so audio playback is not interrupted.
* **AI:** changing it turns off LG's voice assistant until it is set back to **Default**.
* **Alexa:** changing it stops Alexa opening. Where Alexa has a tile on LG's Home, the tile goes too, and comes back when the button is set back to **Default**. Some TVs refuse; the button is then no longer offered.
* **AI**, **Alexa** and **Home Hub** can also open the [input bar](inputs.md#glasshouse-input-bar), on any webOS 11 TV.

The details for each button and TV are in [webOS 11 remote keys in detail](../IMPLEMENTATION.md#webos-11-remote-keys-in-detail).
