# Screen savers

Replace LG's screen saver with a clock, your own photos, Home Assistant readings or moving light. Choose a card on the **Screensaver** tab. **In use** marks the current choice.

![Screen saver gallery with LG default selected and Preview on TV buttons](../screenshots/screensaver.png)

* **Preview on TV** shows one for up to 30 seconds without changing the selection. Any button closes it.
* **Random** picks a different one each time. You choose which ones it can pick.
* **Start screen saver** starts the one you have chosen.

They are all mostly black and always moving, to protect an OLED panel.

> [!IMPORTANT]
> An LG update puts LG's own screen saver back. [Block TV updates](advanced.md#system-updates) to avoid it.

## Settings

| Setting | What it does |
| :-- | :-- |
| **Brightness** | From 5% to 100% |
| **Start after** | How long the TV waits with no activity before starting the screen saver: 3, 10, 20 or 30 minutes (webOS 10 and later) |
| **Power off after** | Switches the TV off once a screen saver has been up for 15 minutes to 4 hours |
| **Settings** | An added screen saver's own, such as its size and colours, with a preview where it brings one |
| **Value colour** | The colour of readings, on the Home Assistant and Panel vitals ones |
| **Now playing** | Shows a card when a new song starts on a media player in Home Assistant, such as a Sonos |

??? note "If the screen saver doesn't start"

    * It never starts by itself while something is playing.
    * Some apps keep it away themselves, such as RetroArch with a gamepad.
    * Some OLED TVs, such as a G3, hold it back for 30 minutes after a key press. Glasshouse gets round this.
    * If the TV refuses every screen saver, restart it.

## Light and motion

Fireworks, Pelagia and Tesseract need webOS 3 or later. A screen saver your TV can't show is left out of the list.

<div class="grid cards" markdown>

-   ![Starfield screen saver: stars against a blue and pink band of cosmic dust](../screenshots/screensaver-starfield.png)

    <span id="starfield"></span>**Starfield**<br>Stars drifting across a band of cosmic dust, with the occasional meteor

-   ![Fireworks screen saver: a blue and violet burst beside tilted golden rings](../screenshots/screensaver-fireworks.png)

    <span id="fireworks"></span>**Fireworks**<br>Rockets that burst into rings, spheres and golden trails

-   ![Pelagia screen saver: four translucent jellyfish trailing light](../screenshots/screensaver-pelagia.png)

    <span id="pelagia"></span>**Pelagia**<br>Four jellyfish in dark water

-   ![Bokeh screen saver: blue, gold and red lights at different depths](../screenshots/screensaver-bokeh.png)

    <span id="bokeh"></span>**Bokeh**<br>City lights drifting in and out of focus

-   ![Filament screen saver: swarms of light circling and trailing across black](../screenshots/screensaver-filament.png)

    <span id="filament"></span>**Filament**<br>Glowing threads that circle and weave

-   ![Currents screen saver: streams of light](../screenshots/screensaver-currents.png)

    <span id="currents"></span>**Currents**<br>Streams of light on a changing wind

-   ![Veils screen saver: translucent ribbons of light rippling across black](../screenshots/screensaver-veils.png)

    <span id="veils"></span>**Veils**<br>Ribbons of light, like an aurora

-   ![Incense screen saver: thin streams of coloured smoke rising and curling](../screenshots/screensaver-incense.png)

    <span id="incense"></span>**Incense**<br>Thin plumes of coloured smoke

-   ![Murmuration screen saver: flocks of light swooping](../screenshots/screensaver-murmuration.png)

    <span id="murmuration"></span>**Murmuration**<br>A flock that swoops and turns together

-   ![Vortex screen saver: whirlwinds of light](../screenshots/screensaver-vortex.png)

    <span id="vortex"></span>**Vortex**<br>Light spiralling up swaying funnels

-   ![Neo screen saver: columns of falling glyphs](../screenshots/screensaver-neo.png)

    <span id="neo"></span>**Neo**<br>Falling columns of glyphs that slowly change colour

-   ![Harmonograph screen saver: pendulum ribbons of light weaving on black](../screenshots/screensaver-harmonograph.png)

    <span id="harmonograph"></span>**Harmonograph**<br>Curves drawn by a pendulum

-   ![Tesseract screen saver: a four-dimensional cube](../screenshots/screensaver-tesseract.png)

    <span id="tesseract"></span>**Tesseract**<br>A cube turning in four dimensions

</div>

## Clocks and readings

### Clock

The time on black, moving every minute. Under **Show**, choose **Time, seconds and date** to see smaller seconds beside the time and a thin line above the date that fills over the minute.

=== "Time"

    ![Clock screen saver: digital clock on pure black](../screenshots/screensaver-clock.png)

=== "Time, seconds and date"

    ![Clock screen saver with seconds, weekday and date](../screenshots/screensaver-clock-date.png)

### News

