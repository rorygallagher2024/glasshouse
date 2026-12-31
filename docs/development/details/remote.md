---
search:
  exclude: true
---

# Remote in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Remote](../../dashboard/remote.md).

## Overview

The **Remote** tab, `/?tab=remote`, sets what the remote's buttons do, and the Magic Remote's pointer. It has two parts:

* **Remote keys:** what the buttons do, both the number keys and the others, such as the streaming buttons, the color keys and the channel keys.
* **Pointer:** the Magic Remote pointer's speed and size.

The tab is left out on a TV that has neither buttons to set nor Quick Access.

## Remote keys

Each button is a box showing what it does now, with a row for a **Press** and one for a **Hold**, grouped and in order from the top of the remote: **Number keys**, **Channel keys**, **Voice assistant buttons**, **Menu keys**, **Streaming buttons**, **Color keys** and **Other keys**. Buttons that have been changed come first, under **Changed**, with the other groups folded; with nothing changed, every group is open. One you change stays where it is until the tab is next opened. Choose a row to see its choices underneath, and type in the search box to find one. A change applies straight away, on every screen, and lasts across restarts.

Home, Back, volume, mute and power cannot be changed.

**Reset all buttons**, at the end of the section, puts every button back to **Default** at once, pressed and held. It shows once something has been changed.

### Press and hold {#hold}

On webOS 4 to 10, most buttons can do one thing when pressed and another when held for just over half a second. A hold can open anything a press can, or act as another button. Set the hold back to **Default** (or **None**, where the press has been changed) to take it away.

**With a hold set, a short press acts when you let go of the button** instead of as it goes down, because the TV cannot know sooner that it is not a hold. It can feel slightly slower. Buttons with no hold set work as fast as before.

* A press left on **Default** still does what LG has it do, such as opening Netflix. LG's own hold, where a button has one, is replaced: holding Settings opens LG's Settings, and on some remotes holding Guide opens LG's guide, until you choose something else.
* A remote with **List** printed on the button and Guide beside it (MR21N) has one box for it, **List / Guide**: Press is a short press and Hold a long one.
* **Brightness**, **Volume**, **Up**, **Down**, **Left**, **Right**, **Home Assistant voice** and **Screenshot** can only be set to a press. **Home Assistant** is press-only on webOS 4 to 10; with **Full remote keys (webOS 11)** enabled, it can also be set to a hold on webOS 11. A button pressed for a press-only action has no Hold row. Nor does the microphone while LG has it, as LG listens while it is held.

Without **Full remote keys (webOS 11)**, only the number keys and the **?** button have a Hold row on webOS 11. With that experimental option enabled, the native key filter supports holds for the other offered keys too.

### Number keys

Each number has two settings as well: what a **Press** does, and what a **Hold** does.

**Hold** is LG's Quick Access. Holding a number from 1 to 9 opens an app, an HDMI input or Live TV, and holding 0 shows the list on the TV. A change applies straight away, and the TV's own Quick Access list shows it too.

* **Default** puts the hold back as it was before Glasshouse changed it.
* **None** makes the hold open nothing, including one LG set itself, such as its help on 9.
* **App not installed** shows for a number LG set for an app that is not on the TV, as it does for some regions' channel apps.
* A number set to a live TV channel on the TV shows the channel. It can be changed here, but not set to another channel.

