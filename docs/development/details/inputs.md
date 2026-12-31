---
search:
  exclude: true
---

# Inputs in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Inputs](../../dashboard/inputs.md).

## Overview

The **Inputs** tab (`/?tab=inputs`) controls how the remote's **Input** key behaves, which inputs Glasshouse shows, and what appears on screen when an input has nothing connected. Switching directly to an input is on the [Control](../../dashboard/control.md) tab.

## Glasshouse Input bar

**Glasshouse Input bar** shows inputs in a compact dock over the picture, opened by the **Input** key (or any key set to **Input bar** under [Remote keys](../../dashboard/remote.md#remote-keys)).

### Choosing the input bar

* **When you press Input on the remote:** Preview cards choose between **LG's list** and **Glasshouse Input bar**. This is the same setting as the **Input** key under [Remote keys](../../dashboard/remote.md#remote-keys), where you can also assign the bar to any other remote key.
* **Switch only on OK:** Off by default, so the TV switches a second after your last press. Switched on, moving along the bar only picks an input, and **OK** switches to it.
* **Press again to close:** Off by default. Switched on, pressing **Input** while the bar is open closes it instead of moving to the next input, and **Left** and **Right** choose one.
* **Back to previous app or input** adds a shortcut at the start of the bar. For example, after switching from YouTube to HDMI 2, press **Input**, then **OK** to reopen YouTube. The shortcut never switches automatically. It is off by default and only appears when Glasshouse knows the previous destination. Apps hidden from Home or Recent apps and hidden inputs stay out of the shortcut.

The bar's colour and transparency are on the [Appearance tab](../../dashboard/appearance.md).

### How it works

* **Stepping & switching:** Unless the **Back to** shortcut is available, pressing **Input** opens the bar on the current input (marked with a green dot). Over Glasshouse Home or another launcher, it starts on the last watched input with **OK** switching straight back to it. Each press moves to the next input, wrapping round to the first, and the TV switches a second after the last press. With **Press again to close** on, a further press closes the bar instead.
* **Navigation:** **Left** and **Right** step horizontally (**Up** and **Down** move between rows in the two-row layout), **OK** switches at once, and **Back** closes it. With the Magic Remote pointer, hovering focuses a tile, clicking switches immediately and a click outside the bar closes it. After another press of **Input**, a click is **OK** on the highlighted input until the pointer moves away. The highlighted tile turns white. Rapid steps skip the zoom animation.
* **Auto-close:** Left alone, the bar closes after 3 seconds on the input already on screen, or after 6 seconds on another input highlighted by the pointer.
* **Two-row layout:** When **6 or more** inputs are shown, the bar automatically stacks them into two rows so every source fits on screen without horizontal scrolling.

### What the bar shows

Each tile shows its name, subtitle (such as HDMI port or source type), and an automatic icon or your own picture, in the order configured under [Your inputs](#your-inputs):

* **Live TV** tuner (when broadcast or cable channels are tuned).
* **HDMI ports & SIMPLINK (CEC) devices**, including devices connected through an AV receiver or soundbar, waking and routing them on selection.
* **USB storage** attached to the TV, and **Media Servers** discovered over DLNA/UPnP when **Show media servers** is switched on under [Your inputs](#your-inputs). Each USB drive has an **Eject** tile after it. Moving onto the tile does nothing; **OK** or a click asks the TV's storage service to eject the drive, as LG's own list does, and the tile then says **Safe to remove** or **Could not eject**.
* **AV** and **Component**, on TVs that have those inputs, with their connection shown as for HDMI.
* **AirPlay**, **Screen Share**, and **All Inputs** (LG's Input Hub / Home Hub), wherever the TV includes them.

### Supported TVs & background preloading

* **Supported versions:** Offered without any experimental switch on **webOS 4 to 10**, where the compositor filter can hand further **Input** presses to the bar. On **webOS 2** it opens from a [Magic Remote button](../../dashboard/remote.md#webos-2). Not offered on webOS 3. On webOS 11, whose remote keys are compiled inside LG's compositor, it is offered only on a TV whose key handler Glasshouse knows how to change (an OLED48C31LA on firmware 44.00.92, an OLED65C35LA and an OLED65G33LA on 43.21.71, an OLED65C45LA on 43.21.96, and a C2 on 11.2.0-3704 so far): choosing the bar changes a few bytes of LG's `libappLaunch.so.1` in a copy mounted over it and restarts the TV's screen once, which takes about 35 s, and again each time the TV starts, and choosing **LG's list** puts it back with another restart. The **AI**, **Alexa** and **Home Hub** buttons can open the bar on any webOS 11 TV, without that change (see [Remote keys](../../dashboard/remote.md#webos-11)).
* **Fast opening:** Choosing the bar installs a hidden companion app (`com.tvweb.inputbar`) with no Home tile and keeps it preloaded in the background while the TV is on so it appears in roughly 0.4 s. Setting the last key that used it back to LG's (or uninstalling Glasshouse) removes the app.

## Your inputs

Shows when **Glasshouse Input bar** or a Glasshouse launcher ([Glasshouse Home](../../dashboard/home/index.md), [Glasshouse Bar](../../dashboard/launchers.md#glasshouse-bar), [Glasshouse Minimal](../../dashboard/launchers.md#glasshouse-minimal), or [Custom](../../dashboard/launchers.md#custom-launcher)) is active. Any change here updates both the Input bar and the TV launcher, even when Glasshouse Home itself is switched off.

* **Order:** Choose **Your order** to keep your manual arrangement, or **Last opened** to automatically bubble recently used inputs to the front.
* **Hide inputs with nothing connected:** Completely omits disconnected HDMI ports instead of showing them dimmed (labelled **Left out**). They still show dimmed in arrange mode on Glasshouse Home and reappear automatically when a cable or device is connected.
* **Show media servers:** Off by default so speakers and network devices broadcasting DLNA do not clutter your inputs list. Switch it on to show discovered DLNA media servers across your inputs; leave it off to omit all current and future media servers.
* **Input cards:** Each input card lets you:
  * **Rename** the input inline by clicking its name (HDMI ports and extra sources keep their physical port or source type in the subtitle; clearing the name restores the TV's own name).
  * **Change its picture** by clicking its icon: upload your own, such as a console's logo, as a PNG, JPEG, WebP or SVG. It shows on Glasshouse Home, Glasshouse Bar, the Input bar and the app switcher, and stays with the input when its device is switched off. **Remove** brings the automatic icon back.
  * **Reorder** by dragging the grip, or with `←` and `→`, when **Order** is set to **Your order**.
  * **Show or hide** each tile individually using the **Shown** / **Hidden** pill.
* **TV Guide:** On a TV with channels tuned and no IPTV playlist, the list has the [TV Guide tile](../../dashboard/home/rows.md#inputs) while Glasshouse Home is on. It is on Home only, not on the Input bar.

*Inputs with pictures of their own.*

## Connections

The **Connections** view (`/?tab=inputs&open=connections`) shows what is plugged into the TV. Links with `tab=metrics` and `open=connections`, `hdmi` or `usb` still work. The dashboard refreshes HDMI and USB every five seconds while this view is visible.

### HDMI

The sockets appear in port order. The selected socket shows its link details below the row. Inspecting another link leaves the TV picture alone.

* **The mode:** resolution, refresh rate, chroma, bit depth, and for the input on screen its dynamic range and colour space.
* **Bandwidth:** how much of the link the picture takes, against the link's rated speed (FRL 48 Gbps, or TMDS up to 18 Gbps), with marks for what the same mode would take at 10-bit and 12-bit colour, and whether they would fit. The figures include the link's coding, as HDMI's own tables give them: 4K 120 Hz RGB is 32.1 Gbps at 8-bit, 40.1 at 10-bit and 48.1 at 12-bit.
* **What the two ends agreed:** HDCP version, VRR (with its range), ALLM, QMS, DSC and Dolby Vision, each shown on or off.
* **Link health:** errors the TV counted on the link since Glasshouse first saw it connected (on some TVs, such as a C1, since the source last changed mode), with the rate (such as "about 1 bit in 400 billion"), or "or more" and no rate where the TV's own counter is full; how long the cable has been connected; how long the picture has been steady; and how many times the mode has changed.
* **Technical details:** the video code (VIC), total timing, pixel clock and link mode.

A device on a cable that is not sending a picture is listed as **Device seen, no signal**, as its port is: the TV sees only the power on the cable, which a device gives when it is switched on, asleep or in standby. The detail comes from the status files of LG's HDMI driver. Older TVs, such as a C9 on webOS 4, report only the mode each input sends, which shows on its port.

### USB

Each USB socket shows whether it has power and what is in it: the device's name, what kind it is, its speed and the most current it asks for. The TV sees drives, keyboards, phones and the like. A light or a charger only takes power, so it does not show.

The sockets are listed where Glasshouse can tell them apart, which is on the TVs that have [USB power](../../dashboard/advanced.md#usb-power). On others only the devices are listed.

## No Signal screen

Offered on TVs whose No Signal overlay Glasshouse knows how to replace (tried on a B8 running webOS 4.4.3 and a C2 running webOS 9.2.2). The screen in use is shown at the top with a picture of it, and **Choose a No Signal screen** below lays out every screen as a card with its picture, the same way the Screensaver tab does. Pick a card to use it:

* **LG's screen:** LG's default No Signal graphic, text, and help banner.
* **Just “No Signal”:** Strips out the animated picture and help text so only the words “No Signal” drift quietly across a black screen.
* **Disconnected cable:** A white outline of an HDMI socket crossed by a diagonal line drifts on black, with no text. [Preview the icon](../../screenshots/no-signal-disconnected.png).
* **Picture frame:** Shows the [Picture frame screen saver](../../dashboard/screen-savers.md#picture-frame)'s pictures, your own and the collections picked there, each fading into the next. Each picture's label starts with LG's own “No Signal”, and shows as the picture frame's does: for a moment after each change, always, or never. Until the first picture is in, or with nothing picked, LG's “No Signal” stays on screen. Pictures are asked for only while the screen shows. With it chosen, **Now showing**, with **Previous** and **Next**, is beside its picture at the top, and **Picture frame settings** opens the dialog where its pictures are picked, the same one the Screensaver tab opens. The remote's left and right step back and forward through them too, where Glasshouse can read the remote's keys. Tried on a B8 running webOS 4.4.3.
* **A screen saver:** One of Glasshouse's own [screen savers](../../dashboard/screen-savers.md) as the No Signal screen, with LG's own "No Signal" drifting over it as on **Just "No Signal"**. **Screen saver to show**, beside its picture at the top, picks which: Bokeh, Currents, Filament, Fireworks, Harmonograph, Incense, Murmuration, Neo, [Pelagia](../../dashboard/screen-savers.md#pelagia), Starfield, Tesseract, Veils or Vortex. Those that show something from Glasshouse or Home Assistant (the clock, the news, Vitals, video, the Home Assistant savers) are not offered, and the picture frame has its card above. Each is drawn at the level it is drawn at as the screen saver, dim at the default brightness, and is the same saver: a change to one in a Glasshouse update shows on both. In the TV app each is listed as **Screen saver:** and its name.
* **Community No Signal screens:** On TVs that support custom No Signal screens, the **Community** sub-tab at the top of the **Inputs** tab lists third-party No Signal overlays from [rorygallagher2024/glasshouse-catalog](https://github.com/rorygallagher2024/glasshouse-catalog) (or lets you test an unlisted `https://` GitHub repository or `.zip` link when URL installs are enabled). Packages are verified by SHA-256 and checked for QtQuick compatibility before unpacking into `/var/lib/tvweb/nosignals/`. Once installed, each one joins the cards with the picture its author supplied, and picking its card makes it the No Signal screen; see [Writing a No Signal screen](../WRITING-NOSIGNAL.md) to create and submit one, and [Community add-ons](../../dashboard/community.md) for the catalog as a whole.

Once mounted, switching between No Signal screens (including back to LG's screen) takes effect live via `/api/nosignal/live` without restarting the input app. On the first mount after a reboot (or on a TV whose firmware uses the static fallback), the input app restarts immediately if an idle input is in front and otherwise the next time no HDMI input is active (such as at Home), so restarting never interrupts what you are watching. An input left open behind an app also holds that initial restart back until it is closed, as on some TVs (a C9 with webOS 4.10) such an input stayed blank after the restart until the TV was rebooted. The Inputs tab names the input it is waiting for. LG's other messages, such as a scrambled channel notice, remain untouched. The chosen mode is preserved across restarts and is also available in the TV app under **Screen saver**.

## Input banner

Switching to an HDMI input shows LG's banner with the input and device name, such as "HDMI 1 / Formuler Z11 P", for 5 seconds (10 with audio guidance). Until it goes, the remote's keys stay with the TV and do not reach the device over HDMI-CEC (SIMPLINK); OK or Back closes it.

* **Hide the input launch banner** (where the input app has `InputBanner.qml`, such as webOS 9 and 11, verified on an OLED65C45LA with webOS 11.2.0): stops LG's automatic banner from appearing when switching to an HDMI input, while leaving Live TV and manual **OK** / **Info** banners working. Applied via an ephemeral bind-mount without rebooting: background HDMI inputs are closed cleanly via SAM (`closeByAppId`) so they load the updated banner on the next switch, and the current foreground HDMI input refreshes in the background once you switch away from it.
* **Close the input banner at once**: sends Back itself 2 seconds after an HDMI input with a SIMPLINK player or set-top box comes to the front (not one with nothing on it or only a sound bar, where Back would reach the TV instead). Tried on a C6 running webOS 11.1.

The section shows only on TVs whose input app supports hiding or closing the banner (such as webOS 9 and 11). On webOS 4 the banner doesn't hold keys back and the switch doesn't appear.

## webOS versions

**Glasshouse Input bar** is offered on webOS 2 and 4 to 10, and on webOS 11 for the TVs described above; [why not elsewhere](../../features-by-version.md#why-some-versions-are-not-offered). Where no one has yet reported it working on the TV's version, a note above the choice says so, with links to report a problem or that it works; see [Features by webOS version](../../features-by-version.md).

## TVs without the Input bar

On TVs where **Glasshouse Input bar** cannot be offered (for example, **webOS 3**, or a **webOS 11** TV whose key handler Glasshouse does not know):

* **When you press Input on the remote** is hidden automatically.
* **Your inputs** still appears if you have enabled [Glasshouse Home](../../dashboard/home/index.md), [Glasshouse Minimal](../../dashboard/launchers.md#glasshouse-minimal), or a [Custom](../../dashboard/launchers.md#custom-launcher) launcher on the **Home** tab, so you can rename, reorder, and hide inputs there.
* **No Signal screen** appears if supported on your webOS version.
* If none of those sections apply (for instance, **LG Home** is active on webOS 11), the tab simply states: *"Nothing about this TV’s inputs can be changed from here."*
