# Watching and recording

Choose a channel in the guide, on Glasshouse Home or on the dashboard, and it plays full screen.

![IPTV playback banner showing Wild Atlantic and the next programme on a sample channel](../../screenshots/iptv-playback-banner.jpg)

## Buttons

| Button | What it does |
| :-- | :-- |
| **OK** | Show or hide the banner, or open the channel list during a live pause recording |
| Hold **OK** | The player's menu |
| **Up / Down**, **CH+ / CH−** | Change channel. Hold to skip through them quickly. The Magic Remote's wheel changes channel too. |
| **Left** | The channel list, or back ten seconds during a live pause recording |
| **Right** | Forward ten seconds during a live pause recording; otherwise, on a radio station, the next [radio screen](#radio) |
| **Rewind / Fast forward**, on remotes that have them | Back and forward, as **Left** and **Right** in a recording |
| **Number buttons** | Go to a channel by its number |
| **Info** | What's on now and next |
| A button set to **Programme info** | What the programme is about. Press it again to close. |
| **Red**, or a **previous channel** button | The channel you watched before |
| **Green** | Sound tracks |
| **Blue** | Subtitles |
| **Yellow** | Stream format, where there is a choice |
| **Back** | Close what is open, then return to where you came from |

Changing channel stays within the group you chose from, such as a list or **On Home**.

### The player's menu

Hold **OK** for everything in one place, which is handy on remotes without colour buttons. It has recent channels, groups, sound, subtitles, source and stream, and lists only what the channel offers.

![The player's menu over a channel, with its sound, subtitles and stream](../../screenshots/iptv-player-menu.jpg)

### Sound and subtitles

The sound track you pick is kept for that channel. Subtitles stay on, in the language you chose, for every channel that has them. On webOS 10 and later, the TV's own channels have subtitles only in LG's Live TV: hold **OK** and choose **Open in LG's Live TV**. Pause recordings also play teletext and DVB subtitles.

## Radio

Stations play behind a radio screen, chosen under **Settings → Radio → Radio screen**. On the TV, press **Right** to go through them. Your choice is kept. They are dark and keep moving, to look after an OLED panel.

![The radio screens to choose from, each as a small drawing](../../screenshots/radio-screens.jpg)

=== "Now playing"

    ![The Now playing radio screen: clock, date, station logo, current track and artist on black](../../screenshots/radio-now-playing.jpg)

    A slowly moving clock with the station and, where it sends them, the track and artist.

=== "Wireframe glasshouse"

    ![The radio screen with a wireframe glasshouse over the clock, date, station, track and artist](../../screenshots/radio-wireframe.jpg)

    The same details under a glasshouse that lights up with the music. On TVs where the sound can't be read, it moves slowly by itself.

=== "Scrolling waveform"

    ![The radio screen with a scrolling waveform drawn as one thin line, over the clock, date and station](../../screenshots/radio-waveform.jpg)

    The last ten seconds of the music, as one thin line that rises with each beat.

There is also **Logo only**, **Station name** and **Black screen**. To have your screen saver start instead, switch on **Screen saver during radio**. The station keeps playing.

## Pause live TV

With a USB stick, **Timeshift** can record from **Pause** (**On demand**) or from the start of full-screen playback (**Always**). With **Always**, satellite tuner channels (a Dreambox, for example) and Tvheadend pass channels switch to **On demand** by themselves. **Play** resumes. **Left** and **Right** skip ten seconds per tap or move faster when held. **Back** asks before returning to live from a pause or delayed playback. **Green** switches between recorded sound tracks at the current picture.

[Supported streams and remote controls](../../development/details/tv-radio.md#timeshift)

**Timeshift** and the stick are only for the recording. Two kinds of channel pause and rewind without them:

* **Channels with an archive** from an M3U playlist's catch-up: **Play** carries on from the archive.
* **Streams that keep their own past**, two minutes or more (a DVR window).

On these, **Rewind** and **Fast-forward** jump 10 seconds, while **Left** still opens the channel list. With the Magic Remote, drag the dot on the band's progress bar, or click the bar, to go to that moment of the programme, and **Back to live** returns to live.

## Record

In the guide, press **Yellow** on a programme and choose **Record**. For a whole series, choose **Record every episode**. A red dot marks what will be recorded.

Recordings are in the guide's last tab. **OK** plays one, and **Yellow** twice removes it.

* The stick must be FAT32 or exFAT, with at least 1 GB free. An HD channel uses about 3 GB an hour.
* One programme is recorded at a time, from channels with an MPEG-TS stream.
* The TV must be on, or in a standby where Glasshouse keeps running.
* Recording uses one of your account's streams. If you only have one, you can't watch another channel meanwhile.
* Recordings run five minutes past the end. **Recording margins** on the dashboard changes this.

??? note "More about recordings"

    * They are in a folder called *Glasshouse recordings*, as files any player can open, in parts of 3.5 GB.
    * A series is matched by title on that channel, a week ahead, up to three at a time.
    * Two recordings whose times overlap, margins included, can't both be set.

## If a channel does not play

| Problem | What to try |
| :-- | :-- |
| It keeps stopping or freezing | Press **Yellow** and choose the other format. For an Xtream account, **Start Xtream channels as MPEG-TS** starts every channel in that format. |
| It says all streams are in use | Stop watching on another device, then press **OK** |
| It never starts | Run [Check channels](channels.md#hide-channels-that-do-not-work), or **Refresh** the source |
| A satellite station does not play | Run a channel scan on the tuner |

??? note "How playback works"

    * **Reconnecting:** a stream that stops is opened again by itself, with the last picture held on screen. A channel that has played is tried for up to 20 minutes.
    * **Buffering:** a channel that runs dry waits for more before it goes on, and Glasshouse remembers what it needed.
    * **Changing format:** where a provider has both HLS and MPEG-TS, a channel that keeps failing switches to the other. With **Start Xtream channels as MPEG-TS** on, it only reconnects.
    * **One connection:** Glasshouse opens each channel once, and closes the oldest first if your account's limit would be passed. Other devices on the account still count.
    * **Which player:** MPEG-TS channels play in Glasshouse's own player. HLS, satellite tuner channels, paused TV and unusual video formats use the TV's.
    * **Sound:** where a channel has both AAC and Dolby sound, Glasshouse's own player uses AAC.
    * **Screen savers** stay off while you watch full screen, and sources aren't refreshed.
