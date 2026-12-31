# Remote

Choose what the remote's buttons do, and how the Magic Remote's pointer behaves.

## Remote keys

On **Buttons**, choose **Identify a button** and press it on the remote. **Configure this button** opens its assignments where available. A press can still trigger an action on the TV.

Select a button on the diagram to see its actions. A green dot marks a changed button. The groups below list all available buttons, including those outside the diagram.

Click a button's **Press** or **Hold** row and pick what it should do. The change works straight away and stays after a restart.

![Remote keys: the changed buttons first, each showing what a press and a hold do, then the other groups folded](../screenshots/apps-remote-keys.png)

* **Default** gives a button back to LG.
* **Reset all buttons** does that for every button.
* Home, Back, volume, mute and power can't be changed. On webOS 4 the MR18’s **STB Power** button is available only without a configured set-top box. On the MR18, **List** beside 0 and **Guide** below the wheel have separate assignments.

When Glasshouse recognises a single [remote model](../development/remotes.md), the diagram follows its shape. Shortcut labels and positions can vary by country. If the model is unknown or several remotes are in use, a generic diagram appears.

![Magic Remote layouts for MR18, MR19, MR20, MR22N, MR24N, MR25GA and the Russian MR26GA](../screenshots/remote-models.png)

Changed keys are grouped at the top of the list, under **Changed**, which can be folded away.

### Remote layout

If the drawing doesn't match the remote, open **Remote layout** and select a button. **Edit button label** changes its name. **Change button position** asks for a press and shows the proposed swap. A dashed outline marks moved buttons. Return to **Buttons** to change what a press or hold does.

On supported Magic Remotes, **Add a missing button** learns an extra button the TV ignores. If the button is already available, choose **Configure this button** instead. Removing an extra button also removes its assignments.

After correcting the drawing, **Preview report** shows the details that can be shared on GitHub to help other owners. Opening the GitHub form sends the details to GitHub. Only submitting the form publishes them.

### Press and hold {#hold}

On webOS 4 to 10, most buttons can do one thing when pressed and another when held. Where available, **Full remote keys (webOS 11)** enables holds on the other buttons the TV offers too.

With a hold set, the press acts when you let go, so it can feel slightly slower. Buttons without one are as fast as before. Setting a hold replaces LG's own, such as holding Settings to open LG's Settings.

Set Press or Hold to **Home Assistant** to send the button to an automation. A hold sends a start event, then a stop when released. This choice needs MQTT and is available on webOS 4 to 10, and on webOS 11 when **Full remote keys (webOS 11)** is enabled under **Server → Advanced → Experimental features** (off by default).

### What a key can do {#available-actions}

