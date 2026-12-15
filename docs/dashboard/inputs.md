# Inputs

The **Inputs** tab (`/?tab=inputs`) controls how the remote's **Input** key behaves, which inputs Glasshouse shows, and what appears on screen when an input has nothing connected. Switching directly to an input is on the [Control](control.md) tab.

## Glasshouse Input bar

**Glasshouse Input bar** replaces LG's stock input list with a sleek overlay bar over whatever is playing, opened by the **Input** key (or any key set to **Input bar** under [Remote keys](remote.md#remote-keys)).

![Glasshouse Input bar along the bottom of the picture: Live TV, Apple TV on HDMI 1 in focus with a green dot under it as the input on screen, PlayStation 5, Laptop and AirPlay](../screenshots/inputs-bar.jpg)

### Choosing the input bar

* **When you press Input on the remote:** Preview cards choose between **LG's list** and **Glasshouse Input bar**. This is the same setting as the **Input** key under [Remote keys](remote.md#remote-keys), where you can also assign the bar to any other remote key.
* **Switch only on OK:** Off by default, so the TV switches a second after your last press. Switched on, moving along the bar only picks an input, and **OK** switches to it.
* **Transparent tiles:** Off by default so the bar's tiles stay opaque and stepping through inputs does not repaint translucent tiles or shadows over the picture. Switch it on if you prefer the picture to show subtly through the bar.

### How it works

* **Stepping & switching:** Pressing **Input** opens the bar on the current input (marked with a green dot). Over Glasshouse Home or another launcher, it starts on the last watched input with **OK** switching straight back to it. Each press moves to the next input, wrapping round to the first, and the TV switches a second after the last press.
* **Navigation:** **Left** and **Right** step horizontally (**Up** and **Down** move between rows in the two-row layout), **OK** switches at once, and **Back** closes it. With the Magic Remote pointer, hovering focuses a tile and clicking switches immediately.
* **Auto-close:** Left alone, the bar closes after 3 seconds on the input already on screen, or after 6 seconds on another input highlighted by the pointer.
* **Two-row layout:** When **6 or more** inputs are shown, the bar automatically stacks them into two rows so every source fits on screen without horizontal scrolling.

![The Input bar with eight inputs in two rows of four: Live TV, Apple TV, PlayStation 5 and Laptop above, Nintendo Switch, a USB drive, a media server and AirPlay below](../screenshots/inputs-bar-two-rows.jpg)

### What the bar shows

