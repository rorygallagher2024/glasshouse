# TV and radio sources

A source is where channels come from. Add up to eight under **TV & Radio → Settings → Sources**.

| Source | What you need |
| :-- | :-- |
| **M3U link** | A playlist address from your provider, and a guide link if there is one. A link to a [single stream](#a-single-stream) works too. |
| **Xtream login** | The server, user name and password. The guide is included. |
| **[HDHomeRun](#hdhomerun)** | The tuner's address |
| **[Satellite tuner](#satellite-tuner-enigma2)** | The address of an Enigma2 receiver |
| **[Internet radio](#internet-radio)** | Nothing: pick a country |
| **Free-TV** and **iptv-org** | Nothing: public lists of free channels |
| **[The TV's own channels](#the-tvs-own-channels)** | Channels tuned on the TV |

![Sources on the TV & Radio tab: This TV's own channels, with 146 satellite channels, switched on, then Free-TV](../../screenshots/iptv-sources.jpg)

Each source shows its number of channels and when it was last read. An Xtream login also shows when it expires and how many streams it allows. Use **Refresh**, **Edit** or **Remove** on any of them.

> [!TIP]
> Some free channels play only in their own country, or go offline. [Check channels](channels.md#hide-channels-that-do-not-work) finds and hides them. Glasshouse does not run or check the [Free-TV](https://github.com/Free-TV/IPTV) and [iptv-org](https://github.com/iptv-org/iptv) lists.

## A single stream

To add one channel, paste its `.m3u8` link as an **M3U link** and type the channel's name under **Name on the row**. It becomes a source with that one channel. For more than a few, put them in a playlist of your own, as each link uses one of the eight sources.

## Keeping sources up to date

Playlists are read again every night, and programme listings every six hours. If your provider's links stop working after a few hours, choose a shorter time under **Read the playlist again** in the source's form.

If a playlist can't be reached, the channels you had stay. If a login is refused, Glasshouse stops trying until you edit or refresh the source, so your account isn't locked.

??? note "Fill gaps in the guide"

    An HDHomeRun, M3U or Xtream source can have up to three more guide links. Edit the source, open **More guides for missing channels** under **Guide link (optional)**, and enter XMLTV links in order of preference.

    * Later guides only fill missing channels and gaps in the schedule.
    * Channels are matched by their XMLTV ID, then by name. HD and SD versions are kept apart.
    * If the playlist has no logo for a channel, the guide's is used.
    * A guide that needs a login takes it in the link: `http://user:password@host/...`.

??? note "Tvheadend"

    Put the login in the playlist link:

    ```
    http://user:password@tvheadend.local:9981/playlist/channels?profile=pass
    ```

    Glasshouse uses the same login for its channels, as long as they use the `pass` profile on the same server. Channels with a login or ticket of their own are left alone.

??? note "A backup link for a channel in your own playlist"

    Add a second link to the channel's `#EXTINF` line. Both must be HLS, and the backup must be HTTPS and need no login:

    ```
    #EXTINF:-1 glasshouse-fallback="https://backup.example/news.m3u8",News
    https://example.com/news.m3u8
    ```

    If the first link fails while you watch full screen, the backup plays. Previews, radio, recordings and channel checks use the first link only.

## Internet radio

Press **Add internet radio**. Stations come from [Radio Browser](https://www.radio-browser.info/), a free community directory, with their logos.

* **Most popular** adds up to 1,000 working stations from one country, or from around the world, grouped by genre. Pick the ones you want in **Manage channels**. They stay in your lineup even when they are no longer among the most popular. If you add a whole genre, its stations change with the list.
* **Choose your own** lets you search by name and add up to 200 stations one by one. They go straight into your lineup. Press **Edit** on the source to change them later.

![Choosing your own radio stations](../../screenshots/iptv-radio-stations.jpg){ width="480" }

## HDHomeRun

Choose **Tuner on your network → HDHomeRun** and enter its address. Glasshouse reads the channels already scanned on the tuner. A guide link is optional.

If every tuner is busy, wait for one to become free and press **OK** to try again. Protected channels can't be played.

## Satellite tuner (Enigma2)

Choose **Tuner on your network → Satellite tuner** and enter the receiver's address, such as `192.168.1.10`. If its web interface asks for a login, switch on **The tuner requires authorization**.

Glasshouse reads OpenWebif or a Dreambox's DMM WebInterface. TV and radio bouquets become groups, with their channel order, logos and a week of listings.

* Radio stations take about 4 to 6 seconds to start.
* **Timeshift** can [pause live channels](watching.md#pause-live-tv) in MPEG-TS or Transcoding, from the first **Pause**.
* **Switch a tuner to the requested channel** lets a channel take over a tuner that is showing live TV. A tuner that is recording, or streaming to someone else, is never touched. It is off to begin with.

??? note "Stream formats and ports"

    **Yellow** on the remote switches a channel between the formats the tuner offers:

    | Format | What it is |
    | :-- | :-- |
    | **MPEG-TS** | The original picture, with every sound track. Every channel starts this way. |
    | **Transcoding** | A smaller H.264 picture at the size set on the tuner, with one sound track and no subtitles |
    | **HLS** | Also transcoded, and played straight from the tuner. It starts with a few seconds of a placeholder picture. |

    * The tuner transcodes one channel at a time, so two TVs can take it from each other.
    * HLS is not offered where the tuner wants a login for it, as the TV's player can't send one.
    * The picture normally comes from port 8001, and transcoding from port 8002. **Stream port** and **Transcoded stream port** change them.

## The TV's own channels

Satellite, aerial and cable channels tuned on the TV are in the same guide, with their listings. **Guide opens on** under [Guide filters](guide.md#tabs) can follow the channel you are watching.

![The guide with satellite channels and internet channels in one list, each saying which it is](../../screenshots/iptv-tv-channels.jpg)

They keep the TV's own numbers, and have a **Satellite**, **Aerial**, **Cable** or **Live TV** tab. To leave them out, switch off **This TV's own channels** under **Sources**.

### Choose what plays them

**Open TV channels in** has two choices:

| | **LG's Live TV** | **Glasshouse** |
| :-- | :-: | :-: |
| Channel up and down goes through all your channels | ➖ | ✅ |
| Preview in the guide | ➖ | ✅ |
| Subtitles | ✅ | ✅ |
| A choice of sound track | ✅ | ➖ |
| Red button | ✅ | ➖ |
| Your picture settings for TV channels | ✅ | ➖ |

With **Glasshouse**, you can hold **OK** and choose **Open in LG's Live TV** at any time. Channels that only LG's Live TV can show, such as ones that come over the internet, open there by themselves.

It also decides what opens from elsewhere:

* **TV** on Glasshouse Home, in the input bar and in Glasshouse Bar goes to the TV channel you watched last. The bars need the Glasshouse IPTV app for that.
* A channel in Home's **Channels** row opens in the one you chose.

### Good to know

* It works on webOS 3 to 10, and is offered on webOS 11, where it has not been tried yet. Satellite, aerial and cable have been tried.
* These channels can't be recorded or paused.
* Listings come from the broadcast. After the TV starts, they fill in once a TV channel has been on for about a minute.
* After a retune, new channels appear within an hour. A channel that was renamed may have to be added again.
* LG Channels are left out.

[Performance](../../performance.md#tv-guide) compares this guide with LG's.

## The same channel on two sources

A channel you get by satellite and in a playlist, for example, can be shown once with one number.

![The panel Channels on more than one source: five channels, each with its satellite and playlist versions side by side, over the button Combine 5](../../screenshots/iptv-same-channels.jpg)

* **All at once:** in **Manage channels**, press **Show each once…**, untick any that aren't the same channel, then press **Combine**.
* **One at a time:** hold **OK** on a channel in the guide and choose **Same channel as…**.
* **Choose which source plays:** hold **OK** on the channel and choose **Source**. The TV's own is used unless you change it.
* **Undo it:** hold **OK** and choose **Separate these channels**.

If the source you chose stops working, another takes over after a few seconds and the TV says which. Yours is tried again later.

??? note "Limits"

    * The TV's own channels can only take over for a playlist's when **Open TV channels in** is set to **Glasshouse**.
    * A combined channel is recorded from its playlist, as the TV's own can't be recorded.
    * If the chosen source has no listings, another source's are shown.
