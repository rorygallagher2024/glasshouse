---
search:
  exclude: true
---

# Launchers in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Launchers](../../dashboard/launchers.md).

## Overview

The **Home** tab chooses what opens when you press **Home** (or **Back** at the top level) on the remote: LG's Home, [Glasshouse Home](../../dashboard/home/index.md), or one of the other launchers on this page.

## Choose your launcher

Go to **Home → Launchers** and select a card to switch launchers.

**Prism 3D**, **Solstice** and **Meridian** are official Glasshouse launchers available as optional downloads. Select **Download** to install one without changing the current launcher. Select its card again to use it. Open **Community** to update or remove it.

| Launcher | How it works | Availability |
| :--- | :--- | :--- |
| **LG Home** | Restores LG's built-in Home screen (`com.webos.app.home`) and hands the Home key back to it. | Every TV |
| **[Glasshouse Home](../../dashboard/home/index.md#what-is-on-screen)** | Full-featured replacement with live preview, wallpapers, clock, weather, Home Assistant controls, IPTV guide, and customisable rows for Apps, Recommended, Inputs, and Channels. | Every webOS version; [untried versions](../../features-by-version.md#why-some-versions-are-not-offered) show a warning |
| **[Glasshouse Minimal](#glasshouse-minimal)** | Distraction-free two-column text list of your apps and inputs plus a pixel-shifting clock on pure black. | Same as Glasshouse Home |
| **[Glasshouse Bar](#glasshouse-bar)** | An overlay row along the bottom of the screen over whatever is playing, with your apps, inputs, and optional Home Assistant controls, keeping LG's Home in place underneath. | webOS 2, webOS 4–10, and 11 on a TV Glasshouse lists |
| **Prism 3D** | Browse apps on a rotating gallery of glass tiles. | Download, requires WebGL 1 |
| **Solstice** | A floating dock over a lake at sunset. | Download |
| **Meridian** | A globe that turns as you browse. | Download |
| **Installed community launchers** | Third-party launchers installed from the **Community** sub-tab appear directly alongside the built-ins as selectable cards. | Same as Glasshouse Home (filtered by `requires`) |
| **[Custom](#custom-launcher)** | Replaces LG's Home with an uploaded `.ipk`/`.zip`/`.html` app or a full-screen web URL (such as Home Assistant). | Same as Glasshouse Home |

> [!NOTE]
> On webOS 2 and 3, which have no remote key filters, Glasshouse takes the Home press before LG sees it on both the Magic Remote and (where the TV has `LGE Simple Premium`) the standard IR remote, so Home opens Glasshouse Home straight away (a 60UJ6519, webOS 3.9.3). Holding Home still opens LG's ribbon, and three quick presses give the remotes back to LG until Glasshouse Home is switched off and on again or Glasshouse restarts. On a TV without `LGE Simple Premium`, the standard remote opens Glasshouse Home just after LG's ribbon; see [why](../../features-by-version.md#why-some-versions-are-not-offered).
>
> On webOS 4 (tried on a B8), LG's launcher is an in-compositor ribbon and Glasshouse Home runs as a standalone app (`com.tvweb.home`) launched by the remote key filter, so **Back** dismisses it for the input behind, or opens the [app switcher](../../dashboard/remote.md#app-switcher) where there is none. On webOS 5 and 6 (tried on a CX, C1 and B1), running standalone avoids app-manager restarts that break DRM/audio on takeover mounts, though switching the launcher itself or holding Home for LG's Home restarts the app manager and closes open apps. On webOS 7, 9, 10 and 11, Glasshouse Home is bind-mounted over LG's Home without modifying the root filesystem. Builds of webOS 7 and 10 named webOS TV Lite (a 43UQ7500PSF and a 43UT80006LA), where that view does not open, run it as a standalone app instead, and so does webOS 8 from 8.4 (seen on a G3), which can stop LG's Home but not let it start again.

## Switching it on and off

Under **Choose your launcher** on the web dashboard's **Home** tab, preview cards offer **LG Home**, [Glasshouse Bar](#glasshouse-bar), **Glasshouse Home**, [Glasshouse Minimal](#glasshouse-minimal) and [Custom](#custom-launcher); click one to switch, or switch it on in the TV app's **Home** section. Glasshouse Home is mounted over LG's launcher without modifying the root filesystem (on webOS 3 to 6 it runs as a standalone app, `com.tvweb.home`, beside LG's, with the remote's Home key pointed at it by the compositor filter, as taking LG's launcher's place there restarts LG's app manager, which stopped protected video and HDMI audio on webOS 5 and 6). On webOS 5 and 6, where closing an app opens LG's full-screen Home, Glasshouse Home opens as the app closes, so LG's Home does not open at all, unless LG's Home was asked for, from the **LG Home** tile or a held **Home**. **Back** on Glasshouse Home there opens the recent apps strip, as on webOS 7 and later, since closing it would open LG's Home. Choosing **LG Home** (or running `tvwebctl restore-glasshouse-home` over SSH) restores LG's launcher within a few seconds.

* **webOS versions:** Glasshouse Home, Glasshouse Minimal and Custom are offered on every webOS version, and Glasshouse Bar on webOS 2 (tried on a 55EG910V, 2.2.3), webOS 4 to 10, and on webOS 11 on a TV whose key handler Glasshouse knows how to change (an OLED48C31LA on firmware 44.00.92, an OLED65G33LA on 43.21.71 and an OLED65C45LA on 43.21.96 so far) ([why not elsewhere](../../features-by-version.md#why-some-versions-are-not-offered)). Where no one has yet reported one working on the TV's version, a note under the cards says so, with links to report a problem or that it works. Choosing **LG Home** puts everything back. See [Features by webOS version](../../features-by-version.md). On webOS 5 and 6 the app manager has no way to read an appinfo.json again without a restart, so each switch restarts it and the app in front comes back a moment later.
* **Reaching LG's Home without turning Glasshouse Home off:**
  * Select the **LG Home** tile at the end of the Apps row, unless it has been hidden.
  * Hold the remote's **Home** button for 1 second (a short press on LG's Home returns to Glasshouse Home).
  * Stop the Glasshouse server: if Glasshouse Home stops answering or the server is stopped/uninstalled, LG's Home automatically takes its place back. On webOS 11 with **Hide LG's Home while the TV starts** on, that happens at the next restart.
  * Glasshouse Home not opening: if a short press of **Home** brings nothing from Glasshouse Home, LG's Home opens instead. Where the TV's web app manager, which runs Glasshouse Home, has stopped, this is decided after five seconds, and the web app manager is started again first and Glasshouse Home given one more try. Where it is running, Glasshouse Home may only be slow to load, as on the first press after a reboot, so it is given 20 seconds. An app opened from Glasshouse Home is given 30 seconds to show its window before Glasshouse Home counts as not answering, as some, such as Nuvio, show LG's loading screen for several seconds first. A press of **Home** that only ends the screen saver opens nothing, as on LG's own Home, and is not taken for one that should open Glasshouse Home.
* **Apps with an update waiting:** Opening one from Glasshouse Home brings up the TV's own question about the update, as LG's Home does, with Glasshouse Home under it. Answering No leaves the app unopened; it is asked again the next time. To have apps update by themselves, switch on **Update apps automatically** on the [Advanced tab](../../dashboard/advanced.md#system-updates).
* **Cold boot & standby:** [Open Home at power-on](../../dashboard/home/startup.md#when-the-tv-is-switched-on) controls whether the TV opens the Home screen when switched on or stays on the last input (LG's Home Auto Launch). With Quick Start+ (Active Standby) on, Glasshouse Home opens immediately on wake (on webOS 5 and 6 also over LG's Home, which the TV opens after some wakes in place of the last input and shows for about two seconds; and on TVs like the C4 on webOS 10.3.1 that start on their last input anyway, Glasshouse Home is opened over it when Open Home at power-on is on). On a cold boot (Quick Start+ off), Glasshouse Home takes over about 25–40 seconds after power-on; pressing Home during startup keeps the TV on the current input with a brief notice until ready.
* **Unresponsive remote control after a wake (webOS 11):** Refocus Home by default, including on a TV that had Reopen Home before 0.166.0, as almost every TV did without choosing it; choose Reopen Home again where it is needed. Refocus Home opens a blank window just after the TV wakes and closes it a moment later, without closing Home, to hand the keyboard back. It is skipped while a question or camera card from Home Assistant is on screen, which it would otherwise close. Reopen Home closes Glasshouse Home a few seconds after the TV wakes and opens it again, which brought the remote control back on a C5 where it stopped answering after a wake. It shows as Home going away and coming back. Off leaves Home as it is, for a TV whose remote control answers after a wake without either fix.
* **Hide LG's Home while the TV starts (webOS 9 and 11 optional setting, except 11.0.0):** Keeps LG's Home off the screen after a cold boot. On webOS 9 its layout is replaced with a blank screen for the first seconds, until Glasshouse Home takes its place. On webOS 11 a copy of Glasshouse Home's app is put where the TV's app manager looks when it starts, so Glasshouse Home is the TV's Home from the first second. On webOS 11, switching this setting or Glasshouse Home off, as well as stopping Glasshouse (`tvwebctl stop`) or the watchdog giving up after repeated crashes, retires the copy so LG's Home returns after the next restart, and LG's Home can't be opened from Glasshouse Home while the copy is in use. Some webOS 11 firmware refuses to open the copy, and the Home button then does nothing: Glasshouse notices the first time the TV refuses to open Home, retires the copy, takes LG's Home's place the way it does on webOS 10 and opens Glasshouse Home, and the dashboard says LG's Home shows while the TV starts. Some TVs keep the refused copy until they restart: there Glasshouse doesn't try to open Home, and the dashboard asks for one restart, after which the Home button opens Glasshouse Home. The copy isn't put back on that webOS version. The setting isn't offered on webOS 11.0.0, which has refused the copy on every TV tried, nor on a version the TV has refused it on, unless it's already on. When TV software updates are not blocked, switching this setting on offers to turn on **Block TV updates** at the same time, and shows a reminder if updates are later unblocked while it stays on.

> [!WARNING]
> **If `Hide LG's Home while the TV starts` is enabled** and Glasshouse is removed manually without choosing **LG Home** or running `tvwebctl restore-glasshouse-home` (for example, if a firmware update removes root), the TV's Home will remain blank until it is put back over SSH. On webOS 9, clear LG's Home's layout cache:
> ```sh
> rm -rf /mnt/lg/cmn_data/manifest /tmp/checkpoint/*com.webos.app.home* /mnt/lg/cmn_data/checkpoint/*com.webos.app.home* && reboot
> ```
> On webOS 11, remove the copy of Glasshouse Home's app, if it is Glasshouse's:
> ```sh
> [ -f /media/system/apps/usr/palm/applications/com.webos.app.home/.glasshouse-home ] && rm -rf /media/system/apps/usr/palm/applications/com.webos.app.home && reboot
> ```

> [!NOTE]
> On webOS 2, Glasshouse Home can be slow, as it is on a 55EG910V (webOS 2.2.3). Glasshouse Bar and Glasshouse Minimal are quicker.

## Glasshouse Minimal

**Glasshouse Minimal**, beside **Glasshouse Home** under **Choose your launcher**, is a second home screen that comes with Glasshouse, made to be as plain as it can: the TV's apps and inputs as two lists of names on black, and the time, in the type of the Glasshouse TV app. **Left** and **Right** choose between Apps and Inputs, **Up** and **Down** move through them, and **OK** opens; **Home** comes back to the first app, and the last entry under Apps opens LG's Home. Choosing **Glasshouse Minimal** puts it in place within a few seconds, and choosing **Glasshouse Home** goes back. It works as a custom launcher does, below: the Home button, Back and waking open it, and **Rows and tiles** decides which apps and inputs it lists and in what order, with those in More apps after the rest. Every few minutes the whole screen moves a few pixels, so that the names do not stay in one place on an OLED panel.

Under **Home customisation → Navigation**, set **Magic Remote wheel** to **Up and down** to move through the names. **Left and right** switches between Apps and Inputs.

## Glasshouse Bar

**Glasshouse Bar**, under **Choose your launcher**, is a launcher that leaves the picture on screen. The remote's **Home** button brings up a row along the bottom, over whatever is playing: the apps of Glasshouse Home's Apps row, in the order and with the hiding set on this tab (saved web pages are left out), a **More apps** folder tile after the apps whenever apps are placed in **More apps**, the **LG Home** tile where that row has it, and the inputs and Live TV as the Inputs row has them, the input on screen marked. **Left** and **Right** move along it, **OK** opens (pressing **OK** on **More apps** swaps the bar to the folder's apps with **More apps** shown above it, and **Back** returns to the main row), and **Back** or **Home** closes it. With the Magic Remote, pointing at a tile picks it and clicking opens it.

LG's Home keeps its place, and the TV starts in it. An app that closes goes back to the last input, not to LG's Home, on TVs that have LG's setting for it. On webOS 5 and 6 one opened over a channel in Glasshouse IPTV goes back to that channel. Pressing **Home** in LG's Home covers LG's Home with black and shows the bar on it, as webOS 5 leaves it, and over an app or an input the bar shows over the picture. Choosing Glasshouse Bar switches Glasshouse Home off. It is an overlay window opened by the remote's Home key, as the [input bar](../../dashboard/inputs.md#glasshouse-input-bar) is, so it is offered on webOS 4 to 10, and webOS 3 does not offer it. On webOS 11 LG's Home key cannot be pointed at an app, so Glasshouse changes a few bytes of LG's `libsystemUI.so` in a copy mounted over it, where it knows the TV's build, and the Home key then opens the bar. Choosing the bar, or another launcher after it, restarts the TV's screen once, which takes about 35 s, and the change is made again each time the TV starts. A TV whose build is not known is not offered the bar.

Its app, `com.tvweb.homebar`, has no tile of its own. It is kept loaded in the background while chosen, so a press shows it at once. Choosing any other launcher gives the Home button back and removes the app.

**On webOS 2** (tried on a 55EG910V, 2.2.3), the Bar opens from the Magic Remote's Home button, about a second after the press. Holding it opens LG's Home, and three quick presses give the button back to LG for 30 seconds. The Home button of a standard remote still opens LG's Home. After the TV has been fully off, Home opens LG's Home for about the first 40 seconds. A press after that says Glasshouse is starting, and the Bar opens as soon as it is ready. Glasshouse Home and the other launchers start the same way. It uses a small program that comes with Glasshouse, `bin/homerelay`.

**On the Home button, together with Glasshouse Home.** With Glasshouse Home as the launcher, switch on **Home button opens Glasshouse Bar**, under **Navigation** on the Home tab or **Glasshouse Bar** in the TV app (off by default, webOS 4 to 10, and webOS 11 where LG's `libsystemUI.so` can be changed). Over an app, an input or TV & Radio, **Home** then opens the Bar over the picture, and pressing it again opens Glasshouse Home. **Back** closes the Bar and leaves you where you were. On Glasshouse Home itself, and when the TV is switched on, nothing changes, and holding **Home** still opens LG's Home. On webOS 11, switching it on or off restarts the TV's screen once (~35 s), as choosing Glasshouse Bar does.

**On a remote key, beside Glasshouse Home.** The Bar can also be opened by another key while Glasshouse Home or LG's Home keeps the Home button: choose **Glasshouse Bar** for a key on the [Remote tab](../../dashboard/remote.md#available-actions), such as an app button or a colour key. A press brings it up over whatever is playing, and a second press closes it. Pressed over Glasshouse Home itself, the key does nothing. Beside Glasshouse Home the **LG Home** tile is left out of the row, as **Home** opens Glasshouse Home and holding it opens LG's Home. The app is kept loaded while a key, or the Home button, opens it, and removed once none does and the Bar is not the launcher.

The Home button on the web dashboard's remote opens it too. A phone remote app that opens LG's Home directly, rather than pressing Home, opens LG's Home, as Glasshouse Bar leaves it in place. With the Magic Remote, a notch of the scroll wheel moves the row a tile, and resting the pointer near either end of the row steps it along, as on Glasshouse Home. **Smooth scrolling**, under Animations on the Home tab, applies to the Bar and the Home Assistant bar too: off, the row jumps rather than glides.

Turn on **Transparency** on the [Appearance tab](../../dashboard/appearance.md) to see more of the picture behind the bar.

On Glasshouse Bar and the Home Assistant bar, moving quickly through tiles skips the zoom animation. The highlighted tile stays enlarged.

**Clock**, under **Glasshouse Bar** on the Home tab and in the TV app, switches the time above the right end of Glasshouse Bar and the Home Assistant bar on or off (on by default). When the Home Assistant control bar has at least one entity, **Home Assistant bar tile**, under **Glasshouse Bar** on the Home tab and in the TV app, adds a **Home Assistant** tile at the end of Glasshouse Bar that opens the [Home Assistant control bar](../../HOME-ASSISTANT.md#home-assistant-control-bar).

**Inputs**, beside it, takes the inputs off Glasshouse Bar (on by default), for a bar of apps alone, as where a remote button opens the Input bar. Glasshouse Home and the Input bar keep theirs. Single inputs are hidden with the Inputs row on the Home tab. **Order on Glasshouse Bar** gives the bar one list of its own for apps, inputs, More apps and the Home Assistant tile (`barOrder` and `barHidden` in `home.json`), with the first tile highlighted as it opens. Both are empty until something is changed there, and the bar then follows the Apps row and the Inputs tab. An app or input added later goes after the tile it would usually follow. The gaps between apps and inputs show only while each kind is together. With Glasshouse Home off, the Apps row can't be put in order while the bar has an order of its own.

Point at an app or move the highlight with the arrow keys to see its name above the bar. Turn off **App labels** beside **Clock** to hide app names here and on Glasshouse Home. Input names stay visible. Switch it off to return to the original bars.

| Default | Transparency on |
| --- | --- |

## Custom launcher

A home screen of your own can take Glasshouse Home's place: a launcher you have written or downloaded, or a web page such as a Home Assistant dashboard. Everything above still applies to it. The Home and Back buttons open it, it opens when the TV wakes on Home, holding **Home** opens LG's Home, and if it stops working, LG's Home takes its place by itself.

Third-party launchers from [rorygallagher2024/glasshouse-catalog](https://github.com/rorygallagher2024/glasshouse-catalog) are browsed and installed on the **Home** tab's **Community** sub-tab (including installing an unlisted GitHub or `.zip` link when **Install app from a URL or file** is enabled). Once installed, each community launcher appears as its own card under **Choose your launcher** on the **Launchers** sub-tab.

If the launcher [offers an accent colour](../WRITING-LAUNCHERS.md#accent-colour), open **Home → Home customisation → Colours**. Choose a swatch or open the square colour picker for a custom shade. The launcher reloads with the new accent. **Restore original** returns to its default. Each launcher remembers its own choice across updates.

For launchers that [support wallpaper changes](../WRITING-LAUNCHERS.md#wallpaper), open **Home → Home customisation → Launcher wallpaper**. Choose a JPEG, PNG or WebP picture up to 25 MB, or select a colour with the swatch and press **Solid colour**. The launcher reloads within a few seconds. Prism 3D and Solstice each keep their own background across updates. **Restore original** deletes the replacement and brings back the bundled artwork.

If the launcher [has settings of its own](../WRITING-LAUNCHERS.md#settings), open **Home → Home customisation → Launcher settings**. Each change is saved at once and reaches the launcher within a few seconds, without reloading it. **Restore defaults** puts back the launcher's own values. Settings are kept across updates of the launcher and removed with it.

Launchers that [support the wheel](../WRITING-LAUNCHERS.md) follow the same **Navigation** setting. In Prism 3D 1.1.2, **Left and right** moves between tiles and **Up and down** changes rows. Web pages handle scrolling themselves.

Under **Choose your launcher**, **Custom** is dedicated to your own upload or web page. Clicking it opens its settings below:

* **Upload a launcher:** a web app as an `.ipk` package, a `.zip` of its folder, or a single `.html` file, up to 50 MB. Native apps can't be used. As with installing an app from a file, this needs **Install app from a URL or file** switched on on the [Apps tab](../../dashboard/apps.md#install-app-from-a-url-or-file), or a token.
* **Or open a web page:** an address starting with `http://` or `https://`, shown full screen. Some sites refuse to be shown inside another page; Home Assistant does unless it is told to allow it ([Writing a launcher](../WRITING-LAUNCHERS.md#a-web-page) has the setting).

You have one at a time: uploading another, or giving a web address, replaces it, and **Remove** deletes it. With Glasshouse Home already on, it takes Glasshouse Home's place as soon as it is set up. Once one is set up, clicking **Custom** makes it the TV's Home. Its settings show only while **Custom** is chosen. Choosing **Glasshouse Home** goes back and keeps the launcher for later. The TV app's **Home** section has a switch for it.

While Glasshouse Minimal, Glasshouse Bar, or a custom launcher is active, **Rows and tiles** remains on this tab for the Apps row (which apps are shown and in what order); inputs and **Hide inputs with nothing connected** are configured on the [Inputs tab](../../dashboard/inputs.md#your-inputs). Glasshouse Minimal and Glasshouse Bar follow both; a custom launcher follows them where it was written to. Glasshouse Home's other settings (Recommended, channels, background, colours, and visual options) have no effect and return when you switch back to Glasshouse Home.

> [!WARNING]
> A launcher can do anything on the TV that Glasshouse can, so only use one you trust.

[Writing a launcher](../WRITING-LAUNCHERS.md) covers making one: what Glasshouse adds to its page, and the calls for listing and opening the TV's apps and inputs.