**Press** can be set like any other button. The number then no longer types itself, in Live TV or when entering a PIN, and no longer opens its Quick Access choice when held: its Hold row sets [a hold of its own](#hold) instead. **Default** brings both back. Press shows only where the TV's software lets Glasshouse change the number keys.

**Use number keys for navigation** makes **2** Up, **4** Left, **5** OK, **6** Right and **8** Down. If any of them already has a job, the switch lists those choices and asks before taking over. Turn it off to bring back the previous presses and holds, including Quick Access. To set an arrow on just one number, choose **Press** and find it beside **OK** under **Buttons**.

### What a key can do {#available-actions}

| Choice | What it does |
| :----- | :----------- |
| **Default** | What the button does on a TV without Glasshouse. |
| **Nothing** | The button does nothing. |
| **An app, an HDMI input or Live TV** | Opens it. |
| **Glasshouse** | Opens one of Glasshouse's own: Glasshouse Home, the [Glasshouse IPTV guide](../../dashboard/iptv/guide.md), **Programme info**, [Glasshouse Bar](../../dashboard/launchers.md#glasshouse-bar), the [Home Assistant control bar](../../HOME-ASSISTANT.md#home-assistant-control-bar), the [input bar](../../dashboard/inputs.md#glasshouse-input-bar) or the dashboard. |
| **[App switcher](#app-switcher)** | Shows recent apps and inputs over the picture. |
| **Add-ons** | Opens an installed [add-on](../../dashboard/addons.md), or one of the ways it can be opened, such as a compact view. A button set to an add-on that has since been removed, or revoked, shows **Default** and does what it does by default; it opens the add-on again should it be installed again. |
| **Home** | Opens Glasshouse Home where it has taken LG's Home's place, and LG's Home otherwise. |
| **Screen off** | Turns the picture off while the sound plays on. Any button turns it back on. |
| **LG signal info (VRR, HDMI)** | Opens LG's hidden signal info overlay, which LG shows when Green is pressed 7 times: the HDMI signal and VRR details. Another press moves it to the next corner. It shows only while an HDMI input is in front. Offered on webOS 4 to 10, where Glasshouse's key filter runs, and not on webOS 11. The Control tab has the same as buttons. |
| **Brightness up** / **Brightness down** | Steps the panel brightness, and shows a level bar. See [Brightness keys](#brightness-keys). |
| **Sound output** | Moves the sound to the next of the outputs you choose, and names it on the TV. See [Sound output key](#sound-output-key). |
| **Power off** | Puts the TV in standby when the button is let go. On a Magic Remote's radio buttons, this turns one TV off without the infrared reaching another beside it. |
| **Ambient light** | Turns [PicCap](../../piccap.md)'s capture on or off. Offered where PicCap is installed. |
| **Buttons** | Acts as **Up**, **Down**, **Left**, **Right** or **OK**, or sends **Play**, **Pause**, **Play / Pause**, **Stop**, **Rewind**, **Fast forward**, **Volume up**, **Volume down**, **Mute**, or **Red**, **Green**, **Yellow** or **Blue**. **Play / Pause** sends whichever the TV's own player is not already doing: pause while it plays, play while it is paused. With nothing playing it sends play, except on an HDMI input, where it sends **OK** so the device (such as an Apple TV) gets it over HDMI-CEC. Arrows and volume repeat while held. Volume works a soundbar on HDMI ARC. |
| **Home Assistant** | Does nothing on the TV, and leaves the button to your [Home Assistant automations](../../HOME-ASSISTANT-REMOTE-BUTTONS.md). |
| **Home Assistant voice** | Hold the button and speak to ask Home Assistant's Assist, with its answer shown at the top of the screen. See [Home Assistant voice](../../HOME-ASSISTANT.md#home-assistant-voice). Offered where Home Assistant is connected and the TV can read the remote's microphone. |
| **Input switcher** | Opens LG's quick input picker, where the TV has one (such as a C5 on webOS 11). |
| **Screenshot** | Saves a picture of the screen in the chosen mode and size. Offered once screenshots are switched on in [Tools](../../dashboard/tools.md#screenshots), for keys whose press Glasshouse can read from the remote. [webOS 11](#webos-11) offers it on fewer. A press on a recognized IR or Magic Remote takes one while the server runs, and the TV shows a notice. |

**Programme info** is offered with the Glasshouse IPTV guide, including on [webOS 11](#webos-11) with Full remote keys enabled. The native filter can return only key codes up to 511 to LG outside Glasshouse Home and IPTV. It leaves other buttons assigned to Programme info with LG and keeps the saved setting on disk. During live playback it shows the current programme’s description in the playback banner, and a second press hides the banner. Without a description the ordinary banner shows. In the guide it opens the details of the focused programme. The action works while Glasshouse Home or Glasshouse IPTV is in front.

Home Assistant hears the streaming buttons, the color keys, the microphone and Google Assistant as [remote button events](../../HOME-ASSISTANT-REMOTE-BUTTONS.md) whatever they are set to, while MQTT is on.

On webOS 11 fewer choices are offered without the native key filter: see [webOS 11](#webos-11).

On TVs with the JavaScript key filter, select **Guide only in Glasshouse IPTV** for the Guide button to open the guide inside the standalone IPTV app. Everywhere else, LG handles the button as usual. This option is unavailable on TVs with native key handling, including webOS 11.

### App switcher

On supported TVs with webOS 4 to 10, choose a button under **Remote keys**, then **Glasshouse → App switcher**. It works with any launcher, including Minimal, Meridian, Prism 3D and Solstice. If the TV lists **Recent**, it can be assigned like any other button. This leaves **Home** and **Back** alone. The most recent available destination is selected first. Press the same button again to step through the strip, use **Left** and **Right**, or turn the wheel. **OK** opens the selection. **Back** dismisses the strip.

For an app marked **×**, press **Down** to select **Close** and **OK** to confirm, or click **×** with the pointer. Press **Up** from the cards and **OK** for **Close all**. This closes only apps marked **×** in the strip. **Back** cancels the selection. Inputs and the app on screen cannot be closed here.

Previews use the last picture webOS saved. An icon or initial takes its place when there is no picture. Apps hidden from Home or Recent apps and hidden inputs are omitted. The button offers apps and inputs; the IPTV channel card is only on [Glasshouse Home](home.md#recent-apps-back-button).

### Which buttons are listed

The tab lists the buttons the TV's software knows, which can be more than your remote has: a Magic Remote has no color or Guide keys, and some standard remotes have no streaming buttons. Setting a button your remote lacks does nothing and does no harm.

On some standard remotes a **TV** button sits with the streaming buttons and opens LG Channels, or LG's store where LG Channels is not installed. That one is **TV (LG Channels)** under **Streaming buttons**. **TV** under **Menu keys** is a different button.

* **Display only buttons for your remote** (on by default) hides the buttons none of your remotes have. It shows where every remote paired with the TV, or used in the last 30 days, is one Glasshouse knows fully ([Remotes](../remotes.md)). Off, those buttons come back under **Buttons on other remotes**. A button you have changed always shows.
* **Buttons on remotes sold elsewhere** holds buttons only sold on remotes in other countries, such as Hulu in the US or BBC iPlayer in the UK. With **Display only buttons for your remote** on, any of them that none of your remotes have are hidden too, and come back there when switched off.
* A button goes by the name printed on your remote: with an MR25GA, the microphone key is listed as **AI**.
* Where none of your remotes has number keys and **Display only buttons for your remote** is on, only the numbers you have set are shown.
* **… (More actions)** is the button with three dots, which opens LG's on-screen remote.

### Brightness keys

**Brightness up** and **Brightness down** change the OLED Light (or Backlight on an LCD) for the current picture mode and input, by the **Brightness step**: 10 out of 100 unless changed, from 5 to 25. Holding the button repeats. Set one button to each.

Each press shows the level in Glasshouse's own bar. **Level bar style** chooses its look: vertical at the right edge like the TV's volume bar, horizontal low on the screen, or **No bar**. The horizontal bar is in the **Colour** set on the [Appearance tab](../../dashboard/appearance.md). Both settings are under **Brightness key settings**, below the buttons, once one is set to Brightness.

On Glasshouse Home, a channel key set to Brightness steps the [Home Assistant tile](../../dashboard/home/index.md) in focus instead, where that tile can step.

### Sound output key

Tick the outputs to use under **Sound output key settings**, below the buttons, once a button is set to **Sound output**. Each press moves to the next one ticked, in the order shown. The TV can take a few seconds to move the sound. Press again meanwhile to go further along.

With a [Preferred sound output](../../dashboard/audio.md) set, the output you choose with the button stays until the TV changes it or is switched off.

### Channel keys

**Channel up** and **Channel down** can be changed on webOS 4 to 10, and on some webOS 11 TVs. While set, the key no longer changes the channel anywhere, Live TV included; **Default** brings that back.

### Microphone and other buttons

* **Microphone:** set to anything else, it no longer starts voice control, for a press or a hold. Set to **Home Assistant voice**, holding it asks Home Assistant instead; the **Voice** switch on the Home Assistant tab sets this too.
* **?**, **123** (three dots on some remotes) and **Home Hub** on MR25 remotes can be changed where the TV's software names them, as on webOS 10. Once the press is changed, LG's own hold goes too, and you can set another.
* **STB Power** on the MR18 with webOS 4 supports a single press when LG has no set-top box profile. Glasshouse closes the matching setup prompt before running the action. The prompt may flash briefly. Configuring a box hides the button and suspends the assignment.

  ![MR18 STB Power assigned to a full-screen screenshot](../../screenshots/remote-stb.png)

* **Text**, **T.Opt**, **Live Zoom** and **AD**, on remotes sold with a TV tuner such as the MR18, can be changed on webOS 4 to 10. Text and T.Opt are teletext's: outside Live TV, LG only says "This function is not available" for them, so they are good buttons to give a job. The **123** button can be changed on webOS 4 too.
* **Previous channel**, on universal remotes, can be changed on webOS 4 to 10. Left on **Default**, it goes back a channel in Live TV and in Glasshouse IPTV. No LG Magic Remote has it, so it is among the other remotes' buttons.

### Keyboard keys (F1 to F12) {#keyboard-keys}

With a USB keyboard plugged into the TV, its **F1** to **F12** keys can be set like a remote's buttons, under **Keyboard keys (F1 to F12)** at the end of **Remote keys**. The section is folded until a key in it is set. On a full-size keyboard these are the top row's own keys; on a compact one whose top row sends media keys, hold **Fn** with them.

**Default** leaves a key to the TV, so F5 still opens quick settings. Set to an app, an input, nothing or an action, the key does that instead, including on F2, F4, F5, F7 and F10 to F12, which LG otherwise uses for the inputs panel, Home, quick settings, LG Channels, mute and the volume.

Ctrl with an F-key can't be set: the TV acts on it before Glasshouse sees it. The section appears where Glasshouse can take these keys, webOS 4 to 10.

### How it works

Glasshouse puts its own filter first in the TV's key handling, so a button it has changed never reaches the app on screen: a color key set here no longer works teletext on Live TV, for example. The filter works from the moment the TV starts, before Glasshouse itself. Setting every button back to **Default**, or running `tvwebctl restore-keys` on the TV, takes the filter out. See [Remote keys through the compositor's filter chain](../../IMPLEMENTATION.md#remote-keys-through-the-compositors-filter-chain).

> [!WARNING]
> **LG Input Hook:** if [LG Input Hook](https://repo.webosbrew.org/apps/org.webosbrew.inputhook/) is installed from the Homebrew Channel, it takes the streaming buttons first, and Glasshouse cannot change them. Uninstall it and restart the TV.

### Test and learn the layout

**Buttons** opens by default. **Remote layout** uses the same diagram, with editing controls in place of assignments. Each confirmed edit is saved immediately. **Identify a button** works in either view. It flashes the detected key and shows its name, including for buttons outside the diagram. Digits appear only as **a number**.

The dashboard waits for one press at a time. Each request lasts up to 20 seconds. Identification ends after a minute without a press, on **Done** or when leaving Remote. While listening, the raw radio reader pauses its shortcuts. Ordinary TV actions and other assignments can still run.

Moving a recognised button changes its position and leaves its action alone. **Restore original button** clears the correction and any learned code for that position. **Restore original layout** also removes extra buttons and their assignments. It keeps regular assignments. Only one layout is saved. A different model cannot overwrite it without an explicit reset.

**Preview report** and **Copy details** include the remote model, corrected labels, positions, learned codes, firmware, TV model, webOS version and country where known. They exclude action assignments. Check custom labels before sharing.

**Add a missing button** requires a single visible Magic Remote radio device and a known firmware version. A recognised button keeps its own assignment. STB Power cannot become a radio shortcut, even when its usual action is unavailable. Hold an unrecognised button briefly to give it the first free slot from **Extra button 1** to **Extra button 4**. Under **Buttons**, its press and hold appear in **Other keys**. Home Assistant receives the stable ID (`custom1` through `custom4`). Settings backups include codes, labels and assignments.

After a firmware change, learned codes remain inactive. Learning the same extra code again restores its slot and assignments without activating the other codes. If a code has changed, remove the old slot and assign the new button again.

### MR24 buttons dropped by firmware

These codes were measured on one replacement remote reporting as LGE MR24 on a CX. Original and regional variants may differ.

On webOS 4–10, Disney+, LG Channels, Rakuten TV and Alexa can appear when Glasshouse finds an **LGE MR24** and the TV's firmware drops the respective button. A button already delivered by LG uses the usual mapping. A paired MR24 keeps its rows while asleep regardless of the TV's country. Saved assignments also stay editable if the remote is absent.

The server reads the confirmed buttons while an action is assigned. A short press acts on release and a hold acts once after 600 ms. Brief taps can be ignored to avoid triggering a shortcut when the pointer wakes. **Default** clears the assignment. The Buttons and Home Assistant voice choices are unavailable for these shortcuts. Brightness changes one step per press.

## Pointer

**Pointer speed** (Slow, Normal or Fast) and **Pointer size** (Small, Medium or Large) are the two settings in LG's own Pointer options menu, changed here the same way. A change applies at once and lasts across restarts. A setting the TV does not have, or keeps but does not show in its own menu, is left out, and so is the section when neither is there.

## webOS 2

webOS 2 has no remote key filters. `bin/homerelay`, which takes Home for Glasshouse there, holds back the other buttons that were changed and reports them, and the server does what each was set to. Tried on a 55EG910V (webOS 2.2.3).

* A button's release always goes where its press went, so none is left held down when the choices change.
* Back, Exit, OK, the arrows, volume, mute, power and the pointer's codes are refused by the program itself.
* Under a screen saver, or with the screen off, a press only brings the picture back.
* An install without the Homebrew Channel package has no such program, so nothing is offered.

## webOS 11

Without **Full remote keys (webOS 11)**, LG keeps the button settings itself and allows less:

* **Can be changed:** the streaming buttons, Apps, Guide, Home Hub (MR25 remotes), AI, Alexa and **?** (press and hold separately). On some TVs also **Input**, **Channel up** and **Channel down**. Search, Info, Home and 123 cannot.
* **Choices:** mostly opening an app or an input. **Screen off**, **Brightness**, **Sound output**, **Ambient light**, and **Red** / **Green** / **Yellow** / **Blue** are offered on AI, Alexa, Home Hub, most streaming buttons and, where they can be changed, the channel keys. So is **Screenshot**, once screenshots are switched on in [Tools](../../dashboard/tools.md#screenshots), and on the color keys too. **Nothing** shows LG's "This function is not supported" notice. **OK**, the media buttons, **Power off** and **Home Assistant** are not offered on this fallback path.
* **Add-ons** can be opened from any of these buttons. **Guide**, **Home Hub**, **Input** and **?** open an add-on itself but not one of its other ways to open, and **Input** only one with a short name.
* **Screenshot** on a streaming button can have LG's "This function is not supported" notice in the picture, unless it is set to **Video only**. AI, Home Hub and the color keys show no such notice.
* **Color keys** can open an app, an input or the input switcher, or take a screenshot, while Glasshouse runs. The key still reaches the app on screen too, so **Nothing** is not offered.
* **Guide** works on Home and in apps. While Live TV or an HDMI input is on screen, the TV opens its own guide instead, except on one known TV build when the key opens the Glasshouse IPTV guide.
* **Guide**, **Input** and the **channel keys** need a small change to LG's key handling on the TVs Glasshouse knows. Setting one restarts the TV's screen once, about 35 seconds, and again each time the TV starts. An HDMI input that was on screen is opened again if the restart took its picture away. If Live TV is on screen, the restart waits until you leave Live TV so audio playback is not interrupted.
* **AI:** changing it turns off LG's voice assistant until it is set back to **Default**.
* **Alexa:** changing it stops Alexa opening. Where Alexa has a tile on LG's Home, the tile goes too, and comes back when the button is set back to **Default**. Some TVs refuse; the button is then no longer offered.
* **AI**, **Alexa** and **Home Hub** can also open the [input bar](../../dashboard/inputs.md#glasshouse-input-bar), on any webOS 11 TV.

With the experimental native key filter enabled, webOS 11 offers the full set of Remote tab choices, including **Home Assistant** press and hold when MQTT is connected. The option is off by default; see the [Remote tab](../../dashboard/remote.md#webos-11).

The details for each button and TV are in [webOS 11 remote keys in detail](../../IMPLEMENTATION.md#webos-11-remote-keys-in-detail).