Each tile shows its name, subtitle (such as HDMI port or source type), and an automatic icon, in the order configured under [Your inputs](#your-inputs):

* **Live TV** tuner (when broadcast or cable channels are tuned).
* **HDMI ports & SIMPLINK (CEC) devices**, including devices connected through an AV receiver or soundbar, waking and routing them on selection.
* **USB storage** attached to the TV, and **Media Servers** discovered over DLNA/UPnP when **Show media servers** is switched on under [Your inputs](#your-inputs).
* **AV** and **Component**, on TVs that have those inputs, with their connection shown as for HDMI.
* **AirPlay**, **Screen Share**, and **All Inputs** (LG's Input Hub / Home Hub), wherever the TV includes them.

### Supported TVs & background preloading

* **Supported versions:** Offered without any experimental switch on **webOS 4 to 10**, where the compositor filter can hand further **Input** presses to the bar. Not offered before webOS 4. On webOS 11, whose remote keys are compiled inside LG's compositor, it is offered only on a TV whose key handler Glasshouse knows how to change (an OLED48C31LA on firmware 44.00.92 and an OLED65C35LA on 43.21.71 so far): choosing the bar changes a few bytes of LG's `libappLaunch.so.1` in a copy mounted over it and restarts the TV's screen once, which takes about 35 s, and again each time the TV starts, and choosing **LG's list** puts it back with another restart.
* **Fast opening:** Choosing the bar installs a hidden companion app (`com.tvweb.inputbar`) with no Home tile and keeps it preloaded in the background while the TV is on so it appears in roughly 0.4 s. Setting the last key that used it back to LG's (or uninstalling Glasshouse) removes the app.

## Signal info

A strip over the picture with what the picture's signal is, as a reference monitor shows it: the input, resolution, frame rate, HDR type, colorimetry, chroma and bit depth. Pressed a second time, a **Signal info** remote key (set on the [Remote tab](remote.md)) opens a fuller panel: the HDR10 mastering maximum and minimum, MaxCLL and MaxFALL where the source gives them, the link (FRL or TMDS), HDCP, ALLM, VRR (with its range where the TV reads it), the picture mode, and the OLED light (backlight on an LCD). A third press closes the overlay. A **Scopes** remote key opens the scopes instead, and each press after that shows the next: luma waveform, RGB parade, vectorscope, CIE xy (with the BT.709, P3 and BT.2020 triangles), false colour and gamut zebra. The first four refresh a few times a second; false colour and zebra are one still frame. Every scope is **of the displayed picture**: it is read from a small screen capture taken after the TV's picture processing, so it is not the input signal's code values. HDR scopes carry a note that their readings are approximate: on a C1 (webOS 6), HDR10 highlights above about half the PQ range read the same, so read their shape, not exact levels or colours. Other webOS versions are not measured. There are no scopes in game mode or while PicCap or Hue Sync capture the screen (each is asked just before every capture), nor where the picture may be protected video: only an HDMI input with no HDCP link is captured, so an app's video and any HDCP source show a message instead, as does an input whose receiver does not report its HDCP state. Where the TV cannot say whether another capture is running or what the game mode is, the scopes wait. A black screen shows a message too. The scope words follow the TV's menu language. Back, or leaving it, closes the overlay. **Show now** opens it from the dashboard.

**Show signal info** switches on the automatic showing and installs the overlay's app. **When to show it** is:

* **Auto** (the default): about 7 seconds when the signal or its format changes. The first signal after Glasshouse starts or the TV switches on sets the baseline and shows nothing.
* **Always**: kept up, dimmed, and moved by a few pixels every minute so no pixel stays lit.
* **Off**: only the remote key and **Show now** open it.

It is hidden while a screen saver runs. **Position** is one of the four corners and **Background** is black or half see-through. Offered where the input bar is, on webOS 4 to 10; the panel's fields appear only where the TV reports them.

### Markers

The same overlay window can draw markers over the picture, as a reference monitor does. They are drawn by the overlay and read nothing from the picture, so they work on any input and cost no capture. A **Markers** remote key switches them on and off, as **Show markers** does. **Show markers** switches them on, keeps them up and hides them while a screen saver runs; they do not need **Show signal info**, and the strip and panel still come and go over them.

* **Grid** and **Grid spacing** (60, 120 or 240 pixels of a 1920 by 1080 picture, counted out from the centre, so the centre line is always drawn).
* **Centre cross**.
* **Action safe area** (93 % of the picture's width and height) and **Title safe area** (90 %).
* **Aspect frame**: 2.39:1, 1.85:1 or 4:3, centred in the picture.
* **Line colour** (white, red, green, yellow, cyan or magenta) and **Line width** (1, 2 or 4 pixels). The lines are a little see-through.

The lines stay where they are, so on an OLED switch the markers off after use. Back closes the strip and panel; with only the markers up, it closes the markers too, and Glasshouse opens them again while they are on. If the overlay hears nothing from the server for 15 seconds, it closes, so a stopped server never leaves the lines up.

## Your inputs

Shows when **Glasshouse Input bar** or a Glasshouse launcher ([Glasshouse Home](home.md), [Glasshouse Bar](launchers.md#glasshouse-bar), [Glasshouse Minimal](launchers.md#glasshouse-minimal), or [Custom](launchers.md#custom-launcher)) is active. Any change here updates both the Input bar and the TV launcher, even when Glasshouse Home itself is switched off.

* **Order:** Choose **Your order** to keep your manual arrangement, or **Last opened** to automatically bubble recently used inputs to the front.
* **Hide inputs with nothing connected:** Completely omits disconnected HDMI ports instead of showing them dimmed (labelled **Left out**). They still show dimmed in arrange mode on Glasshouse Home and reappear automatically when a cable or device is connected.
* **Show media servers:** Off by default so speakers and network devices broadcasting DLNA do not clutter your inputs list. Switch it on to show discovered DLNA media servers across your inputs; leave it off to omit all current and future media servers.
* **Input cards:** Each input card lets you:
  * **Rename** the input inline by clicking its name (HDMI ports and extra sources keep their physical port or source type in the subtitle; clearing the name restores the TV's own name).
  * **Reorder** with `←` and `→` when **Order** is set to **Your order**.
  * **Show or hide** each tile individually using the **Shown** / **Hidden** pill.

## No Signal screen

Offered on TVs whose No Signal overlay Glasshouse knows how to replace (tried on a B8 running webOS 4.4.3 and a C2 running webOS 9.2.2):

* **LG's screen:** LG's default No Signal graphic, text, and help banner.
* **Just “No Signal”:** Strips out the animated picture and help text so only the words “No Signal” drift quietly across a black screen.
* **Disconnected cable:** Hides the “No Signal” text as well and shows a subtle disconnected HDMI cable icon instead.
* **Picture frame:** Shows the [Picture frame screen saver](screen-savers.md#picture-frame)'s pictures, your own and the collections picked there, each fading into the next. Each picture's label starts with LG's own “No Signal”, and shows as the picture frame's does: for a moment after each change, always, or never. Until the first picture is in, or with nothing picked, LG's “No Signal” stays on screen. Pictures are asked for only while the screen shows. With it chosen, **Now showing**, with **Previous** and **Next**, is under the cards, and **Picture frame settings** opens the dialog where its pictures are picked, the same one the Screensaver tab opens. The remote's left and right step back and forward through them too, where Glasshouse can read the remote's keys. Tried on a B8 running webOS 4.4.3.
* **Community No Signal screens:** Below the built-in cards, **Community No Signal screens** lists third-party No Signal overlays from [rorygallagher2024/glasshouse-catalog](https://github.com/rorygallagher2024/glasshouse-catalog) (or lets you test an unlisted `https://` GitHub repository or `.zip` link when URL installs are enabled). Packages are verified by SHA-256 and checked for QtQuick compatibility before unpacking into `/var/lib/tvweb/nosignals/`. Once installed, pick **Use** to make one the active No Signal screen; see [Writing a No Signal screen](../development/WRITING-NOSIGNAL.md) to create and submit one, and [Community add-ons](community.md) for the catalog as a whole.

Switching modes takes effect immediately when an idle input is already on screen, and otherwise the next time no HDMI input is active (such as at Home), so restarting the input app never interrupts what you are watching. An input left open behind an app also holds the change back until it is closed, as on some TVs (a C9 with webOS 4.10) such an input stayed blank after the restart until the TV was rebooted. The Inputs tab names the input it is waiting for. LG's other messages, such as a scrambled channel notice, remain untouched. The chosen mode is preserved across restarts and is also available in the TV app under **Screen saver**.

## Input banner

Switching to an HDMI input shows LG's banner with the input and device name, such as "HDMI 1 / Formuler Z11 P", for 5 seconds (10 with audio guidance). Until it goes, the remote's keys stay with the TV and do not reach the device over HDMI-CEC (SIMPLINK); OK or Back closes it. With **Close the input banner at once** on, Glasshouse sends that Back itself 2 seconds after the input comes to the front, so the remote works on the device straight away. It does this only for an HDMI input with a player or set-top box on SIMPLINK, not one with nothing on it or only a sound bar, where Back would reach the TV instead. A Back that came after the banner had already been closed by hand would go to the device as one step back. Off by default; tried on a C6 running webOS 11.1.

The switch shows only on TVs whose input app holds the remote's keys back while the banner is up, as webOS 9 and 11 do. On webOS 4 the banner doesn't hold them, so there is nothing to close and the switch doesn't appear.

## webOS versions

**Glasshouse Input bar** is offered on webOS 4 to 10, and on webOS 11 for the TVs described above; [why not elsewhere](../tested-tvs.md#why-some-versions-are-not-offered). Where no one has yet reported it working on the TV's version, a note above the choice says so, with links to report a problem or that it works; see [Launchers and overlays by webOS version](../tested-tvs.md#launchers-and-overlays-by-webos-version).

## TVs without the Input bar

On TVs where **Glasshouse Input bar** cannot be offered (for example, **webOS 3**, or a **webOS 11** TV whose key handler Glasshouse does not know):

* **When you press Input on the remote** is hidden automatically.
* **Your inputs** still appears if you have enabled [Glasshouse Home](home.md), [Glasshouse Minimal](launchers.md#glasshouse-minimal), or a [Custom](launchers.md#custom-launcher) launcher on the **Home** tab, so you can rename, reorder, and hide inputs there.
* **No Signal screen** appears if supported on your webOS version.
* If none of those sections apply (for instance, **LG Home** is active on webOS 11), the tab simply states: *"Nothing about this TV’s inputs can be changed from here."*