| Choice | What it does |
| :----- | :----------- |
| **An app, an HDMI input or Live TV** | Opens it |
| **Glasshouse** | Opens Glasshouse Home, the [IPTV guide](iptv/guide.md), [Programme info](iptv/watching.md#buttons), [Glasshouse Bar](launchers.md#glasshouse-bar), the [Home Assistant bar](../HOME-ASSISTANT.md#home-assistant-control-bar), the [input bar](inputs.md#glasshouse-input-bar) or the dashboard |
| **[App switcher](#app-switcher)** | Shows recent apps and inputs |
| **Add-ons** | Opens an installed [add-on](addons.md) |
| **Home** | Opens the home screen you use |
| **Screen off** | Turns the picture off and leaves the sound on |
| **Power off** | Puts the TV in standby |
| **Brightness up / down** | Changes the [panel brightness](#brightness-keys) |
| **Sound output** | Moves to the [next output](#sound-output-key) |
| **Ambient light** | Turns [PicCap](../piccap.md) on or off |
| **Buttons** | Acts as another button: arrows, OK, play and pause, volume or colours |
| **Home Assistant** | Sends press, hold start and hold stop events to your [automations](../HOME-ASSISTANT-REMOTE-BUTTONS.md) |
| **Home Assistant voice** | Hold and speak to [ask Home Assistant](../HOME-ASSISTANT.md#home-assistant-voice) |
| **Input switcher** | Opens LG's quick input picker, where the TV has one |
| **LG signal info (VRR, HDMI)** | Shows the HDMI signal details, on webOS 4 to 10 |
| **Screenshot** | Saves a [picture of the screen](tools.md#screenshots) |
| **Nothing** | Does nothing |

You see only the choices your TV and that button can use. webOS 11 has [fewer](#webos-11).

### App switcher

Shows your recent apps and inputs over the picture, whichever launcher you use. Press the button again to step along, and **OK** to open. **Back**, or a click outside it, closes it.

![App switcher with sample previews and an Apple TV input](../screenshots/app-switcher.png)

Press **Down**, then **OK**, to close an app marked **×**. Press **Up**, then **OK**, to close them all.

### Number keys

* **Hold** is LG's Quick Access: it opens an app or input.
* **Press** can be changed too. That number then no longer types itself, so you can't use it for channels or PINs.
* **Use number keys for navigation** turns 2, 4, 6 and 8 into arrows and 5 into OK.

### Brightness keys

Set one button to **Brightness up** and another to **Brightness down**. They change the panel's brightness for the current picture mode. **Brightness key settings** has the size of each step and the look of the level bar.

### Sound output key

Tick the outputs to go through under **Sound output key settings**. Each press moves to the next. The TV can take a few seconds to switch.

![Choosing the outputs a button goes through](../screenshots/remote-sound-output.png)

### Which buttons are listed

You see the buttons on your own remotes, under the names printed on them. Switch off **Display only buttons for your remote** to see the others.

Some TVs also offer MR24 buttons their firmware drops. Wake the Magic Remote if these [shortcuts](../development/details/remote.md#mr24-buttons-dropped-by-firmware) are missing.

??? note "About particular buttons"

    * **Channel up and down:** once changed, they no longer change the channel anywhere, Live TV included.
    * **Microphone:** once changed, LG's voice control no longer opens from it.
    * **Text** and **T.Opt** do nothing outside Live TV, so they are good ones to change.
    * **TV (LG Channels)**, under **Streaming buttons**, is a different button from **TV** under **Menu keys**.
    * **Previous channel** is on universal remotes. Left on **Default**, it goes back a channel in Live TV and Glasshouse IPTV.
    * **… (More actions)** is the button with three dots.
    * **List / Guide** is one button on the MR21N remote: a press is List, and a hold is Guide.
    * **Guide only in Glasshouse IPTV** changes the Guide button in the Glasshouse IPTV app, and nowhere else.

### Keyboard keys (F1 to F12) {#keyboard-keys}

With a USB keyboard plugged into the TV, its F1 to F12 keys can be changed too, on webOS 4 to 10. A key left on **Default** keeps what LG gave it, such as F5 for quick settings.

> [!WARNING]
> If [LG Input Hook](https://repo.webosbrew.org/apps/org.webosbrew.inputhook/) is installed, it takes the streaming buttons first and Glasshouse can't change them. Uninstall it and restart the TV.

## Pointer

Set the Magic Remote's **Pointer speed** and **Pointer size**, where your TV has them.

## webOS 2

On webOS 2, the Magic Remote's buttons can be changed where Glasshouse was installed from the Homebrew Channel. A standard remote's buttons stay as LG has them.

| | |
| :-- | :-- |
| **Buttons** | Guide, List, Input, Settings, Info, Help, 123, the microphone, the channel keys, the colour buttons, Text, T.Opt and AD |
| **What they can do** | Open an app, an input, an add-on or one of the bars, turn the screen off, change the brightness, or do nothing |

* There is no **Hold** row.
* The buttons work while Glasshouse is running. Three quick presses of Home give them all back to LG for 30 seconds.
* The bars open within a second or two, one at a time.

## webOS 11

Where Glasshouse ships its native key filter library (`libglasshouse-keys.so`) and **Full remote keys (webOS 11)** is switched on under **Server → Advanced → Experimental features**, webOS 11 (LG's webOS 26) supports the full Remote tab—streaming buttons, Guide, Input, Settings, channel and colour buttons, number keys, F1–F12, bars, actions (including Home Assistant press and hold when MQTT is configured), and media keys—with no compositor restart and no firmware patches. It is off by default and fails open if Glasshouse stops or hangs.

With Full remote keys enabled, **Programme info** appears only for buttons the TV can pass back to LG outside Glasshouse Home and IPTV. Try **Info** or a colour button.

Without that library, or while the experimental switch is off, LG allows less on webOS 11:

| Button | What you can do |
| :-- | :-- |
| **Streaming buttons, Apps, Guide, Home Hub, AI, Alexa** | Open an app, input or add-on. Some of them can do more, such as Screen off or Screenshot. |
| **?** | The same, with a press and a hold |
| **Colour buttons** | Open an app or input, or take a screenshot. The app on screen still gets the press. |
| **Input, Channel up and down** | On some TVs only |
| **Search, Info, Home, 123** | Can't be changed |

* Changing **AI** turns off LG's voice assistant, and changing **Alexa** turns off Alexa, until you set them back.
* While Live TV or an HDMI input is on, **Guide** usually opens the TV's own guide.
* Setting **Guide**, **Input** or a channel button restarts the TV's screen, which takes about 35 seconds. This happens again each time the TV starts. If a video is playing, it waits until you leave the app.
* **Home Assistant** mappings are not offered on this fallback path; enable **Full remote keys (webOS 11)** to use them.

[webOS 11 remote keys in detail](../IMPLEMENTATION.md#webos-11-remote-keys-in-detail) covers each button and TV.
