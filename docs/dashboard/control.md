# Control

The **Control** tab, `/?tab=control`, turns the TV into a locally controlled device over the home network, operating directly with webOS without relying on LG's cloud services or mobile applications.

![The Control tab: the remote on the left; sources, volume, the sleep timer, picture, sound, apps and the screen and power buttons on the right](../screenshots/control.png)

## The remote

The tab starts with a remote:

* **Along the top:** power off, **Screen off** (or **Screen on**), and Settings (LG's quick settings). Screen off darkens the panel while the sound goes on; any remote key brings the picture back. In standby the same button is **Power on**, and the rest of the remote is put aside.
* **The ring:** the arrows around **OK**.
* **Around it:** volume up and down with the level between them, **Back**, **Home**, **Mute**, play or pause, rewind and fast forward.
* **Your apps,** in a row to swipe through. The one in front is marked.

Hold an arrow, volume or channel key and it repeats until it is let go, as on the TV's own remote. Each repeat waits for the TV to answer the last, so nothing runs on after the release.

**Buttons**, **Touchpad**, **Keyboard** and **123** along the foot switch what fills the middle. On a small phone, where the words do not all fit, they are icons and only the chosen one is named. In the [Android app](../apps/android.md) **Motion** is there too.

* **Touchpad:** Moves the TV cursor as you drag over its pad; tap the pad or press **Click** to click, and use the mouse wheel or two-finger scroll to scroll. Moving, clicking or scrolling dismisses a Glasshouse screen saver. A WebSocket opens only while the touchpad is shown. Choose WebSocket or HTTP and the update rate under **Server → Advanced → Pointer input**.
* **Keyboard:** types into the text field selected on the TV, such as a search box or a web address, as you type, backspace included, up to 500 characters at a time. **Enter** submits it and empties the box. On webOS 6 and later the note under it says whether LG's on-screen keyboard is up, and a line below says which way the last change was typed. Where the TV has a field of LG's in focus, or LG's keyboard is up, the text goes through LG's input method. Otherwise the server picks a way by the app in front:
  * **A web app, such as YouTube:** the keys are sent to the app's page through the web app debugger, so capitals, digits and any other character arrive as typed, and Enter is pressed in the page. This needs the debugger running, which is Developer Mode's (the **Web app debugger** switch under System is about whether it is also open to the network, and does not affect this). Open the app's own search or keyboard first so that its field is in focus. Without Developer Mode nothing is sent, as web apps ignore key presses from here, and the note under the box says so.
  * **YouTube on newer TVs** is not a web app but runs on Google's Cobalt, and took none of the key presses on a C2 (webOS 9.2). Nothing is sent, and the note under the box says to use the keyboard YouTube shows on the TV.
  * **A native app, such as Nuvio Legacy:** each character is sent as a key press, as a connected keyboard would send it. Letters go in lowercase and the note under the box says so ("Typing as key presses; lowercase only."), and digits, space and the unshifted symbols - = [ ] ; ' , . / backtick and backslash are covered; any other character is refused and nothing is sent. Up to 50 characters at a time, and **Enter** presses OK. A key press cannot be read back, so if one fails the box empties and the error is shown rather than retyping. An app may take some letters as its own shortcuts: Nuvio Legacy opens its Saved panel on `s`. Where the app's search box opens LG's keyboard on OK, as Nuvio's does, that way types everything. An app that draws its own search with no text field, so that it ignores key presses, is not reached by any of these ways.
  * **Backspace in an empty box** does nothing: it is not sent to the TV, and does not act as Back, which would leave a search such as YouTube's. The box cannot read what the TV's field holds, so it only knows what was typed into it; Backspace deletes that, and a field that already had text before the box was used keeps it.
* **123:** the number keys, channel up and down, the four colour keys, **Guide**, **Info** and **Stop**. Each does what that button does on the TV's own remote, so one given another job on the [Remote tab](remote.md) does that job.

While the Control tab is open, a computer's keyboard works as the remote: the arrow keys, Enter for OK, Esc or Backspace for Back, H for Home, M for Settings, Space for play or pause and K for mute. Keys typed into a field, or pressed with Ctrl, Alt or Cmd, are left to the page.

## Sources, volume and channels

* **Volume and mute:** Volume slider, precision step buttons (`+` and `-`), and a one-click mute toggle. In the [Android app](../apps/android.md) 0.9.0 or later, the phone's volume keys step the TV's volume while this tab shows.
* **Source selection:** One-click switching across active TV inputs, including HDMI ports and Live TV, with an active indicator marking the current display source.
* **Channels:** On TVs with tuned broadcast, satellite or cable channels, a **Channels** sub-tab appears beside **Control** (hidden on TVs without tuned channels and omitted from the standalone remote view). Search by channel number or name, filter by **TV**, **Radio** or **LG Channels** where present, and click any channel to tune directly to it on the TV.

## The remote on its own

![The remote over the Control tab, the page faded behind it](../screenshots/control-remote.png){ width="520" }
![The remote as a sheet on a phone: power, Screen off, Input and Settings, the ring, volume, Back, Home, Mute, playback and the apps](../screenshots/control-remote-phone.png){ width="180" }
![The remote's 123 page on a phone: numbers, channel up and down, the colour keys, Guide, Info and Stop](../screenshots/control-remote-numbers-phone.png){ width="180" }
![The remote's Touchpad on a phone](../screenshots/control-remote-touchpad-phone.png){ width="180" }

**Remote**, at the top right of every tab, brings up the remote over the page with the page faded behind it: a panel in the middle on a computer, a sheet from the bottom on a phone. It is the Control tab's remote with one more button: **Input** shows the TV's sources in place of the buttons until one is picked. The choice between **Buttons**, **Touchpad** (where the pointer's switch is on), **Motion** (in the Android app, as Touchpad), **Keyboard** and **123** is kept. **×**, a tap outside it, **Esc** or the phone's **Back** closes it, and the page is as it was. On Android, a press gives a short buzz where the browser allows it.

The same remote is a page of its own at `/?view=remote`, for an icon on a phone's Home Screen (open it there, then Share, Add to Home Screen) or a shortcut in the Mac's Dock. It signs in as the dashboard does on that device, and has **Full dashboard** at its foot. The Glasshouse Android app opens it from each TV's card, steps the TV's volume with the phone's volume keys while it shows, and turns its pull-to-refresh off then. The computer keyboard works as the remote in both. Neither changes the tab the full dashboard opens on.

**Touchpad** moves the cursor further the faster a finger moves, so one swipe can cross the screen and a slow one places it. A tap clicks, and two fingers scroll.

**Motion**, in the [Android app](../apps/android.md#the-remote) 0.7.0 or later, moves the cursor as the phone is pointed, as a Magic Remote does: hold the pad and turn the phone left, right, up or down, and let go to stop, so the phone can be brought back to centre without moving the cursor. A quick tap on the pad clicks, as does **Click**. It reads the phone's gyroscope, which a browser gives a page only over https, so it is not offered in a browser.

`?open=pointer` and `?open=keyboard` open the full Control tab with the remote on its touchpad or keyboard.

## Ambient Light

**Hue Sync** and **PicCap** quick toggles sit directly below
Volume, in that order. Each shows On or Off and switches independently.
Unavailable integrations are hidden. All settings are on the
[Ambient Light](ambient-light.md) page.

![Ambient Light quick toggles below Volume, simulated data](../screenshots/control-ambient.png)

## Picture and sound

![Picture opened: the picture modes, the OLED light slider and the energy saving choices](../screenshots/control-picture.png)

![Sound opened: the sound outputs, with More for the rest](../screenshots/control-sound.png)

* **Picture mode presets:** Instant switching between calibrated picture modes (such as Cinema, Filmmaker, ISF Expert, Game Optimizer). The presets offered adapt dynamically to what is currently playing, displaying Dolby Vision presets for Dolby Vision content and HDR presets for HDR signals.
* **OLED light and backlight:** Live slider adjusting the panel luminance level for the active picture mode.
* **Energy saving:** Auto, Off, Minimum, Medium and Maximum, as in LG's own menu. **Screen off** beside them blanks the screen and leaves the chosen step as it was.
* **LG signal info:** shows LG's hidden VRR / HDMI signal info overlay on the TV, and hides it on the next press. The button is lit while the overlay is up. LG closes the overlay itself after 2 minutes. It shows only while an HDMI input is in front, and only on TVs whose software has it (not webOS 4).
* **Sound output routing:** Switch audio output between TV Speaker, HDMI ARC, Optical, Headphone, and Bluetooth.
* **Bluetooth device:** choose one of the headphones or speakers paired with the TV, then **Connect** or **Disconnect** it. To add a new one, use **Find devices** on the [Audio tab](audio.md#bluetooth-audio).

## Timers and power

![Sleep timer opened: Off, 10, 30, 60, 90 and 120 minutes](../screenshots/control-sleep.png)

* **Screensaver:** Triggers the configured screensaver directly on the TV.
* **Sleep timer:** Sets a timed shutoff (Off, 10, 30, 60, 90, or 120 minutes).
* **Reboot:** performs a full operating system reboot. Power is on the remote.

## Apps and remote tools

![Apps opened: a button for each app, the one in front marked](../screenshots/control-apps.png)

![Remote tools and utilities opened: a screen notification to send, and a web page to open](../screenshots/control-remote-tools.png)

* **App launcher:** Launch installed webOS applications directly from the dashboard grid.
* **Remote tools & utilities:** Collapsible section grouping quick on-screen actions:
  * **Screen notifications:** Send instant on-screen toast notifications (up to 120 characters) to display messages on the TV.
  * **Open a web page:** Enter any HTTP or HTTPS URL to launch it immediately in the TV's native web browser.
