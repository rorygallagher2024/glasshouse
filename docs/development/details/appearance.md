---
search:
  exclude: true
---

# Appearance in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Appearance](../../dashboard/appearance.md).

## Overview

The **Appearance** tab, `/?tab=appearance`, sets how Glasshouse looks over the picture. **Colour** and **Transparency** apply to [Glasshouse Bar](../../dashboard/launchers.md), the [Input bar](../../dashboard/inputs.md), the [Home Assistant bar](../../HOME-ASSISTANT.md#home-assistant-control-bar), the [card a Home Assistant tile opens](../../dashboard/home/rows.md#home-assistant), update prompts, camera notifications, Now playing cards on web and QML screen savers, a [question from Home Assistant](../../HOME-ASSISTANT.md#8-ask-a-question-on-the-tv), the [app switcher](../../dashboard/remote.md) and [Glasshouse Settings](../../dashboard/settings-panel.md). The two pictures at the top show each choice as you make it.

* **Colour:** **Graphite** (the default), **Blue-grey** or **Black**. Black is pure black, with an outline around what is selected in place of a white fill, for less wear on an OLED panel. Glasshouse Home uses it too, for the Home Assistant row, app cards without artwork and the tiles in [Alternative View](../../dashboard/home/look.md#layout). So do the **Dial** and **Slim bar** [volume displays](../../dashboard/audio.md#volume-display), the horizontal bar of a [Brightness button](../../dashboard/remote.md) and, on webOS 11, the sound system's volume. LG's own volume bar stays as it is. The [TV guide, playback banner and menus](../../dashboard/iptv/index.md) use it as well.
* **Transparency:** Lets the picture show through. Glasshouse Settings keeps a darker background so its text stays readable. The TV & Radio playback banner and channel list are as dark, and the TV guide can [keep the channel playing behind it](../../dashboard/iptv/index.md) while this is on. Highlighted tiles, app artwork and the volume and Brightness displays stay solid. It works with Graphite and Blue-grey, and is off by default. Black is always solid.
* **Animations:** On webOS 4 and 5, and on webOS 11 and newer, off by default. webOS 4 drops a few frames. webOS drops frames while it brings an overlay's window up, and on a C2 (webOS 9.2.2) sliding in made the bars slower to use, so other versions get the switch only once they are seen to run well (`animates` in `compat.js`). Without the switch nothing changes: the overlays appear at once, and in TV & Radio the channel list slides in and the playback banner fades in. With it off, those two appear at once as well. On, Glasshouse Bar, the Input bar, the Home Assistant bar and the app switcher come up from below and Glasshouse Settings slides in from the right. The card of a Home Assistant tile comes up from below too, on Glasshouse Home and on the Home Assistant bar, which goes down off the screen as it does. In TV & Radio the channel list and its menus slide in from the left, the playback banner from below and the guide's menu from the right. An overlay waits out of sight until its window is up, for 150 ms at most, as a transition runs its time out in a window that is not. webOS keeps a new window back until its page has drawn text or a picture, so the Input bar and Glasshouse Settings draw a dot nobody sees while they wait. The bars and Glasshouse Settings are loaded ahead with the choice as it was, so one follows a change from its second opening. The volume and Brightness displays, cameras, and the questions Home Assistant asks are left as they are.
* **LG's notifications in this look:** On webOS 5 to 10, off by default. The messages LG's own software shows in the corner, such as HDR and Dolby Vision, take the colour chosen above, white text, rounder corners and a slightly larger icon. What they say, when they show and how they slide in stay LG's, as does their thin border. They are always solid. The key filter changes the values LG's compositor holds for them, so it goes in even with no button changed. Switching it off puts LG's values back at once, and a restart of the TV has them back until the filter runs (`glasshouseNotices` in `levelbar.js`). webOS 4 has no such style to change, and webOS 11's key filters run outside the compositor.
* **Magic Remote pointer:** On by default. Off, the pointer is hidden on Glasshouse Home and in TV & Radio, whichever launcher is on, and a click is OK on the highlighted tile. It comes back while Glasshouse Bar, the Input bar, the Home Assistant bar or Glasshouse Settings is over them.

| Default | Transparency on | Black |
| --- | --- | --- |

**Screen glow**, under **This dashboard**, lights the top of the page with the colours on the TV's screen. It is set for each browser, and is also in the sidebar's **Preferences**. [Screen glow](../../dashboard/index.md#screen-glow) has the details.

Colour, Transparency and Magic Remote pointer are in the [TV app](../../apps/tv-app.md) as well, under **Appearance**, and are part of a [backup](../../dashboard/server.md).

Text colours, the accent, wallpapers and animations belong to Glasshouse Home, and are on the [Home tab](../../dashboard/home/index.md) under **Colours & wallpaper**.
