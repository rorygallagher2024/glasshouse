---
search:
  exclude: true
---

# Screen savers in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Screen savers](../../dashboard/screen-savers.md).

## Overview

On the **Screensaver** tab, choose LG's default screen saver, a built-in Glasshouse design or one installed on the TV. **Random** rotates through a selection.

*The Screensaver tab in the web dashboard.*

Use **Preview on TV** on a gallery card to try it for up to 30 seconds. If a screen saver is already showing, the TV dismisses it first. The saved screen saver and the gallery position stay the same. Press a remote button, move the Magic Remote pointer, or select **Close preview** to end it sooner. On TVs that can install the preview app, the button is available for Glasshouse screen savers and compatible add-on packages.

Each mode can be shown from 5% to 100% brightness, designed with deep black backgrounds and continuously drifting or undulating elements to prevent OLED burn-in and image retention. Clocks and the time on Panel vitals automatically format in 12-hour or 24-hour time to match the TV's system settings. At the top of the tab, **Screen savers** and **Community** switch between the built-in gallery and community add-ons. Under **Screen savers**, the active screen saver stage shows a preview of the selected mode alongside **Show it now**, **Power off after**, and the controls for that screen saver; below it sits a visual gallery of preview cards to switch between them.

An LG software update puts LG's own screen saver back, and could stop Glasshouse working. While updates are allowed, the tab says so and has a button to [block them](../../dashboard/advanced.md#system-updates).

## Controls and settings

