---
search:
  exclude: true
---

# Glasshouse Home in detail

How each part of the **Home** tab and Glasshouse Home behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Glasshouse Home](../../dashboard/home/index.md). For how the code is put together, read [Internals](../../IMPLEMENTATION.md) and [Home and the bars](../home-design.md).

## Overview

The **Home** tab chooses what opens when you press **Home** on the remote, described under [Launchers](../../dashboard/launchers.md), and sets up **Glasshouse Home**, the home screen this page is about: an ad-free replacement for LG's, with your own background, rows of apps, inputs and channels, [IPTV](../../dashboard/iptv/index.md) and Home Assistant.

## What is on screen

Glasshouse Home follows the TV's menu language automatically. After a change, allow about a minute for Home to refresh. If the IPTV player, guide or channel picker is open, or tiles are being arranged, the refresh waits until that finishes. An explicit language choice takes precedence.

**Glasshouse Home** displays a clock and date (following the TV's 12-hour or 24-hour time setting), the last active source or app, and its rows (any row with no visible items is automatically hidden). When there are more rows than fit, they scroll to keep the focused row in view:

While another app or the screen saver covers Home, the wallpaper, programmes and app list wait for Home to return. The clock keeps time under the screen saver and is set as Home returns from another app, so it is current as soon as Home appears. An open guide and the IPTV player keep their usual updates.

Each minute, Home advances channel progress bars in place. It still refreshes the rows when listings change or when sport, IPTV or radio can change programme independently.

### Apps

Installed applications with native icons, saved web pages, and quick tiles for **Notifications**, **Search**, **AirPlay** and **LG Home**. Promotional clutter starts hidden, and apps can be reordered, hidden, or grouped into a **More apps** folder.

### Magic Remote & navigation

Hover to focus, click to open, and rest near row edges to glide across off-screen tiles. Home remembers the focused tile and scroll position when you return from an app. **Up** and **Down** move to the tile directly above or below.

Under **Behavior & startup → Navigation**, choose **Magic Remote wheel**. Minimal and uploaded launchers show **Navigation** directly. **Up and down** moves between rows, like the arrow keys. **Left and right** is the default.

With **Left and right**, turn the wheel to scroll a long row one tile per notch. When the whole row fits or the pointer is off, the highlight moves instead. It stops at either end. Press the wheel to open the highlighted tile, or move the pointer to choose another.

### Inputs & connected devices

Displays the TV tuner, HDMI ports with device icons, AV and Component inputs where the TV has them, HDMI-CEC devices behind receivers, and discovered Media Servers, USB storage, AirPlay, Screen Share, and All Inputs tiles. Configured on the [Inputs tab](../../dashboard/inputs.md#your-inputs). See [Inputs and connected devices](#inputs-and-connected-devices).

### Channels

Favourite live broadcast TV channels added from the dashboard or TV app, showing current programme details from the TV guide when available. IP channels in Live TV, such as LG Channels', are listed too, unless the Privacy tab's blocker blocks LG Channels (the **Everything** level, or your own list). They open in LG's Live TV, or in Glasshouse where [**Open TV channels in**](../../dashboard/iptv/sources.md#the-tvs-own-channels) is set to it.

### IPTV

The channels of your IPTV lineup put on Home, chosen on the dashboard or from the row itself, with logos and what is on now and next. See [IPTV](#iptv).

### Sport now

Today's events on the IPTV channels that are named after the one event they carry, as a sport provider's often are: those on now first, then those still to come. Shown only while there are any. See [Sport now](../../dashboard/iptv/guide.md#sport-now).

### Recommended

Shows continuing titles and recommendations from installed streaming apps (such as Netflix, Prime Video, Disney+, and YouTube) as a row of cards below Apps. Off by default. See [Recommended row](#recommended-row).

### Home Assistant

Control your home from Home: a row of your Home Assistant lights, switches, thermostats, fans, blinds, locks and scenes, with sensors shown as readings. **OK** toggles, holding **OK** opens the entity's card with its last 24 hours and every choice it offers, and the step buttons, or **Ch +** and **Ch -**, dim or adjust. Off by default. See [Home Assistant row](#home-assistant-row).

### Recent apps (Back button)

Press **Back** on Glasshouse Home for the [app switcher](../../dashboard/remote.md#app-switcher). It shows recent apps and inputs with the last preview webOS saved. Press **OK** to switch, **Down** then **OK** to close one app, or **Up** then **OK** to close all eligible apps in the strip. On webOS 2 to 4, **Back** closes Home and returns to the input behind it, and opens the switcher only where there is none, such as after switching the TV on with **Start on Glasshouse Home**. A remote button can open the switcher at any time. The key that ends the screen saver over Home only wakes the screen, so **Back** there leaves the strip closed and **OK** opens nothing.

**Home → Behavior & startup → App switcher** holds its settings:

* **Back on Glasshouse Home** (`backAction` in the layout): **App switcher** opens it, **Straight to the last one** goes to what was on last, and **Nothing** leaves Home as it is. A remote button set to the switcher opens it in all three, and on webOS 2 to 4 **Back** still closes Home for the input behind it. With nothing to go back to, **Straight to the last one** opens the switcher.
* **Ask first** (`backAsk`, off), for **Straight to the last one**: the strip opens with that one card, **OK** goes there and **Back** stays on Home.
* **Inputs in the app switcher** (`switcherInputs`, on): HDMI inputs and Live TV as cards.
* **Last channel in the app switcher** (`switcherChannel`, off): the channel's card, below, and **Last watched** or **Last opened** on the first card.
* **Recent apps**: apps kept out of the switcher.

The two card settings change what the switcher lists, not where **Straight to the last one** goes.

Switched on, the IPTV channel watched last has a card of its own, sorted in by time: behind the apps and inputs that were in front since, and first where none was. **OK** plays it in Home, asking for its PIN as a channel tile does. The card shows the channel's logo, or that of the same station on another source, and otherwise its name. The channel is forgotten when the Glasshouse server restarts, and the **App switcher** button on the remote offers no channels.

### Picture details plate

When **Picture details** is switched on, a top-right badge shows the active picture preset, OLED light / backlight level, and signal format, live HDMI resolution, refresh rate, chroma, bit depth, HDR format, and VRR, or the last video format played in an app.

### Live preview

Hovering an input, TV channel, or IPTV tile displays a live video preview beside the clock or directly within the tile, along with current signal and programme details. Silent unless **Preview sound** is on. Off by default. See [Live preview](#live-preview).

An in-tile preview follows the row once per scrolling frame. A jump without animation moves the preview immediately.

### Weather badge

Displays current temperature, condition icon, and location level with the clock, sourced from Home Assistant or Open-Meteo. See [Weather badge](#weather-badge).

### Home Assistant: board

A short list beside the clock that Home Assistant sends, such as today's matches from a sports integration, a few lines at a time. See [Home Assistant: board](#home-assistant-board).

### Home Assistant: values at a glance

Up to four short lines from Home Assistant beside the clock: the next bin collection, a parcel on its way, a share price. Each reads an entity picked on the dashboard, or an automation sends them. See [Home Assistant: values at a glance](#home-assistant-values-at-a-glance).

### Badges & labels

Customizable status badges across rows: **Last watched** (top banner and active input highlight), **App count** (e.g. "4 of 18 shown"), **App labels** (show or hide app names beneath icons), **CEC addresses** on input tiles, and **Channel logos** for IPTV. See [Badges and labels](#badges-and-labels).

### Rows along the bottom

Positions rows along the bottom of the screen (similar to LG's built-in launcher) instead of centered, scrolling subsequent rows into view as you navigate down. Off by default. See [Layout options](#layout-options).

### Centred rows, clock position and icon shape

Centres the apps and inputs of each row that fits on screen, places the clock on the left, in the centre or on the right, and gives the apps' icons another shape, such as a circle or a squircle. See [Layout options](#layout-options).

### Alternative View

A compact layout featuring rounded translucent tiles, a smaller clock on the right, and status indicators aligned horizontally. Can be combined with **Rows along the bottom** for a minimalist home screen. See [Layout options](#layout-options).

### Animations

Independent switches for motion and transitions: smooth row scrolling, wallpaper drift, cross-fades between times of day, sliding panels, and smooth fade transitions when opening apps or inputs. See [Animations](#animations).

### Colours & themes

The colour of the tiles in Alternative View and the Home Assistant row, **Graphite**, **Blue-grey** or **Black**, is on the [Appearance tab](../../dashboard/appearance.md), as the bars and Glasshouse Settings share it.

Seven built-in colour presets (starting with **Pure white**), plus custom **Text**, **Accent** and **Tile highlight** colour pickers. The accent colour frames focused tiles and marks active sources; **Tile highlight** sets the fill behind focused tiles (and, in **Alternative View**, a shaded fill behind unfocused tiles) in place of the default fill, and can also be stepped through presets on the TV app.

## Inputs and connected devices

The standard layout fits four inputs across the screen. Each HDMI device shows its port and connection status below its name.

The **Inputs** row displays the TV's tuner, HDMI ports, and connected media/casting sources:

* **Live TV tuner:** A **TV** tile comes first on TVs with channels tuned, showing the last active channel; selecting it opens Live TV, or plays the channel it shows in Glasshouse where [**Open TV channels in**](../../dashboard/iptv/sources.md#the-tvs-own-channels) is set to Glasshouse.
* **TV Guide:** With channels tuned and no IPTV playlist, a **TV Guide** tile beside it opens Glasshouse's guide to [the TV's own channels](../../dashboard/iptv/sources.md#the-tvs-own-channels). It can be moved and hidden like an input. With a playlist, the IPTV row's guide tile has these channels too, and this one goes.
* **HDMI ports and CEC devices:** Each HDMI port is listed, alongside separate tiles for connected HDMI-CEC devices discovered through an AV receiver or soundbar (for example, *"HDMI 2, through STEREO 70s"*). A receiver listed as both a tuner and an audio system at the same address and under the same name appears once. Selecting a CEC tile wakes the device and switches intermediary receivers to that source.
* **Media servers, USB, AirPlay & Screen Share:** Attached USB storage, AirPlay, Screen Share, LG's All Inputs / Home Hub, and (when **Show media servers** is switched on under [Inputs](../../dashboard/inputs.md#your-inputs)) discovered DLNA media servers are offered alongside your HDMI inputs. Screen Share opens Home Hub's guide to sharing a phone's screen, and is offered only where Home Hub has that guide: LG's Screen Share app itself opens only while a phone is connected. Where AirPlay is also on the Apps row, Glasshouse Bar shows it there only, so hiding it there hides it from the Bar.
* **Device icons:** Each tile automatically picks an icon matching the source or device name (console, handheld, streaming box, soundbar, disc player, PC, cable box, media server, USB, AirPlay, Screen Share, or HDMI plug), or shows [your own picture](../../dashboard/inputs.md#your-inputs).
* **Customising inputs:** Renaming, showing/hiding, reordering, and **Hide inputs with nothing connected** live on the [Inputs tab](../../dashboard/inputs.md#your-inputs) so they can be arranged whether a Glasshouse launcher or the [Glasshouse Input bar](../../dashboard/inputs.md#glasshouse-input-bar) is in use. Inputs can also be reordered and hidden directly in arrange mode on Glasshouse Home. An input keeps its name, place and hiding when the TV starts or stops listing the device on it, as many consoles and boxes drop off that list when switched off; where a port has two devices, such as a console behind a receiver, each keeps its own.

## Recommended row

The **Recommended** row surfaces content cards provided by installed streaming apps:

* **Content cards:** Displays titles that apps put on LG's Home, such as Netflix's *Continue watching*, Prime Video picks, Disney+, HBO Max, and YouTube, with each app's artwork (`image` when valid, otherwise `image_4k`), title, and category. Pressing **OK** opens the app directly at that title.
* **App-specific filtering:** When an app is focused in the Apps row (via remote keys or pointer), the Recommended row filters to show only cards from that service (*From Netflix*), accessible by pressing **Down**. When focusing a tile with no recommendations (such as an input or LG Home), cards from all apps are shown in the Apps row's order. Hidden apps show no recommendations.
* **Row positioning:** The row appears under Apps by default and can be reordered like other rows, though individual cards within it are ordered by the respective streaming apps.
* **Privacy:** Artwork is loaded directly from each app's own servers, as on LG's Home; no extra telemetry is sent.
* **Availability:** Switched off by default in the Recommended row settings on the dashboard or TV app. Supported on webOS 10, webOS 11 (verified on an OLED65C45LA, 11.2.0) and webOS 4.10; on TVs where the system reports no app recommendations (such as a C2 on webOS 9.2), the row remains hidden and the switch indicates none are available.

## Home Assistant row

When Glasshouse is connected to Home Assistant and at least one entity is configured in the [Home Assistant control bar](../../HOME-ASSISTANT.md#home-assistant-control-bar) on the **Home Assistant** tab, a **Home Assistant** row toggle appears under **Rows and tiles** on the web dashboard and under **Rows** on the TV app (off by default).

The selected tile has a light background, like the Home Assistant bar. Device names and readings line up across the row, with level indicators along the bottom.

* **Shared entity list:** Displays and controls the same entities configured for the control bar (`habar.json`), without maintaining a separate list.
* **Sensors:** a temperature, humidity, power or other sensor shows its reading, with an icon for what it measures, and is not toggled. **OK** opens its history. A temperature sensor named `sensor.x_temperature` with a humidity sensor named `sensor.x_humidity` shows both on its tile, unless the humidity has a tile of its own.
* **History:** on the card of a sensor, or of an entity with control withheld, **Left** and **Right** change how far back the graph goes: 6 or 24 hours, and 3, 7 or 30 days for a sensor whose averages Home Assistant keeps in its long-term statistics (state class `measurement`). The arrows beside the time range can be clicked with the Magic Remote pointer too. Where a temperature shows its humidity, **Up** and **Down** switch the graph between them. A climate device keeps its 24 hours.
* **Inline control:** **OK** or clicking a tile toggles a switch, light, climate device, cover, or lock, or runs a scene, script, or button (a climate device switched back on returns to the mode it was in, such as drying, and its tile names it as a state, **Drying**, where the card's buttons say what each mode does, **Dry**); clickable step buttons on focused adjustable tiles (**−** and **+**, or **▼** and **▲** on a cover, here and on the Home Assistant bar) or **Ch +** / **Ch -** on the remote adjust brightness, fan percentage, cover state, or target temperature while leaving **Up** and **Down** for row navigation. Where **Ch +** and **Ch -** are set to **Brightness up** and **Brightness down** on the [Remote](../../dashboard/remote.md) tab, they step the tile in focus instead while one that steps has focus, and set the TV's brightness everywhere else. A tile gives its state first and then how far, as **Closed · 0%** on a cover and **On · 64%** or **Off · 0%** on a dimmable light or a fan, and a climate device what it is doing and the room's temperature, **Heating · 21.0°**, with its target under them.
* **Cameras:** **OK** on a camera's tile shows its picture. The camera app is made ready as the tile takes focus, so the picture comes sooner, and closes itself after 90 seconds unused.
* **Entity card:** Holding **OK** on a tile (with the arrows or the Magic Remote pointer), or clicking a light's colour dot, opens the entity's card in the middle of the screen: its name and state, its choices, and its last 24 hours from Home Assistant's history. It follows the [Appearance](../../dashboard/appearance.md) tab's **Colour** and **Transparency**, and the [Home Assistant bar](../../HOME-ASSISTANT.md#home-assistant-control-bar) opens the same card. **Back** closes it. Holding **OK** on a camera still opens Arrange mode, as **OK** already opens its card.
    * **Light:** a switch beside its name, a brightness slider, and, side by side under it, **Colour** (swatches, a colour slider and saturation) and **White** (presets and a slider within the bulb's Kelvin range), as far as the light has them.
    * **Climate device:** its target temperature between **−** and **+**, in the entity's own steps and range (two, heat to and cool to, where it keeps a range), its modes, and, where it has them, its fan modes, vertical and horizontal swing, a target humidity slider and its presets (named air direction where they are a Mitsubishi i-See sensor's). What it is doing, the room's temperature and its humidity are under its name.
    * **Cover:** a slider where its position can be set, and open, stop and close.
    * **Fan and switch:** a switch beside its name, and a speed slider on a fan that has one.
    * **Lock, scene and script:** a lock locks and unlocks, and a scene or script runs.
    * **Sensor, or an entity with control withheld:** its state and history only, with a taller graph for a reading in numbers.

    The arrows move between the choices, and **OK** picks one. **Left** and **Right** move a slider, a percentage in fives, and step a target temperature. **Ch +** and **Ch -** move the slider in focus by one, faster while held, the pointer sets one where it clicks, and the Magic Remote's wheel moves the one under the pointer. The value goes to Home Assistant once the slider rests.

    A reading in numbers is drawn as a line, with its lowest and highest above it; a climate device's target is a dashed line. Anything else is a band of its states, with how long it was on, or open, in the day. History is read from Home Assistant at most every five minutes per entity and span, a sensor's from its statistics where it has them. The hint under the graph follows **Button hints** on the Home Assistant tab.

## Search

> [!WARNING]
> **Sends queries to LG's search service:** Enabling **Search** sends typed search queries to LG's cloud search service (`com.webos.service.nlpmanager` / `*.nextlgsdp.com`, the same backend used by LG's built-in Search app), and to your own Jellyfin servers where any are saved, and nowhere else. It is **off by default** so nothing leaves the TV unless explicitly switched on.

When switched on under **Home** on the web dashboard or in the TV app's Home section, **Search** adds a mark in the left margin beside the rows: **Left** from the first tile of any row reaches it, and **Right** goes back. **Search at the top** puts a **Search** bar in the middle at the top of the screen instead: **Up** from the top row reaches it too, and **Down** goes back. **OK** opens a search panel over the left of Glasshouse Home for films and series, typed on the TV's keyboard. While the keyboard is up the titles are single lines, with the icons of the apps that have them; once it closes each shows its poster, year, running time and apps. Editing the query clears the previous titles immediately. Up and down move between titles, left and right between apps, and OK opens the app at that title. A series opens at its start where the app allows: Prime Video and HBO Max at its first season, Disney+ and BBC iPlayer playing its first episode, Netflix at the series; Apple TV opens its latest episode. With an [IPTV](../../dashboard/iptv/guide.md) lineup, its channels and the guide's programmes that match come first, searched on the TV. Titles only on apps the TV does not have are counted, not listed, and trailers, teasers and sneak peeks are never shown or opened. Back closes the keyboard, then the panel. Coming back from an app opened there within 30 minutes, without the TV having been switched off, finds the panel as it was left. Switched off, the mark goes and nothing typed leaves the TV.

**Jellyfin servers**, under **Search** on the web dashboard, adds the films and series on your Jellyfin servers to the results, opened in Litefin at the title. Add a server with its address, such as `http://192.168.1.10:8096`, and an API key made in Jellyfin's dashboard under **API keys**; adding checks that the server answers. A key can be up to 2048 characters without spaces, quotes or backslashes, as Jellyfin-compatible servers such as AIOStreams give longer ones than Jellyfin. The saved servers, up to five, are listed below by name and address, each with **Remove**. Adding an address already saved with the key left blank keeps its key. A title on Jellyfin and on LG's apps is one result, with Litefin beside the other apps. The keys stay on the TV and are never shown on the dashboard. Litefin is needed on the TV: without it the servers' titles are not shown, and the section says so. LG's titles wait at most a second for the servers once they come, so a server that is asleep or off doesn't hold up Search; its titles are left out of that search. A server on `https://` needs a certificate from a public authority such as Let's Encrypt, which older TVs check against Glasshouse's own root certificates; one the server signed itself is refused, and adding it says so.

LG's search needs the TV online and LG's search server (`gb.nextlgsdp.com` on a TV in the UK) reachable. Where the ad blocker blocks that server, on **Everything** or through an uploaded hosts list, the mark is hidden on Glasshouse Home and the **Search** switch is greyed on both dashboards, with a note saying what blocks it. The switch keeps its setting, and search comes back when the blocker is set to **Ads & telemetry** or off. With a Jellyfin server saved, search stays available while LG's is blocked: only the servers are asked, and nothing is sent to LG. Results then wait for every server, up to its timeout.

## Background

The **Background** section chooses what is behind Glasshouse Home, and shows only the settings for that choice:

* **None**, the default: a pure `#000` OLED black, which leaves the TV's [screen saver](../../dashboard/screen-savers.md) untouched.
* **Pictures**: a picture for each part of the day, or your own pictures in a random order.
* **Animated**: light that moves slowly behind the rows.

The TV app's **Background** row moves through the three with OK, followed by the rows for the one chosen.

### Pictures

A picture for each of four times of day: **Morning** (06:00 to 11:00), **Afternoon** (11:00 to 17:00), **Evening** (17:00 to 21:00) and **Night** (21:00 to 06:00), or a collection of your own shown in turn. There are four to choose from:

* **Landscape**, a loch at four times of day, and **Abstract**, four flowing abstract pictures. A set is downloaded to the TV when it is chosen, about 820 KB, from [glasshouse-wallpapers](https://github.com/rorygallagher2024/glasshouse-wallpapers), so it adds nothing to the Glasshouse download. Only the chosen set is kept on the TV.
* **Your own**: pictures uploaded from the browser, one for each time of day. They are kept while a set or another background is chosen, and come back with **Your own**. Uploading a picture chooses **Your own**.
* **Your own, shuffled**: up to 50 pictures uploaded from the browser, shown one at a time in a random order. Each comes round once before any comes again, and never the same one twice running. They are kept while something else is chosen, and adding one chooses **Your own, shuffled**.

The web dashboard shows the day as a strip from midnight to midnight, each time of day filled with its picture across its hours and a marker at the time now, and below it each time of day as a small Glasshouse Home: its picture behind the clock in the chosen text colour, so how readable the clock will be shows before it is on the TV. The time of day showing now is marked **Now**.

With **Your own** chosen:

* Choosing a time of day, on the strip or its preview, or dropping an image on it, sets its picture. JPEG, PNG and WebP images up to 25 MB are taken; the browser scales each to fit 1920 × 1080 as a JPEG before saving it to `/var/lib/tvweb/home-wallpaper-uploads` on the TV.
* **Replace** and **Remove** under a time of day change or remove its picture alone; one without a picture is black.
* **Remove all** takes every picture away.

With **Your own, shuffled** chosen, the times of day give way to the collection:

* **A new picture every** sets how long each stays: 1, 5, 10 (the default), 15 or 30 minutes, or an hour. The next comes with the usual cross-fade. A picture stays while Home is out of sight, and the next waits for Home to be back on screen, so one is never changed unseen.
* **Add pictures**, or images dropped on it, takes several at once, uploaded one after another; under it, how many there are of the 50. Each is prepared as for the times of day and saved to `/var/lib/tvweb/home-wallpaper-shuffle` on the TV under a name made there.
* **Remove** under a picture takes it alone, and **Remove all** the whole collection.
* Each picture shows through the black as much as the time of day's own would, more in the day and less at night.

The TV app's **Pictures** row moves through the sets and your own with OK. With **Your own, shuffled**, **A new picture every** follows and moves through the intervals; the pictures are added on the web dashboard.

### Animated

Seven moving backgrounds, each drawn in place of the pictures:

* **Light waves**: soft bands of light with a bright thread along their edges, as on a games console's home screen.
* **Particles**: soft lights rising and twinkling.
* **Aquarium**: a tank seen through its side, with light from the surface, fish at every depth, waving weed and rising bubbles.
* **Aurora**: curtains of light hanging from the top, their lower edges swaying.
* **Glow**: a few large, soft pools of colour drifting and blending where they meet.
* **Constellations**: points of light drifting slowly, joined by fine lines while they are near one another.
* **Ripples**: a still surface where now and then a drop falls and spreads in thin rings.

An animated background keeps the TV busy while Glasshouse Home is on screen, and moving around Home can be less smooth, more so on older TVs, where it moves a little less often to make up for it. The animation pauses while an app, an input or the screen saver covers Home. It resumes when you return from an app or input, or within a second of the screen saver ending. With reduced motion asked for it is a still picture.

Its colours: **Time of day**, the default, follows the four times of day, and the aquarium dims in the evening and at night; five presets, **Night blue**, **Sunset**, **Emerald**, **Ember** and **Silver**; or **Your own**, a background and a light colour picked on the web dashboard. In the aquarium they are the water and the light through it. The TV app's **Animation** and **Background colours** rows move through the choices with OK.

### Video

Plays videos behind Glasshouse Home, and in the **Video** screen saver. Enter links in the box, one per line, and press **Save videos**: [Which video links work](#which-video-links-work) says what to enter. Up to 50 videos play, muted, streamed by the TV as they play and never copied to it. Links are read again only when **Save videos** is pressed; the other settings below save as they are changed. **Random order** plays every video once, in a new order each time round, before any plays again; otherwise they play in order and repeat. Home's existing darkening setting applies over the video.

**Captions** show each scene's name, and what is in view as it plays, where a [playlist](#which-video-links-work) gives them; a plain video link has none. They can be switched off, placed in any corner, made one of four sizes and set in Outfit or Manrope. They show on Glasshouse Home in its text colour (see Colours) and on the Video screen saver, whose clock, date and weather are set on the [Screen savers](../../dashboard/screen-savers.md) tab.

While an IPTV channel, a TV channel or an input plays in a tile or full screen, the video wallpaper stops and gives the TV's video decoder to it, and starts again when it ends.

When the TV's screen saver is due, the video fades out and stops, so the screen saver can come on: LG's screen saver never starts over a playing video, which would leave Home's clock and tiles on screen for as long as the TV stays on. Where the TV keeps its screen saver time in LG's settings, as webOS 10 does, the video plays until that time and Home then starts the screen saver itself, since the TV's own timer does not run while a video plays. Elsewhere the video stops after two minutes without a key or the pointer, and on a B8 (webOS 4.4) and a C2 (webOS 9.2) the screen saver followed about two minutes later. Any key, the pointer, or coming back to Home plays the video again. With **Keep the preview on**, the preview still plays on a focused input or channel tile, but is not kept over the video elsewhere, as both cannot have the decoder.

#### Which video links work

Two kinds of link go in the box, and both can be mixed:

* **A link to a video file**, such as `https://example.com/videos/beach.mp4`. It has to be the file itself, not a page with a video on it: a YouTube, Vimeo or Google Drive page does not work. The TV fetches it, so it has to be reachable from the TV, on the internet or on your own network. On your network that can be a NAS or any computer that serves files over HTTP, or Home Assistant, which serves a file in its `www` folder at `http://<home-assistant>:8123/local/<file>`. MP4 or MOV files in H.264 play on every webOS TV, and most also play HEVC (H.265). 1080p is the safe choice: 4K needs a network and TV that keep up.
* **A link to a playlist**: a JSON file in the format Apple TV uses to list its aerial screen savers, which Aerial (macOS) and Aerial Views (Android TV) read too. Each video in it adds one to the list, with its scene's name as a caption, and, where it has them, captions that change at set points in the video. A playlist like this one adds a single video:

    ```json
    {"assets": [
      {"accessibilityLabel": "Greenland",
       "url-1080-H264": "https://example.com/videos/greenland.mov",
       "pointsOfInterest": {"0": "Over the ice", "20": "Past the ridge"}}
    ]}
    ```

    `accessibilityLabel` (or `title`) is the scene's name, and `pointsOfInterest` the captions, each at the second it starts. For the video, the first of `url-1080-H264`, `url-1080-SDR`, `url-1080-HDR`, `url-4K-SDR`, `url-4K-HDR` and `url` is played. The list is `assets` or `entries`; other fields are ignored.

    The playlists Apple publishes are a poor choice: in November 2026, almost every video in the two at `sylvan.apple.com` had been removed. A playlist you write or keep yourself, with links that work, is the reliable way.

Links with a user name or password in them are refused, and so is anything other than `http` and `https`. When a video does not play, the next one is tried.

### Darkening

**Darkening** sets how much the background is darkened behind the clock and the rows, which keeps them easy to read on a bright picture. It is 100% by default; the web dashboard's slider goes down in steps of 5% to **Off**, which shows the picture as it is, and the TV app's **Darkening** row steps through 100%, 75%, 50%, 25% and Off with OK. Behind an animated background it is lighter, as these are dark already. With **None** chosen it is not shown.

## Arranging

Rows and tiles can be arranged from the **web dashboard**, the **TV app**, or **directly on Glasshouse Home**:

* **On the TV screen:** Hold **OK** on any tile to enter arrange mode. Press **OK** to pick a tile up and use the D-pad (**Left/Right** to move a tile, **Up/Down** to reorder rows), or put it down and press **Up** from the top row or **Down** from the bottom row to reach the bar at the foot of the screen (**Up/Down** returns to the row), which names the keys that work at that moment. Press **Red** (or **Back** while held) to hide/show a tile or remove a channel, **Green** to move an app into or out of **More apps**, and **Yellow** or the bar's **Reset** and **Done** buttons to reset or finish.
* **Hiding a whole row:** In the web dashboard, each row under **Rows and tiles** has a **Shown** / **Hidden** switch beside **Row up** and **Row down**. A hidden row is left off Glasshouse Home whatever its tiles, and shows dimmed while arranging so it can still be moved. **Reset the layout** shows every row again.
* **More apps:** Apps that should not take up the Apps row can go into a folder instead of being hidden. While arranging, focus an app and choose **More apps** in the bar at the foot of the screen (or press the green button), which puts it in or takes it out. The Apps row then ends with a **More apps** tile showing the first four icons; **OK** opens every app in it as a grid, and **Back** or **Home** closes the grid. The LG Home tile can go into the folder too. Hiding an app takes it out of the folder, and **Reset** empties the folder. In the web dashboard's Home tab, each app in the Apps row has a choice of **Shown**, **In More apps** or **Hidden**.
* **Row ordering (`Your order` vs `Last opened`):** Each row can be set to stay in a fixed custom order (**Your order**) or automatically move the most recently used app, input, or channel to the front (**Last opened**, keeping **LG Home** pinned at the end). The Channels row also offers **Last watched, then random**, set on the web dashboard: the channels watched last come first, and the rest follow in a random order that changes once a day. With no channel added, it fills the row from all channels but radio, up to 40.
* **Apps, Channels, Recommended & IPTV:** In the web dashboard, the Apps row groups apps under **Shown**, **More apps**, and a collapsed **Hidden** section; apps can be renamed inline, moved between those sections, or reordered within **Shown** and **More apps** by dragging a card's bottom-left grip or using its arrows. Inputs are configured on the [Inputs tab](../../dashboard/inputs.md#your-inputs), and live TV channels are added by name or number under **Add channels** and removed when no longer needed.

In the TV app's Home section each row has one entry, in the rows' order, with
what it holds beside it: **7 of 9 shown**, **10 on Home**. While an entry is
chosen, the panel beside the list names the row's first tiles. **OK** opens
the row's own list: its tiles, its order, and the settings that change only
that row, such as **App count** and **Search** for Apps and **CEC addresses**
for Inputs. **Back** returns to the entry. **Animations** and **Row order and
reset** are lists of their own too.
The Apps preview shows **More apps** in place of the apps inside it; those
apps are labelled **In More apps** in its list. Hidden app, input and channel
rows are labelled **Hidden**.

## Home customisation

The Home tab's **Home customisation** section holds what applies to whichever Home is the TV's, grouped under headings. While Glasshouse Home is active, **Starting layouts** at the top offers four one-click presets, and a bar underneath switches between **Rows & tiles**, **Colours & wallpaper**, **Behavior & startup** and **IPTV**:

### Starting layouts

Four presets apply layout and appearance bundles in one click without changing your apps, inputs, channels, wallpapers or startup settings:

* **Classic:** Left clock, all rows, app labels on, and full darkening.
* **Bottom Dock:** Centred clock and squircle app icons docked along the bottom with lighter darkening (`45%`) and no input or channel rows.
* **App Cards:** Wide app cards with `40%` card transparency and focus pulse glow, leaving the channel and recommended rows off.
* **Full Dashboard:** Live preview, picture details and every row switched on (including the Home Assistant row where entities are set up).

Every setting remains editable afterwards, and **Undo** puts the previous visual settings back.

* **Starting up** (above **Home customisation**, applying to whichever launcher is active): Open Home at power-on (all launchers), plus Let LG's Home open at power-on, Unresponsive remote control after a wake, and Hide LG's Home while any takeover launcher (Glasshouse Home, Minimal, Community, or Custom) is active.
* While Glasshouse Home is on:
    * **Layout:** Alternative View, Rows along the bottom, Centre the rows, Space under the clock, Clock position, Icon shape.
    * **Navigation:** Return to the last input when an app closes, wheel direction and sounds for pointer and button navigation.
    * **Shown on Home:** Clock and date, Last watched, App count, App labels, Apps as cards, App icons fill the tile, Card transparency, Pulse on the app in focus, Weather, Remote battery, Picture details, CEC addresses.
    * **Live preview:** Live preview, with Preview sound, Keep the preview on, Preview in the tile and Preview size once it is on.
    * **Search.**
    * **Animations:** Fade in and out, Wallpaper drift, Wallpaper cross-fade, Smooth scrolling, Sliding panels.
* While LG's Home is: **Home screen layout** and **Hide home screen system apps** (with **Open Home at power-on** in **Starting up** above).

Each appears where the TV has it. A TV Glasshouse Home is not offered on still has the Home tab for these; there it holds Open Home at power-on and whichever of LG's Home options the TV has. The TV app's Home section has the same rows.

### Rows & tiles

Which rows show, their order and their tiles are set with [Arranging](#arranging), on the TV or the dashboard.

#### Layout options

The **Layout** section configures the on-screen placement of rows and status elements:

* **Clock and date:** Displayed by default in the upper left; if switched off, its space remains reserved so rows do not jump.
* **Clock position:** Where the clock and date sit in the top strip: **Default** keeps each view's own place, on the left, or on the right in Alternative View; **Left**, **Centre** and **Right** fix it there in either view. In the centre, Last watched stays on the left and the weather, values at a glance, the board and the preview share the space to the right of the clock: the weather's place line, values at a glance and the board narrow with an ellipsis, and beside the standard view's large weather values at a glance and the board may have no room left. The picture details beside the preview are left out there.
* **Centre the rows:** Off by default. Switched on, the apps and inputs of a row that fits on the screen sit in the middle of it rather than from the left, and row titles are centred too. A row with more than fits still starts at the left and scrolls as before.

* **Icon shape:** The outline of the apps' icons: **Default** (Glasshouse Home's own rounded square), **Square**, **Squircle**, **Circle**, **Leaf**, **Arch** or **Drop**. With **App labels** off, a tile holds only its icon and takes the same shape, and its focus frame follows the shape on every webOS. The shapes are those of the [Hearth](https://github.com/rudra-avatar/Hearth) launcher ([MIT](../../licenses/hearth-MIT.txt)). Not used with **Apps as cards**, which keep their own shape.

* **Space under the clock:** Off by default. Switched on, the first row keeps some space below the clock when there are more rows than fit on the screen, rather than starting right under it, and the last rows wait below the screen until moved down to. When the rows only just fit, it uses the free space there is, so they all stay on the screen; with fewer rows they are centred as before. No effect with **Rows along the bottom**.

* **Rows along the bottom:** Places the rows along the bottom of the screen (as on LG's launcher) rather than in the middle. The row in focus sits at the bottom and subsequent rows wait below the screen: moving down scrolls the rows up by one. Off by default.

* **Alternative View:** A compact layout with a smaller clock on the right, status badges to its left, and rounded, translucent tiles. The selected app icon, input or channel has a light background and dark text unless a custom **Tile highlight** is set. Row titles show only while arranging, so **App count** is greyed out. Off by default, and works with **Rows along the bottom** and the other switches:

    Disabling the clock, Last watched, and CEC addresses over the Abstract wallpaper creates a minimal interface:

#### App icons

With **Apps as cards** off, open **Home** → **Rows and tiles** → **Apps** in the web dashboard. Click an app’s icon and choose **Upload** or **Replace**. **Remove** brings back the original icon.

A square image works best. The dashboard fits the whole image into a 360 × 360 PNG. Home keeps the selected icon shape, so keep important details away from the corners. Each icon stays with its app through name changes. Wide cards keep their own artwork. The two share the storage limit in `home-icons` on the TV. Keep a separate copy of the images when backing up settings.

An app's own icon that is only a logo on a transparent background sits on the colour the app gives in its appinfo (`iconColor`, else `bgColor`), if the logo stands out from it. Otherwise a dark logo sits on warm white, and any other is drawn on the tile as it is. Glasshouse Bar does the same, except that it inverts a dark logo with no colour to sit on.

#### Card icons

With **Apps as cards** on, each card can show a wide logo of your own. Glasshouse comes with none: you add the ones you want.

* **Adding one:** under **Rows and tiles** → **Apps**, each app shows its card in place of its icon; clicking it opens a dialog with the card as Home draws it, the sizes below, **Upload** (or **Replace**) and **Remove**. A PNG, JPEG, WebP or SVG image, picked or dropped on the card, is drawn whole on a clear 640 × 360 PNG, the card's shape, before it is sent, and saved under the app's title as below, or the name chosen for it, replacing one of that name. **Remove** deletes the one the app shows. Home updates within a few seconds. The icons can take up to 64 MB together; a pack of a thousand takes about 16.
* **Where:** PNG files in `/var/lib/tvweb/home-icons` on the TV. They can also be copied there over SSH (for example `scp youtube.png root@<tv>:/var/lib/tvweb/home-icons/`), and Home shows those the next time it opens.
* **Size:** 16:9, at most 1280 × 720 and 1 MB. 640 × 360 suits the card; another shape is scaled to fit inside it without cropping.
* **Look:** Uploaded artwork sits on black, so a light or full-colour logo on a transparent background works best. A logo with its own background fills the card. Without artwork, the app’s own icon sits on a blue-grey gradient.
* **Name:** lower case letters, digits and underscores only, at most 80 characters, then `.png`. Other files in the folder are ignored.

Each app takes the file named for its title, as renamed on the dashboard or its own: spaces and punctuation become underscores, `&` becomes `and` and `+` becomes `plus`, so "YouTube Music" takes `youtube_music.png` and "Disney+" takes `disney_plus.png`. Failing that, it takes one named for a part of its app id that is also a word of its title ("MBC Shahid", `net.mbc.shahid-lgapp`, takes `shahid.png`), then for the title's first word of four letters or more ("Spotify - Music and Podcasts" takes `spotify.png`). In an app's card icon dialog, **Or use an icon already on the TV** picks any of the files by name instead, and **Match by name** goes back to matching by title.

### Colours & wallpaper

Colours and the [background](#background) are set here too.

#### Animations

Each kind of motion has its own switch:

* **Fade in and out (off by default):** Fades Glasshouse Home out before an app, input, channel, or recent app opens, and back in when returning. **Notifications** and **Search** open over Home without fading. Switching the TV off and on does not fade: Home is back as it was left.
* **Wallpaper drift (on by default):** The picture shifts sideways by one display pixel every 3.75 seconds without zooming, to reduce image retention on OLED panels.
* **Wallpaper cross-fade (on by default):** Cross-fades smoothly from one part of the day's background to the next.
* **Smooth scrolling (on by default):** Rows glide to the focused tile. Turning the wheel up or down changes direction mid-glide. The fade at the top returns when the wheel stops. Turn this off to move straight to the focused tile. It also applies to Glasshouse Bar and the [Home Assistant bar](../../HOME-ASSISTANT.md#home-assistant-control-bar).
* **Sliding panels (on by default):** Slides Recent apps, Search, and More apps smoothly in and out.
* **Snow (off by default):** Snowflakes drift down over Home, each at its own size, speed and sway: **In December** only, **When it snows**, or **Always**. **When it snows** follows the weather Glasshouse Home shows, from Home Assistant's weather entity or the internet (see **Weather**): the flakes start when its condition becomes snowy, or snow and rain, and stop when it changes, so the weather must be on. **Snow settles on the tiles** (on by default, shown once Snow is on): while it snows on Home, a little snow builds up on the app icons and the tops of the tiles in four steps over about five minutes, unevenly from tile to tile and never over their names, also while the screen saver is over Home, and melts a step a minute once it stops falling. Leaving Home for an app, an input or a channel, or switching Snow or its settling off, clears it. Once the snow lies two steps deep and the weather on Home is −5° or colder, icicles grow under the app icons, short of their names. The flakes are taken off the page under the screen saver and while Home is hidden, and hidden while a channel, the guide, Search, a folder or Recent apps is open.

### Behavior & startup

#### Open Home at power-on

Opens the Home screen when the TV is switched on, rather than staying on the last input. LG calls this Home Auto Launch (`general.homeAutoLaunch`). While Glasshouse Home is on, the Home it opens is Glasshouse Home (see [Switching it on and off](../../dashboard/launchers.md#switching-it-on-and-off)).

With Quick Start+ off, every power-on is a full start, and LG's Home would come up first and stay for about 25 seconds before Glasshouse Home could take its place. So while Glasshouse Home is on, Glasshouse switches LG's own setting off and keeps your choice itself: the TV starts on its last input, and Glasshouse Home opens over it once it is ready, 25 to 40 seconds after power-on. LG's Home settings then show Home Auto Launch as **Recent Input**. Use this switch to change it. Once it has been switched off here, it stays off, even on TVs such as the CX that turn LG's own setting back on at every start. Until then, a change made in LG's menu is taken as your choice and set back at the next start. Your setting is put back in LG's menu when Glasshouse Home is switched off. With **Start on Glasshouse IPTV** on, LG's setting is kept off with Quick Start+ on too, and the TV starts on Glasshouse IPTV whatever is chosen here, under **Let LG's Home open at power-on** or for Wake-on-LAN.

Some webOS 3 TVs have no Home Auto Launch of LG's (#2287). There the switch shows while Glasshouse Home is on, starts off, and is Glasshouse's own: the choice is kept as `lgAutoLaunch` in `home.json`, nothing is written to LG's settings, and both a full start and a wake from Quick Start+ follow it. A webOS 3 TV that has LG's setting goes on using it, and a failed read is not taken as the TV having none.

For Glasshouse Home as soon as the TV is switched on, turn on Quick Start+ in LG's settings. Most power-ons are then a wake from standby, with Glasshouse Home already loaded, and it opens straight away. Some TVs still make a full start now and then, such as a C4, which powers off fully 4 hours after its last start.

On webOS 5 and 6, Glasshouse Home runs beside LG's Home, and after some wakes from Quick Start+ the TV puts LG's Home in front by itself rather than its last input. Glasshouse Home is then opened over it, with LG's Home showing for about two seconds.

#### Let LG's Home open at power-on

Shown only while Quick Start+ is off, the only time it changes anything. Off by default: Glasshouse stops LG's Home opening when the TV is switched on (see above), and the TV starts on its last input. With an HDMI input as the last input, the TV can switch on the device on it over HDMI-CEC at every power-on. On, Glasshouse leaves LG's Open Home at power-on as you have it, as it does with Quick Start+ on: LG's Home opens first, and Glasshouse Home takes its place once it is ready, about 25 seconds after power-on. Changes made in LG's own settings are kept while this is on.

While Glasshouse Home is on with this set, a TV switched on with Wake-on-LAN, from Home Assistant say, opens Home as the remote's power button does. LG's software otherwise starts the last input under it, and a console or set-top box on that input can wake with the TV over HDMI-CEC. This applies from the TV's next start.

#### Start on Glasshouse Home (experimental)

Off by default, and offered on webOS 4 to 11 while Glasshouse Home is on. It and [Start on Glasshouse IPTV](tv-radio.md#start-on-glasshouse-iptv-experimental) turn each other off. On, the TV starts on Glasshouse Home, or on the launcher chosen in its place, rather than on the last input it was on.

Without it, the TV starts on its last input, and **Open Home at power-on** can only switch to Glasshouse Home once Glasshouse has started, 25 to 35 seconds in. Until then the last input, LG's Home, or a black screen is on screen. With it, Glasshouse Home is one of the TV's inputs and the one the TV starts on, so the TV opens it itself, about 20 seconds after a cold start. While Glasshouse starts, the apps and inputs from Glasshouse Home are already there to open with the remote (see [After a cold start](#after-a-cold-start)). Glasshouse Home itself is ready 35 to 45 seconds after power-on. A wake from Quick Start+ opens it straight away.

Glasshouse makes it the TV's last input again each time the TV is switched off, whatever was on screen. A device on an HDMI input is then no longer switched on with the TV over HDMI-CEC.

LG's own input list (Home Hub on webOS 9) shows it as an input, named after the launcher it opens: Glasshouse Home, or the launcher chosen in its place. Choosing it there opens that launcher. Glasshouse's own lists of inputs and apps leave it out.

Switching it off, or switching Glasshouse Home off, takes the input away and makes the last input the TV used before it the one it starts on again. So does a Glasshouse server that stops or fails to start: the watchdog takes the input away, so the TV starts on its last input as before. If Glasshouse does not run at all, as after a firmware update that removes root, the logo shows for two minutes and LG's Home then opens; choose another input and the TV starts on that one from then on. Tried on an OLED65B8SLC (webOS 4.4.3), an OLED42C24LA (webOS 9.2.2) and an OLED65C45LA (webOS 11.2.0).

#### Hide LG's Home

Off by default, and offered on webOS 7 to 11 while Glasshouse Home, or a launcher in its place, is on, except where Glasshouse Home runs beside LG's Home (webOS 8 from 8.4, and webOS TV Lite). LG's Home then opens only when you choose it, from the **LG Home** tile or **Choose your launcher**.

* **As the TV starts:** LG's Home is kept from opening by itself, whether Quick Start+ is on or off. What the TV starts on is not changed by it: its last input, Glasshouse Home over that with **Open Home at power-on** on, or what [Start on Glasshouse Home](#start-on-glasshouse-home-experimental) or [Start on Glasshouse IPTV](tv-radio.md#start-on-glasshouse-iptv-experimental) says. With **Open Home at power-on** and Quick Start+ both on, the last input shows for some seconds after a wake (about eight on an OLED65G26LA) before Glasshouse Home opens over it, as the TV opens it by itself only with the setting that also opens LG's Home at a cold start; **Start on Glasshouse Home** leaves the last input out. **Let LG's Home open at power-on** is not shown with this on.
* **What can still show LG's Home:** **Home** pressed before Glasshouse has started, on some TVs, until Glasshouse Home takes its place, and a cold start over the network (Wake-on-LAN) with **Open Home at power-on** on.
* **Holding Home** does nothing.
* **If Glasshouse Home does not open or stops answering**, it is closed and opened again rather than LG's Home, up to three times. After that the screen is left as it is, which can be black, until you open an app or restart the TV. Ten minutes without a failure allow three more tries.

None of LG's files are changed for it. LG's own setting that opens its Home at power-on is held off, and put back when this is switched off. If the Glasshouse server stops, LG's Home takes its place back.

Up to 0.202.0 this was **Hide LG's Home while the TV starts**, on webOS 9 and 11, which changed what LG's Home starts with and could leave the TV without a Home until it was put back over SSH. A TV that had it on has **Hide LG's Home** on after the update, and LG's own files are put back. On webOS 11, the TV has to restart once before LG's Home can open again.

Tried on an OLED65G26LA (webOS 11.2.0).

#### After a cold start

Glasshouse takes a while to start after the TV has been fully off. Until it is ready, Home shows a short list of the apps and inputs on your Home, in the same order, and OK opens one straight away. Home itself takes over once it is ready and the remote has been still for a moment.

The list is there on webOS 2 to 6, where the Home key opens it, and on any TV with **Start on Glasshouse Home** on. It is what Home showed last, so it appears from the first start after Home has been opened once. Saved web pages, AirPlay, LG Home and the apps in **More apps** are not in it.

#### Navigation

* **Return to the last input when an app closes:** Off by default, and offered on webOS 5 and 6. There Glasshouse Home opens when an app closes; on, the TV goes back to its last input, such as Live TV or HDMI, as it does on webOS 4. **Home** still opens Glasshouse Home, and it applies to a launcher chosen in its place too. With **Start on Glasshouse Home** on, Glasshouse Home is the last input until another input is opened. [Glasshouse Bar](../../dashboard/launchers.md#glasshouse-bar) as the launcher does this by itself. An app opened over a channel in Glasshouse IPTV, straight from it or from a launcher or bar over it within a minute, goes back to that channel, on webOS 5 and 6 only. So does one opened from Glasshouse Home within a minute of a channel played there. One that stays running as it is left (YouTube on **Back**, Netflix) goes back too: while it is in front, Glasshouse IPTV is the TV's last input. Netflix left with **Exit** shows the last input for about a second first. Glasshouse IPTV left with **Exit** or **Back** stays closed.
* **Home button opens Glasshouse Bar:** Over an app, an input or TV & Radio, **Home** opens [Glasshouse Bar](../../dashboard/launchers.md#glasshouse-bar) over the picture, and pressing it again opens Glasshouse Home. Off by default, and switched off when another launcher is chosen in place of Glasshouse Bar, so **Home** opens the one chosen; offered on webOS 4 to 10, and on the webOS 11 TVs where Glasshouse Bar can be the launcher ([which ones](launchers.md)).
* **Magic Remote pointer:** On the [Appearance tab](../../dashboard/appearance.md), as it applies to TV & Radio with any launcher. On by default. Switched off, the remote's pointer is hidden on Glasshouse Home and in TV & Radio, and moving the remote no longer moves the focus, so use the arrow keys or wheel to move and OK to open the highlighted tile. Apps, inputs, LG's menus and Glasshouse's bars keep the pointer.
* **Magic Remote wheel:** Glasshouse Home moves along a row or between rows. Glasshouse Minimal switches between Apps and Inputs with **Left and right**, or moves through the list with **Up and down**. Glasshouse Bar always moves along its single row. Prism 3D 1.1.2 moves between tiles or between its Apps, Inputs and Home Assistant rows. Other installed launchers can use the same preference through the launcher API. External pages handle the wheel themselves.
* **Sound when moving with the pointer:** The same choices for focus moved by the Magic Remote's pointer or wheel, and for a click. It is unavailable while Magic Remote pointer is off, and not shown with no Magic Remote paired. Until Home's settings are first saved after updating, it takes the buttons' sound; **Your own** is the file uploaded above.
* **Sound when moving with the buttons:** Off by default. A sound plays through the TV each time an arrow key moves focus to another tile, and each time OK or Back is pressed (once, however long it is held), or Left or Right opens or closes the channel list while playing, in Home's rows, the TV guide and the channel list while playing: **Click** or **Rollover**, from Kenney's UI Audio (CC0), at half their recorded volume, or **Your own**. The play button beside the choice plays it in the browser. With **Your own** chosen, **Upload a sound** takes an OGG, WAV or MP3 file of up to 512 KB, played as it is, and **Remove** deletes it; Home uses a new one within a few seconds. It is kept on the TV as `/var/lib/tvweb/home-sounds/nav.ogg` (or `nav.wav`, `nav.mp3`), so it can also be copied there over SSH.

#### Badges and labels

Individual toggles in the **Shown on Home** section control informative badges across the interface:

* **Last watched:** Displays the most recently active source in the top strip and highlights its tile. Behind an AV receiver, Last watched names the specific active downstream device (e.g. the console rather than the receiver) whenever recorded by the TV; if unrecorded, all connected devices on the port are named. The top strip stays empty until the saved layout loads. Switching it off leaves the clock in place.
* **App count:** Displays the count of visible vs total apps (e.g. *"4 of 18 shown"*) next to the Apps row header. (Hidden in Alternative View).
* **App labels:** Shows names below icons on Glasshouse Home and the highlighted app’s name above Glasshouse Bar. When using Glasshouse Bar, find **App labels** beside **Clock**. Input names stay visible. Individual apps can also be renamed inline under **Rows and tiles** → **Apps** on the web dashboard, applying across Glasshouse Home, Glasshouse Minimal, and Glasshouse Bar (clearing a custom name restores the TV's own title).
* **App icons fill the tile:** Off by default. Switched on, app icons go edge to edge in their tiles, keeping the **Icon shape** you chose. It does nothing while **Apps as cards** is on.

* **Apps as cards:** Off by default. Switched on, apps show as wide dark cards rather than square icons, with a logo of your own on each where you add one (see [Card icons](#card-icons)); the name shows under the card in focus. An app with no card icon shows its own icon on the card.
* **Card transparency:** With apps as cards, how see-through the cards not in focus are, from Solid to 90% (20% by default). The card in focus is always solid.
* **Pulse on the app in focus:** Off by default. The ring around the app in focus breathes, with a soft glow around it, as a card or a square tile. Both the ring and the glow take the accent of Home's colours. The frame of the channel in focus in the TV guide and in the player's channel list breathes too. The pulse pauses while the screen saver covers Home.
* **Picture details:** Displays the active picture preset, OLED light / backlight level, and signal format in the top-right corner. Where the top line has no room for them, the signal is left out first, then the rest.
* **CEC addresses:** Displays physical HDMI-CEC port addresses (such as `1.0.0.0` or `2.1.0.0`) on each input tile.

#### Weather badge

The weather badge displays the current temperature and an icon level with the clock, with the place and condition on the date line below. The **Weather** setting on the dashboard chooses where it comes from:

* **From Home Assistant (default):** Displays whatever was last written to the `text.lg_tv_weather` entity, a JSON string such as `{"condition":"partlycloudy","temp":14.2,"city":"Paris"}` ([entities](../../HOME-ASSISTANT-ENTITIES.md)). The `city` field is optional, and so is `unit`, `"°C"` or `"°F"`, which lets the temperature be converted. An automation keeps this current ([example automation](../../HOME-ASSISTANT.md#6-the-weather-on-glasshouse-home)).
* **From the internet:** Weather from [Open-Meteo](https://open-meteo.com/) for a location searched by name on the dashboard. The TV queries Open-Meteo every 30 minutes while the screen is on (sending only coordinates, never polling while the TV is off). *Weather data by Open-Meteo.com* appears in the bottom corner while shown.
* **Off:** Disables the badge completely.

**Temperature** chooses **°C** or **°F**. **Auto** uses °F for places in the US and the few other countries that use it, °C elsewhere, and shows Home Assistant's temperature as sent. Home Assistant's can be converted only where the automation sends `unit`. The Video screen saver and launchers follow it too.

The badge appears once data is received, is kept when the TV restarts, and is hidden once 3 hours pass without an update (or when an empty value is sent from Home Assistant).

#### Home Assistant: values at a glance

Up to four lines of your own after the weather unless [another order](#order-beside-the-clock) is chosen, or before the clock in the Alternative View, each an icon, a name and a value: *Bin 1 · collected on Wednesday*, *PostNord · arrives tomorrow*, *Viscaria · 14.58 SEK*. For Home Assistant users. The setting chooses where they come from, and offers only what is set up: **Entities you pick** needs the [Home Assistant API](../../HOME-ASSISTANT.md#reading-home-assistant-entities) on the Home Assistant tab, and **Sent by an automation** needs MQTT. With neither, the setting is not shown.

* **Entities you pick (default):** each line reads a Home Assistant entity while Home is on screen: about every 5 seconds where Home Assistant pushes changes (the default), every 30 seconds otherwise. **Add a line** uses the Home Assistant entity picker (search by name, entity ID, unit or area, filter by entity type such as `Sensors` or `Weather` or by Home Assistant area, with entities grouped by area, unavailable ones marked and listed last, and more results loaded on scroll), up to four, picked one after another in its dialog until **Done** or all four are used, and says what it added, or why it could not. Each line can be moved or removed, and **Customise** gives it, all optional:
  * **Name:** shown in place of the entity's own name.
  * **Attribute:** one of its attributes in place of its state, such as `next_date` for a bin collection whose state is text.
  * **Text before:** a few words put in front of the value, such as *collected* or *arrives*, so a date reads *collected tomorrow*.

  Under each line, **Shows as** gives how it reads beside the clock.

  A date shows as today, tomorrow, a weekday within the week, or a day and month after that, in the page's language. A number shows with its own decimals, two at most, and its unit. Anything else shows as Home Assistant has it. The icon is the entity's own, or one for what it measures, drawn as a bin, mail, chart, car, bolt, battery, calendar, thermometer, house, parcel or flag, and a dot for any other.

  Some examples, with entity names as the integrations usually make them:

  | Entity | Attribute | Name | Text before | Shows |
  |---|---|---|---|---|
  | `sensor.bin_collection` (a bin's next collection) | `next_date` | Bin 1 | collected | *Bin 1 · collected on Wednesday* |
  | `sensor.postnord_delivery_12345` (PostNord) | `next_delivery` | PostNord | arrives | *PostNord · arrives tomorrow* |
  | `sensor.yahoofinance_visc_st` (Yahoo Finance) | | Viscaria | | *Viscaria · 14.58 SEK* |
  | `sensor.outdoor_temperature` | | Outside | | *Outside · 3.4 °C* |

  To find an attribute, open the entity in Home Assistant's **Developer tools → States**: its attributes are listed beside its state. An attribute shows without the entity's unit, which belongs to its state.
* **Sent by an automation:** whatever was last written to the `text.lg_tv_home_info` entity, a JSON list such as `[{"icon":"trash-can","label":"Bin 1","value":"in 4 days"}]` ([entities](../../HOME-ASSISTANT-ENTITIES.md)), kept across a restart until the next one. An empty value or `[]` takes them away ([example automation](../../HOME-ASSISTANT.md#7-your-own-lines-on-glasshouse-home)).
* **Off.**

Icons are [Material Design Icons](https://pictogrammers.com/library/mdi/) names, with or without `mdi:`. Glasshouse Home draws its own outline for names starting with trash, delete, recycle, mail, email, post, chart, trending, finance, cash, car, flash, lightning, power, battery, calendar, thermometer, home, package and truck, and a dot for any other.

#### Home Assistant: board

Beside the lines, a board of up to twenty lines that Home Assistant sends, shown four at a time, turning to the next four every 8 seconds, with a page count by its title. It keeps one width as the pages turn, that of its longest line, and a line too long for it slides to show its end and back. For Home Assistant users, and offered only with MQTT set up, as Home Assistant sends the board over it. The setting chooses whether it shows:

* **Sent by an automation:** whatever was last written to the `text.lg_tv_home_board` entity, `{"title":"Football today","minutes":10,"lines":[{"label":"Arsenal 2–1 Chelsea","value":"67'"}]}`. It is not kept across a restart, and with `minutes` it goes that long after the last push. An empty value takes it away at once. Glasshouse fetches nothing for it: the matches, or anything else, come from an integration of the owner's choice, such as a sports one, through an automation that writes the entity. [Home Assistant](../../HOME-ASSISTANT.md#9-a-board-on-glasshouse-home) has an example.

  **Shown** puts the board **Beside the lines** (default) or **Running along the bottom**: there its lines open every run of the strip the news uses, with the next headlines after them, so a changed line comes round within a run. The strip shows even with the news off.
* **Off (default).**

#### Order beside the clock

The weather badge, the values at a glance and the board sit beside the clock from left to right in that order unless another is chosen, on whichever side **Clock position** puts them. **Order beside the clock** lists the three with arrows to move each up or down, and Home takes the new order within a few seconds. An item that is off keeps its place in the list and leaves no gap on screen. Not offered without the Home Assistant API or MQTT set up, or in the Alternative View, which has a layout of its own.

#### News strip

Along the bottom, below the rows: the headlines of up to three news feeds, each after its source, on one line, eight headlines a run and the next eight the run after. The **News strip** setting turns it on. A scrolling strip waits while the screen saver covers Home. **Add a feed** takes a feed's address (RSS 2.0, RSS 1.0 or Atom, such as `https://www.svt.se/rss.xml`), up to three, and each feed's card then says whether it was read and how many headlines it gave, or why not: it could not be read, it is not a feed, or it is over 2 MB, which stops its download there. Feeds can be moved or removed, and **Customise** gives one a name to show in place of its own. The feeds take turns, up to fifteen headlines from each. Each feed is read every 10 minutes at most while the strip is on screen, and new headlines join at the end of a run, so none is cut off. The [News screen saver](../../dashboard/screen-savers.md#news) reads the same feeds. **Headlines** shows them **One at a time** (default), each for a few seconds and fading to the next, or **Running** right to left. **Speed** is **Slow** (default) or **Normal**: 8 or 6 seconds a headline, or 60 or 100 pixels a second. Both apply to the board's matches when they are in the strip, and to the News screen saver. Running is less smooth on TVs whose browser cannot draw every frame, such as a C6.

#### Remote battery

The Magic Remote's battery, as a remote outline and a percentage after the date, in orange once it is down to 20%. It is the level the remote last reported, the same one the dashboard's Remote section shows. A remote that reports only High, Medium or Low (such as an MR19) shows that word instead, in orange at Low. The **Remote battery** setting chooses when it appears:

* **When low (default):** only once the battery is down to 20%, or at Low.
* **Always:** at any level, once the remote has reported one.
* **Off:** never.

The setting is not offered with no remote paired, or once the remote's battery has turned out not to be readable.

#### Live preview

Rest on an input or TV channel for a moment to see it live. With the small preview, the name and programme appear beside the picture, above any picture details. A green dot appears when playback starts. With a centred clock, the name stays to the left of the clock and the picture to the right. Live preview is off by default.

* **Picture details plate:** With [Picture details](#badges-and-labels) also enabled, the plate moves beside the preview window, level with its foot, and describes what it shows: incoming HDMI resolution, refresh rate, HDR, chroma, picture preset, and backlight/OLED light levels. Changing Picture details updates the plate during a preview without restarting video playback.
* **AV receiver handling:** Devices connected behind an AV receiver share its HDMI input, so each shows what that input shows. Moving to another input takes the TV's HDMI receiver off the active input without sending CEC commands.
* **Tuner channels:** Previewing a channel does not make it the TV's last-watched channel, except on webOS 4, whose browser plays channels only the way that does. An input with no incoming signal or a channel off-air displays a status notice; on webOS 4, which reports no signal for a channel, a channel that plays stays up.
* **Screen saver:** The preview pauses while the screen saver runs over Home, and resumes when dismissed. Pressing **OK** releases the preview while the input or channel opens full screen.
* **Preview size:** Small (356×200, the default), Medium (512×288) or Large (640×360) on the 1920×1080 view, in both the standard and Alternative views. Medium and Large keep the small preview's top right corner and grow down and left. Under them go the name of what they show, on the left, in place of Last watched, and the picture details, on the right; the rows start lower to make room. Not offered with Preview in the tile, where the tile sets the size. On the TV app, **OK** steps through the sizes.
* **Additional options (webOS 5+; Preview sound also on webOS 4):**
    * **Preview sound (off by default):** Plays the sound of the input or channel in the preview. Off, the preview is silent. Switching it from a dashboard changes a preview already playing. Opening a channel full screen always has sound. On webOS 4, whose browser plays a TV channel's or input's sound even when muted, the server has the TV mute that stream.
    * **Preview in the tile:** Renders the preview inside the hovered tile itself, under the tile's name, rather than beside the clock.
    * **Keep the preview on:** Runs the preview whenever Glasshouse Home is on screen, showing the last-watched HDMI input or TV channel until another is focused. Not with a [video background](#video), which it would keep from playing.
    *(Preview in the tile and Keep the preview on are not offered on webOS 4, where background video playback in tiles is unsupported.)*

#### Hiding apps from Recents

**Recent apps**, under the rows on the Home tab, lists the apps with a **Shown** or **Hidden** switch each. A hidden app never appears in the app switcher, and Glasshouse no longer serves its last screen, including one saved before it was hidden. Its tile stays on the Apps row; hiding a tile is the Apps row's own choice. This doesn't stop webOS taking its snapshots or change LG's own Recents.

The list is kept as `excludedRecents` in `/var/lib/tvweb/home.json`, a list of app IDs, and `POST /api/home/layout` takes it too, for example `{"excludedRecents":["private.app.id"]}`.

### LG's Home

For LG's own Home screen, whichever launcher is chosen.

#### Hide home screen system apps

Hides built-in LG apps that can't be uninstalled, such as Gallery, Music, Sports, Alexa and the User Guide, from the Home screen ribbon. Each app is a tile, dimmed and marked **Hidden** while hidden; choosing one hides or shows it. The apps themselves stay on the TV, and switching the feature off brings every one back. The Web Browser is not offered: hidden, it no longer opens, and saved web pages and links from other apps open in it. A TV that had it hidden shows it again.

It is not offered on webOS 10, where the app manager refuses it for any app with a tile. On webOS 11, Glasshouse toggles each launch point's `hidden` flag directly through `com.webos.applicationManager/updateLaunchPoint` (verified on an OLED65C45LA, 11.2.0), with no bind mounts, no app manager restart and no experimental switch; system launch points LG itself marks `hidden: true` are left out. On webOS 7 and 9, hidden apps come back hidden at each cold boot without restarting the app manager. On webOS 3 to 6 the app manager is restarted to read them, when a tile is hidden and at each cold boot, which can blank the screen for a moment before the active input returns, and the section says so.

On webOS 2, the TV's own delete hides the app, as LG's Home does for apps that can be deleted there, so only those can be hidden: the preinstalled store apps such as Netflix, Amazon and BBC iPlayer, and not LG's built-in apps. It needs no restart, stays at every boot, and is offered without turning on the experimental feature. An app shown again comes back after the TV next restarts, or straight away with the experimental feature on, which restarts the app manager. Showing all brings back only the apps Glasshouse hid: apps deleted with LG's own menu stay deleted.

It is for LG's Home, and is not offered while Glasshouse Home is on, which hides apps itself from [Arranging](#arranging) or the Apps row. Switching Glasshouse Home on switches it off, and the apps it was hiding stay hidden in Glasshouse Home, apart from any in More apps. Switching back to LG's Home, they show there again until it is switched on again.

It is experimental, and off until it is turned on under **Server** → **Advanced** → **Experimental features**; see [Experimental features](../../experimental.md) for why. It is not offered on a Homebrew Channel install.

#### Home screen layout

Switches parts of LG's Home screen off, for a Home screen with only the apps and inputs on it:

* **Banner**: the large picture at the top, with LG's adverts or, with them off, its own message and a Go to Apps button. The profile, notifications, settings and search buttons beside it go with it; Settings and search stay on the remote's own buttons.
* **Quick Cards**: the coloured buttons for LG's offers, Sports, Gaming, Music and others.
* **App tiles**: the row of apps and inputs.
* **Recent Input and Device Functions**: the last input used, and cards for editing the app list, the TV guide, the user guide and Home Hub.

At least one part stays. A change takes a few seconds, while the Home screen starts again, and lasts through restarts and power cuts. It is shown while LG's Home is the TV's Home, and left out while Glasshouse Home is on; the layout set here is kept, and is what LG's Home shows when opened from Glasshouse Home or once Glasshouse Home is switched off. The rows further down, such as Live TV and LG Channels, come from LG's servers and stay.

**Inputs on Home** shows each HDMI input as a tile, dimmed while it is not on Home; choosing one adds or removes the Home screen's tile for it, named as the TV names the input. The input tiles go before the apps, in HDMI order; adding one moves any input tiles moved elsewhere back to the front, and starts the Home screen again to show it. It is LG's own tile for the input, so it can be moved or removed on the TV like any other.

On webOS 9, highlighting an input tile shows its HDMI port and the CEC device
names, including devices behind a receiver, or the TV's own name for the input
where no device gives one. Long names scroll in LG's title area. Titles are
read again when the Home screen opens and shortly after the TV switches on,
never while it is in standby. Only input tiles added by Glasshouse are updated;
a failed discovery keeps the last good title.

**Put back LG's Home screen** shows every part again and takes off the input tiles added here; ones added on the TV stay. The TV app has the same switches.

It is offered on webOS 9 (LG's webOS 24), where it has been tried on a C2, and as an [experimental feature](../../experimental.md#home-screen-layout-on-webos-10) on webOS 10 (LG's webOS 25, tried on a C2 with webOS 10.3.1) and webOS 11 (LG's webOS 26, tried on an OLED65C45LA with webOS 11.2.0). webOS 3 and 4 have a much plainer Home screen, so they do not have it. A webOS 8 TV may have the same home app as webOS 9, so it is not offered there until one has been tried.

On webOS 10 and 11 the section has a switch at the top, with its warning, and nothing in it changes until that is on. The parts that can be switched off are the **Side buttons** (on webOS 10: profile, notifications, settings and search) or **My Page** (on webOS 11: the full-screen page to the left of Home), the **Quick Cards**, the **Recommended shelf** and the **Banner text**, the line inviting a new experience with webOS and its **Go to Apps** button. The banner stays, and **Banner picture** chooses what it shows: LG's picture, plain black, or your own. Your own is uploaded from the browser and cropped for each shape the banner can take, so it fills the banner whichever parts are shown; the banner grows into the space hidden rows leave, and on webOS 10 with the side buttons hidden it reaches the screen's edges and top. It stops above the apps row, which LG draws on black.

### IPTV

Playlists, channels, guide and settings are on the [TV & Radio tab](../../dashboard/iptv/index.md).
