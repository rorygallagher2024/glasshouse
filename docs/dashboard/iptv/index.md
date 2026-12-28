# TV & Radio

Bring the TV’s own channels, IPTV and internet radio together in one guide. [Combine duplicate channels](sources.md#the-same-channel-on-two-sources) to give them a single number.

![Watch showing Wild Atlantic on the TV, its progress and the next programme above the channel list](../../screenshots/iptv-watch.jpg)

<div class="grid cards" markdown>

-   **[Sources](sources.md)**

    ---

    Playlists, provider logins, tuners on your network, internet radio and the TV's own channels.

-   **[Choosing channels](channels.md)**

    ---

    Pick the channels you want, then name, number and group them.

-   **[The guide](guide.md)**

    ---

    What's on, reminders, search, lists, sport and the PIN lock.

-   **[Watching and recording](watching.md)**

    ---

    The remote's buttons, subtitles, radio screens, pausing and recording.

</div>

## Getting started

Open **TV & Radio** on the dashboard.

* **Already tuned channels on the TV?** Choose **Open guide on TV**. Aerial, cable and satellite channels appear automatically. If they’re missing, check **Settings → Sources → This TV’s own channels**. [Choose how to play them](sources.md#choose-what-plays-them).
* **Have a playlist or a tuner on the network?** Under **Settings → Sources**, [add your source](sources.md), then select what you want under [Pick channels](channels.md#the-channel-manager) or **Manage channels**. A long playlist can take up to a minute to load.
* **Just exploring?** Choose **Add Free-TV** for free channels from broadcasters or **Add internet radio** for stations around the world.

Click a channel under **Watch** to play it on the TV, or open [the guide](guide.md) to see what’s on later.

The channel playing on the TV stays at the top of **Watch** while you search or filter the list. When guide listings are available, you can see how far through the programme you are and what’s next. **Settings** shows the source and channel counts.

![The TV & Radio tab with no source: cards for M3U link, Xtream login and Internet radio, then Satellite tuner, HDHomeRun and Add Free-TV](../../screenshots/iptv-first-run.jpg)

## On the dashboard

| Section | What it does |
| :-- | :-- |
| **Watch** | Shows your TV channels and what is on. Click one to play it on the TV. |
| **Radio** | Shows the station playing on the TV, with programme listings, audio format and bitrate where available. |
| **Settings** | Sources, opening options, playback, recordings and channel checks. **Guide and playback** includes [Timeshift](watching.md#pause-live-tv). |

Search by name or programme, or narrow the results to **On Home**, a list or a group. Watch and Radio remember separate searches. The current station stays visible above the results while you browse.

When the TV receives a song title and artist, **Radio** shows them above the station list. The dashboard reads the TV’s copy without connecting to the station. With **Black screen** selected, the player stops checking for titles.

![Radio showing the song, artist and programme playing on Stereo FM above the station list](../../screenshots/iptv-radio.jpg)

In **Settings**, choose a topic to see just those controls. **Channels** groups logos, channel checks and PIN settings. **Radio** controls what appears on the TV while a station plays. Choose **All** to see everything again.

![TV & Radio Settings with topic filters above the sources and guide controls](../../screenshots/iptv-settings.jpg)

## On the TV

* **On Glasshouse Home**, your chosen channels have a row of their own, with the guide at its end.
* **With any other launcher**, add the **Glasshouse IPTV app** in **Settings**. It gets a tile like any other app, and closes itself when you leave it.
* **From the remote**, set **The remote's Guide button** to **Glasshouse IPTV guide**. It then opens from any app or input. On webOS 11 this works only on [some firmware](../../features-by-version.md#why-some-versions-are-not-offered).

### Opening options

These are for the Glasshouse IPTV app, under **Settings → Opening the guide**. All are off to begin with.

| Option | What it does |
| :-- | :-- |
| **Open on the last channel** | Starts the channel you last watched instead of the guide. |
| **Back goes to the previous channel** | **Back** switches between the last two channels once any open menu or [live pause prompt](watching.md#pause-live-tv) is handled. **Home** leaves the app. |
| **Start on Glasshouse IPTV** (experimental) | The TV starts on Glasshouse IPTV instead of its last input. For webOS 4 to 11. |

??? note "More about starting on Glasshouse IPTV"

    * It opens once each time the TV is switched on. If Glasshouse is not ready within a minute, the last input opens instead.
    * After a power cut, the TV starts on its last input, or on Glasshouse Home where that is on with **Open Home at power-on**.
    * A device on an HDMI input is no longer switched on together with the TV.
    * LG's own input list shows **Glasshouse IPTV** as an input.
    * It works with Glasshouse Home on too, and turns off [Start on Glasshouse Home](../home/startup.md#when-the-tv-is-switched-on).

## Privacy

Playlist links and logins stay on the TV. The dashboard never shows them again, and they are not sent to Home Assistant or written to logs. See [Security](../../SECURITY.md#iptv).