* **Switching while one is showing:** picking another while a screen saver is on the TV closes it first, as Back on the remote would, and starts the new one a few seconds after the switch, or at once when **Start screen saver** is pressed. Changing a screen saver under one that is showing left some TVs refusing every screen saver until restarted, or restarted them. Where a TV is stuck that way anyway, **Start screen saver** says so.
* **Brightness:** A slider from 5% to 100% in 5% steps, set when it is let go. 100% and 65% are what were **Bright** and **Dim**, each screen saver drawn as designed for them; every other step lays black over the nearer one above. An installed app's screen saver has its own settings instead. On the TV app, OK on **Brightness** gives a bar that Left and Right move, sent with OK.
* **Options:** For a screen saver with options to pick from (its `saver.json` lists them as `choices`), a list under Brightness picks the one it shows: Clock's **Show**, or **Animation** for one with several animations. It stays picked when the brightness changes.
* **Settings:** An added screen saver can bring settings of its own, such as sizes, colours and what it shows. They start from the option picked, and each option keeps its own changes until **Undo all changes**. Where the screen saver brings a preview, it follows them as they are made. A screen saver made for it changes on the TV at once; any other shows a change the next time it starts. [Settings of its own](../SCREENSAVER-DESIGN.md#settings-of-its-own) is for its author.
* **Value colour:** Choose White (the default), Blue, Green, Amber, Red or Purple for the readings in **Home Assistant: Ambient** and **Home Assistant: Data Display** or the accents in **Panel vitals** and **Panel vitals (tiles)**.
* **News feeds:** For the **News** screen saver, up to three feeds, added one at a time as on the Home tab, whose news strip uses the same ones.
* **Home Assistant Entities:** Screen savers that pull live readings from Home Assistant (**Home Assistant: Ambient** and **Home Assistant: Data Display**) appear on the tab once Glasshouse is connected under **Connect to Home Assistant** on the **Home Assistant** tab (otherwise they stay hidden). Once ready, **Home Assistant Entities** opens an entity picker dialog with search by name, entity ID, unit or area, type and area filters with live counts down its left side, the entities in a grid grouped by area, and progressive loading for large Home Assistant setups (a screen saver's list takes several in one visit, until **Done**), alongside optional custom display labels without editing files on the TV.
* **Random rotation:** Picking **Random** selects a different custom screen saver each time the screen saver appears on the TV. When active, the card shows which screen saver is up next, and an **Included in rotation** section lets individual screen savers be checked or unchecked from the rotation pool (with quick **Select all** and **Deselect all** buttons). Dismissing the active screen saver automatically rotates and stages the next selection in the background so it launches immediately when the TV next idles.
* **Start screen saver:** Immediately requests the screen saver on the TV. On certain OLED TVs, including a G3 on webOS 9.2.2, LG's panel care holds the idle screen saver back for 30 minutes after key presses or app changes while dimming static areas itself. Glasshouse lifts that hold when an idle screen saver is requested or the button is pressed, and restores it once dismissed. It leaves the idle screen saver held while something plays, including an app whose player the TV does not report: non-preview video from the decoder on the TV's main screen counts as playing unless a reported player reads paused (preview tiles on Home or browse menus still lift the hold). An app that still refuses it, such as RetroArch played with a gamepad, is keeping the screen saver away itself, and is left alone until another app is in front or the TV turns off. Where the TV still refuses, as it does with LG's own Screen Saver setting off, which some LCD TVs have by default, the dashboard opens the screen saver itself, unless something is playing full screen or playback cannot be checked. Pressing any remote key, including Home or the coloured buttons, dismisses the screen saver, and so does moving the Magic Remote's pointer or clicking, as with LG's own. So does another app or input coming to the front, such as a games console switched on with its controller taking the TV to its HDMI input.
* **Start after:** On TVs that expose LG's `option.screenSaverTimer` setting (webOS 10 and later), sets how long the TV waits with no activity before starting the idle screen saver. Only LG's four supported values (3, 10, 20 or 30 minutes) are accepted, as storing any other value causes `screenmanager` to disable the idle screen saver. Hidden on TVs without that setting.
* **Power off after:** Automatically switches the TV into standby once the screen saver has been active for a chosen time: off, 15 or 30 minutes, or 1, 2 or 4 hours. Any other number from 1 to 1440 minutes set in `config.json` is kept and shown in the list. The timer resets if the screen saver is dismissed. A video screen saver that Glasshouse opens again after the TV ends it counts too. This requires power actions to be enabled (`allowPower`) and is stored in `config.json` as `screensaverPowerOffMinutes`.
* **Now playing:** Shown once Glasshouse is connected to Home Assistant. Switch it on, then pick the media players to follow, such as Sonos speakers or Spotify, and how long the card stays. When a new song starts on one of them while a screen saver is up, a card with its cover, title, artist and where it plays fades in at the bottom right for 4 to 15 seconds (6 by default) and fades out again. It shows over every Glasshouse screen saver, added ones and those of homebrew apps included, but not over LG's own. The card comes a few seconds after the song starts, once it is really playing: a song only handed over to a speaker from Spotify, not started, is not shown. A song already playing when the screen saver starts is not shown, and a Sonos group playing one song shows it once.

## Built-in screen savers

One that needs a newer webOS than the TV has is left out of the tab.

### Video

Plays the muted video playlist configured under **Home → Background → Video**. A [playlist](../../dashboard/home/background.md#which-video-links-work) adds its scenes' names and timed captions. The same list is shared with Glasshouse Home; the screen saver appears on webOS 10 and later once at least one usable video is saved. The playlist repeats in order or random order as configured there, and its captions are placed and styled as set there. With Video chosen, this tab sets the rest of what shows over it: the clock, date, weather and captions can each be switched off, the clock and weather placed in any corner, made one of four sizes and set in Outfit or Manrope, the date, weather and captions set in either, and all of it given one text colour. **Use the default look** puts these back as Glasshouse Home has them. Weather from Open-Meteo is credited in the corner, as on Home. Each video fades out at its end and the next fades in; while the first is still loading, the screen saver says so. When another app holds the TV's video decoder (checked through `/api/screensaver/video-busy`), Video leaves playback paused and shows the chosen **Fallback screen saver** instead; it defaults to Video's Clock view, and returns to video once the decoder is free. Eligible fallbacks are non-video QML screen savers (built-in, community/custom or from an installed app), excluding `stock`, `random`, `video`, `clock`, `QtMultimedia` savers and any that are unavailable or missing Home Assistant configuration; if a saved fallback is removed or ineligible, it reverts safely to Clock without deleting the saved choice. A selected fallback runs as an overlay via `qml-runner` without restarting `sam`, and applies both to **Video** and to video-playing installed app screen savers (such as WebOS Aerial Screensaver, which import `QtMultimedia` and handle their own decoder check underneath). For those app savers, Glasshouse starts the fallback overlay when the TV enters Screen Saver mode while a non-TV `VDEC` pipeline is active, polls every 15 seconds to close it once the decoder is free, and does not modify the app's own files. Non-video `web` screen savers (with no `<video>`, `videos`, or `video-busy`) do not trigger a fallback. The fallback wrapper closes itself within about 40 seconds if Glasshouse stops unexpectedly, and if the chosen fallback fails to load or exits right away, **Video** reverts to its Clock view for that screen saver session rather than staying black or crash-looping.

### Picture frame

Shows your own pictures, photos from your network and paintings in the public domain, one at a time, each fading into the next. With Picture frame chosen, this tab shows what is on screen, a line saying where its pictures come from and how often they change, and **Picture frame settings**, which opens its settings in a dialog. The same dialog opens from the [Inputs](../../dashboard/inputs.md#no-signal-screen) tab, and from search ("picture frame", "photos", "slideshow"); on a phone it fills the screen.

On this tab:

* **Now showing:** the picture on screen, with its title, and **Previous** and **Next**, which the screen saver takes up within a couple of seconds. Previous goes back through the last five pictures; Next after going back comes forward through them before a new one. They work while the picture frame is on screen, as the screen saver or on an input's [No Signal screen](../../dashboard/inputs.md#no-signal-screen).

In **Picture frame settings**:

* **Your pictures:** up to 100 JPEG, PNG or WebP images, added from the browser or dropped on **Add pictures**. Each is made 1920 × 1080 or smaller before it is uploaded, and kept on the TV in `/var/lib/tvweb/art-pictures`, which an update leaves alone.

  A picture of your own shows no label until it has one. **Label**, under a picture, gives it a title, an artist and a date, each optional, shown as a collection's label is and following the same **Label** setting. With **Labels from file names** on, pictures added from then on take their title from the file's name, and the artist and date too from a name such as `Vincent van Gogh - The Starry Night, 1889.jpg`. It is off at first, as a camera's names, such as `IMG_1234`, say nothing.
* **Collections:** fourteen, in three groups, each free to show with its credit.
  * **Space:** the [James Webb](https://esawebb.org/images/) Space Telescope's Picture of the Month, nebulae and galaxies, and the [Hubble](https://esahubble.org/images/potw/) Space Telescope's Picture of the Week, from ESA. Diagrams, annotated versions and artists' impressions are left out. They are CC BY 4.0, and ESA asks for each image's credit line to be shown in full and unaltered.
  * **Photography:** Wikimedia Commons' [featured pictures](https://commons.wikimedia.org/wiki/Commons:Featured_pictures), the community's pick of its best photographs, by topic: landscapes, skies and weather, the night sky, animals, plants and flowers, and architecture. Only those in the public domain or under CC0, CC BY or CC BY-SA are shown, each credited to its photographer with its licence.
  * **Paintings:** two from the [Rijksmuseum](https://data.rijksmuseum.nl/): Dutch Golden Age paintings, and Dutch paintings of the 1700s and 1800s. and four from [the Cleveland Museum of Art's open access collection](https://www.clevelandart.org/open-access): European paintings to the 1700s, European paintings of the 1800s, American paintings, and Japanese and Chinese paintings. All are in the public domain.

  Very long scrolls, folios and panoramas, which would be tiny on a TV, are left out, and so are pictures too small to fill it.

  A picture whose licence asks for its credit (ESA's, and a photographer's under CC BY or CC BY-SA) keeps it on screen, small, in a bottom corner, whenever its label is not up, whichever label setting is picked.
* **Network folders:** up to 10 folders on media servers on your network, such as Plex, Jellyfin, Emby, MiniDLNA or a NAS, shared over DLNA. **Add a network folder** looks for servers, then lets you open folders one level at a time and pick one; the JPEG pictures directly in it are shown, not those in its subfolders. Each picture's label gives its title and year, and the folder and server it is from. Where the server offers several sizes of a picture, the smallest that still fills the screen is fetched. A server that moves to another address on the network is found again. Speakers such as Sonos, which answer as media servers with music only, are left out.
* **Immich:** up to 20 albums from your own [Immich](https://immich.app) server, version 1.135 or later. Give its address and an API key, then choose the albums. Each picture's label is its album's name and the day it was taken. Only photos in your own library, or a partner's shared with you, are shown: photos someone else added to a shared album are left out, as are videos.

  In Immich, make the key under **Account settings > API Keys** and tick only `album.read`, `asset.read` and `asset.view`, so that it can look at pictures and nothing else. The TV keeps the key in a file only its root user can read. It is never shown on the dashboard again, sent anywhere but that server, written to the log or put in a backup, and **Remove** deletes it with the pictures fetched. An address on the internet must start with `https://`. The dashboard sends the key to the TV once, when you save it, over your home network.

  Immich 4 can make HDR previews: an ordinary JPEG with a gain map, a second JPEG, after it. The first picture is kept and the rest cut off. A preview the TV cannot show, such as JPEG XL, is passed over and another picture fetched at once, up to four times in a row. The same goes for HDR photos in a network folder.

Your pictures, collections, folders and albums take turns: your own every other picture, the others between them. Under **Showing them**, a new picture comes every 30 seconds, every 1, 2, 5, 10, 15 or 30 minutes, or every hour, either whole on black or filling the screen, and its label (title, artist or photographer, date, and where it is from) shows for 20 seconds after each change, all the time, or not at all. A change applies from the next picture.

Nothing is fetched until a collection, folder or album is picked. Then the TV fetches one painting at a time from the museum, keeping the next one or two ready, so the screen saver never waits on the network; older ones are deleted. A museum that cannot be reached is said under the settings.

The same pictures can be the [No Signal screen](../../dashboard/inputs.md#no-signal-screen) of an input with nothing coming in.

The remote's arrows cannot step the screen saver: the TV ends a screen saver on any key, before Glasshouse can see it, and changing that means changing LG's key handling, which differs between webOS versions. On the No Signal screen they can: left goes back and right goes forward.

For an OLED, each picture drifts slowly across a few dozen pixels while it is up, too slowly to be seen, and the label moves to another corner with each picture. A painting is still a still picture, so keep **Power off after** set, and choose a shorter time between pictures on an OLED.

### Clock

A digital clock showing hours and minutes against pure black. The readout moves to a new position across the screen every minute to prevent image retention, using the TV's 12-hour or 24-hour setting.

**Show** picks **Time** or **Time, seconds and date**, which adds the seconds and the weekday and date beneath:

Clock with date used to be a screen saver of its own. A TV that had it in use keeps it, as Clock with that option, and Home Assistant and the API still take `clock-date`.

### News

The time and date, moving every minute, with the headlines of the news feeds given on the Home tab along the bottom, each after its source, one at a time or running as the Home tab's **Headlines** and **Speed** choose. The **News feeds** row on this tab sets the same feeds as the Home tab's [news strip](../../dashboard/home/clock.md#news): up to three addresses, each with an optional name. The headlines come from the server, which reads each feed every 10 minutes at most while the screen saver shows; until the first read, it says there are no headlines yet.

Its **Headlines** choice puts them at the bottom left (the default), centre or right, or under the clock, a little wider than it and moving with it. Running headlines use the whole width at the bottom, or the width under the clock. A headline shown on its own that is too long for its line is shown smaller, and then on two lines, so it is read whole.

### Home Assistant: Ambient

A digital clock, date, and up to three live Home Assistant readings on pure black, using the TV's 12-hour or 24-hour setting. **Readings** switches between **Names and values** and **Values only**, and **Sensor 1**, **Sensor 2**, and **Sensor 3** can be picked from your Home Assistant entities with an optional custom display **Label** (or cleared to hide) once Glasshouse is connected to Home Assistant on the **Home Assistant** tab. The sensors start blank. Sensors left blank or unavailable stay omitted, leaving the clock and date.

With either Home Assistant screen saver chosen, the tab says what it reads, and **Screen saver settings** opens a dialog with its options and entities; on a phone it fills the screen.

### Home Assistant: Data Display

Cycles sequentially through **2 to 100** configured Home Assistant entities one at a time on pure black. At least two entities are required before the screen saver can start. Unavailable or deleted entities are skipped automatically when at least two healthy readings remain (and checked again in the background so restored entities return); if Home Assistant cannot be reached at all, a drifting unavailable notice stays on screen until connectivity returns.

Use **Add entity** to search or enter entity IDs, drag items into order by their grips or use the arrow buttons, set an optional custom display **Label** per entry (blank uses Home Assistant's friendly name), pick a **Value colour** (White by default), and choose how quickly entries advance under **Cycle speed** (every 5, 10, 15, 30, or 60 seconds). Requires **Connect to Home Assistant** on the **Home Assistant** tab.

### Starfield

A cosmic starscape of drifting multi-depth stars with occasional meteors leaving fading ion trails across deep space.

### Fireworks

Rockets rise in singles and pairs. Some open into rings or layered spheres, others split into smaller bursts or fall in long golden trails like willow branches. The TV draws the fireworks in 3D. Needs webOS 3 or later.

### Bokeh

Soft, out-of-focus orbs of light drifting in and out of view across pure black.

### Filament

Swarms of luminescent filaments circling and weaving across black, leaving glowing curvilinear trails that slowly cycle in colour.

### Currents

Streams of light flowing dynamically along an organic, slowly shifting wind field across the dark screen.

### Veils

Translucent ribbons of undulating light rippling smoothly across black like curtains of aurora.

### Incense

Thin, delicate plumes of tinted smoke rising and curling upward in drifting eddies.

### Murmuration

Flocks of light points sweeping, banking, and swooping across the display in coordinated flocking dynamics behind leader paths.

### Pelagia

Four jellyfish pulse and turn as particles drift past. The TV draws the scene in 3D, starting at a different point each time. Needs webOS 3 or later. Pelagia also works as a [No Signal screen](../../dashboard/inputs.md).

### Vortex

Whirlwinds of light spiraling up swaying funnels on black.

### Neo

Cascading columns of falling cryptographic glyphs, their palette turning through the colour spectrum every minute.

### Harmonograph

Geometric pendulum ribbons of light weaving intricate Lissajous curves and fading across black as new harmonic paths are drawn.

### Tesseract

A four-dimensional hypercube turning through the fourth dimension, rendered in fine lines of light that shift intensity and violet hue with depth. Needs webOS 3 or later.

### Panel vitals

Panel vitals shows up to six groups of readings beside the clock. They include panel hours, processor temperature, memory, network activity, picture details and remote battery level, depending on what the TV reports. The model, webOS version and uptime appear below the clock.

When more than six groups are available, one changes every four seconds. Every 24 seconds the whole display fades out, swaps sides and moves instead. Readings refresh once a minute.

**Value colour** changes the weekday, seconds marker and trail, icons and CPU bars. The time and readings stay neutral.

### Panel vitals (tiles)

The earlier design of Panel vitals, for anyone who prefers it, in white, black and graphite. Six tiles show readings such as panel hours, temperature history, memory, network, picture details, the time and the remote's battery, depending on what the TV reports.

One tile turns to another reading every four seconds. Every 24 seconds they all fade out, change order and move to another part of the screen. **Value colour** changes the graphs and rings.

## Community screen savers

The **Community** sub-tab lists third-party screen savers from [rorygallagher2024/glasshouse-catalog](https://github.com/rorygallagher2024/glasshouse-catalog) (including **Pigs - Three Different Ones** by Michael Nestrud and **Music highway** by vecluu, which were previously bundled in core Glasshouse). Community add-ons are created and maintained by their authors, not by Glasshouse; each entry displays its author, licence, version, and source repository, and downloads are verified by SHA-256 before unpacking into `/var/lib/tvweb/screensavers/`. You can also test an unlisted screen saver from an `https://` GitHub repository or `.zip` link (requires **Install app from a URL or file** on the [Apps tab](../../dashboard/apps.md#install-app-from-a-url-or-file), a token, or the TV's browser). To write your own and submit it to the catalog, see [Writing a screen saver](../WRITING-SCREENSAVERS.md). [Community add-ons](../../dashboard/community.md) covers the catalog as a whole.

## Adding your own

A screen saver added on the TV is a folder in `/var/lib/tvweb/screensavers/`, named as you like within a few rules (lowercase letters, digits and `-`, up to 32 characters; see the format below), holding a `saver.json` that names and describes it, its QML, and anything else it uses. The tab lists it after Glasshouse's own, marked *Added on this TV* with its author and license, and a Glasshouse update leaves the folder alone. To add one, install it from **Community screen savers** above or copy its folder to the TV and open the tab:

```
scp -r my-saver root@<tv-ip>:/var/lib/tvweb/screensavers/
```

One with something wrong in its folder, or whose QML would only show black, is listed with the reason and cannot be picked. One that reaches the network, can play sound, or can open apps says so under its name, and can still be picked. A screen saver can also draw Home Assistant values: it names the entities it wants in its `saver.json` and reads each from the address Glasshouse gives it, with the token kept on the server. [Writing a screen saver](../WRITING-SCREENSAVERS.md) covers making one, and the format is in [Screen saver design principles](../SCREENSAVER-DESIGN.md#screen-saver-folders).

## Screen savers from homebrew apps

Homebrew Channel apps that come with a screen saver are listed too, after the others, named after the app and marked *Installed app*: Custom Screensaver, the two Aerial screen savers and Idlegif. Choose one here like any other, on any webOS Glasshouse's screen savers work on, and it stays chosen after the TV restarts. Its settings, such as which Aerial videos play, stay in its own app. With several installed, each is listed and one is in use at a time; two apps of the same name, as both Aerial ones are, show who made each.

These apps can also put their screen saver in place themselves, with their own Apply and Autostart. That only works on webOS 9 and earlier, where LG's screen saver is the kind they change, and anything chosen here takes it off again, so choosing it here is the dependable way. If the app is uninstalled while its screen saver is in use, LG's comes back.

On webOS 12 and later they are experimental: the tab shows a switch above the list that turns them on, after a warning, and until then only LG's default can be chosen. See [Experimental features](../../experimental.md) for why.