The time and date, with headlines from up to three news feeds. They are the same feeds as on [Glasshouse Home](home/clock.md#news). Choose an example feed or paste an RSS or Atom address, then press **Add**. **Headlines** chooses where the stories appear.

=== "Under the clock"

    ![News with the source and headline beneath the date](../screenshots/screensaver-news.png)

=== "Bottom left"

    ![News with the headline at the bottom left, separate from the clock](../screenshots/screensaver-news-left.png)

=== "Adding feeds"

    ![Feed address field and six example feeds](../screenshots/news-feed-editor.png)

### Panel vitals

A clock with readings from the TV: panel hours, temperature, memory, network, picture and the remote's battery. **Panel vitals (tiles)** is an earlier design.

=== "Panel vitals"

    ![Panel vitals with a clock beside six groups of TV readings](../screenshots/screensaver-vitals.png)

=== "Panel vitals (tiles)"

    ![Panel vitals (tiles) with six graphite tiles showing temperature, memory, the time, the processor, panel hours and the remote's battery](../screenshots/screensaver-vitals-tiles.png)

### Home Assistant: Ambient

A clock and date above up to three Home Assistant readings. Each reading has an icon. Choose **Values only** to hide the names.

![Home Assistant: Ambient screen saver: clock, date and three Home Assistant readings on pure black](../screenshots/screensaver-ha-ambient.png)

You see this and Data Display once you [connect to Home Assistant](../HOME-ASSISTANT.md#configuring-the-home-assistant-api). Open **Screen saver settings** to pick the sensors and name them.

### Home Assistant: Data Display

Shows 2 to 100 readings from Home Assistant, one at a time. **Cycle speed** sets how long each stays, from 5 to 60 seconds.

For percentages, the ring around the icon fills to match the reading. The marks below the value show where you are in the list. With more than ten readings, a counter takes their place.

=== "Reading"

    ![Home electricity use in watts with the first of four readings highlighted](../screenshots/screensaver-ha-display.png)

=== "Percentage"

    ![A green ring showing greenhouse humidity at 68%](../screenshots/screensaver-ha-display-percent.png)

=== "Text"

    ![Washing machine status showing Ready to unload](../screenshots/screensaver-ha-display-text.png)

=== "Its settings"

    ![Home Assistant: Data Display's settings dialog: Cycle speed and Value colour, then Add entity and the ordered list of entities with their labels](../screenshots/screensaver-ha-display-ui.png)

## Picture frame

Shows your own pictures, photos on your network, or art and photography from free collections. Open **Picture frame settings** to choose.

| Source | What you can add |
| :-- | :-- |
| **Your pictures** | Up to 100 images, uploaded from your browser |
| **Network folders** | Up to 10 folders of JPEGs on a DLNA server, such as Plex, Jellyfin or a NAS |
| **Immich** | Up to 20 albums from your own [Immich](https://immich.app) server |
| **Collections** | Space telescopes, photography and paintings |

Each picture can stay from 30 seconds to an hour, whole or filling the screen. **Previous** and **Next** on the tab change the one on screen.

You can also use it as the [No Signal screen](inputs.md#no-signal-screen), where the remote's **Left** and **Right** step through the pictures.

??? note "Setting up Immich"

    You need Immich 1.135 or later.

    1. In Immich, open **Account settings > API Keys** and make a key with only `album.read`, `asset.read` and `asset.view` ticked.
    2. In **Picture frame settings**, give the server's address and the key. An address on the internet must start with `https://`.
    3. Choose the albums.

    ![Choosing Immich albums in the Picture frame settings](../screenshots/picture-frame-immich.png)

    Each label shows the album's name and the day the photo was taken. Videos, and photos someone else added to a shared album, are left out.

    Only this TV keeps the key, and it is sent only to your server. **Remove** deletes it, with the pictures fetched.

??? note "The collections"

    | Group | Where they come from |
    | :-- | :-- |
    | **Space** | The [James Webb](https://esawebb.org/images/) and [Hubble](https://esahubble.org/images/potw/) telescopes |
    | **Photography** | Wikimedia Commons' [featured pictures](https://commons.wikimedia.org/wiki/Commons:Featured_pictures): landscapes, skies, the night sky, animals, plants and architecture |
    | **Paintings** | The [Rijksmuseum](https://data.rijksmuseum.nl/) and the [Cleveland Museum of Art](https://www.clevelandart.org/open-access) |

    All are free to show. Some licences need the credit to stay on screen, so it shows small in a corner.

    The TV downloads one picture at a time, and only once you choose a collection.

??? note "Labels"

    A label shows the title, artist and date: for 20 seconds after each change, always, or never. Your own pictures have none until you add one with **Label**. **Labels from file names** fills them in from names such as `Vincent van Gogh - The Starry Night, 1889.jpg`.

> [!TIP]
> On an OLED, set **Power off after** and keep the time between pictures short. Each picture moves slowly, but it is still a still picture.

## Video

Plays the videos you chose for [Glasshouse Home's background](home/background.md), without sound. It needs webOS 10 or later and at least one saved video. You can show the clock, date, weather and captions over it, and choose their size and place. **Fallback screen saver** (shown for **Video** and video-playing installed app screen savers such as WebOS Aerial Screensaver) picks a non-video screen saver to show while another app holds the video, such as a paused movie; it defaults to Clock.

## Community screen savers

The **Community** sub-tab has screen savers made by others, such as **Music highway** and **Pigs - Three Different Ones**. Each shows its author and licence. [Community add-ons](community.md) explains how they are checked.

## Add your own

[Writing a screen saver](../development/WRITING-SCREENSAVERS.md) explains how to make one. Copy its folder to the TV and open the tab:

```sh
scp -r my-saver root@<tv-ip>:/var/lib/tvweb/screensavers/
```

If something is wrong with it, the tab says what.

## Screen savers from homebrew apps

Screen savers from Homebrew Channel apps are listed too: Custom Screensaver, the two Aerial ones and Idlegif. Choose them here, not in the app, so they stay after a restart. Their settings stay in the app.

On webOS 10 and later, these are [experimental](../experimental.md) and need switching on first.
