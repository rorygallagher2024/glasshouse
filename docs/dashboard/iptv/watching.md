# Watching and recording

Choose a channel in the guide, on Glasshouse Home or on the dashboard, and it plays full screen.

![IPTV playback banner showing Wild Atlantic and the next programme on a sample channel](../../screenshots/iptv-playback-banner.jpg)

## Buttons

| Button | What it does |
| :-- | :-- |
| **OK** | Show or hide the banner |
| Hold **OK** | The player's menu |
| **Up / Down**, **CH+ / CH−** | Change channel. Hold to skip through them quickly. The Magic Remote's wheel changes channel too. |
| **Left** | The channel list |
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

The sound track you pick is kept for that channel. Subtitles stay on, in the language you chose, for every channel that has them.

## Radio

Stations play behind a radio screen, chosen under **Settings → Guide and playback → Radio screen**. They are dark and keep moving, to look after an OLED panel.

=== "Now playing"

    ![The Now playing radio screen: clock, date, station logo, current track and artist on black](../../screenshots/radio-now-playing.jpg)

    A slowly moving clock with the station and, where it sends them, the track and artist.

=== "Wireframe glasshouse"

    ![The radio screen with a wireframe glasshouse over the clock, date, station, track and artist](../../screenshots/radio-wireframe.jpg)

    The same details under a glasshouse that lights up with the music. On TVs where the sound can't be read, it moves slowly by itself.

=== "Scrolling waveform"

    ![The radio screen with a scrolling waveform in shades of violet, over the clock, date and station](../../screenshots/radio-waveform.jpg)

    The last ten seconds of the music, with bass, middle and treble in different shades.

There is also **Logo only**, **Station name** and **Black screen**. To have your screen saver start instead, switch on **Screen saver during radio**. The station keeps playing.

## Pause live TV

Choose **Off**, **On demand**, or **Always** under **Pause live IPTV** on the TV & Radio tab. **On demand** starts saving to USB when you press **Pause**. **Always** saves from the start of full-screen playback.

**Pause** freezes the picture. **Play** resumes from the recording. With **On demand**, the recording uses recent stream data to start near the paused picture. On some TVs **Play** then shows black for a moment and skips about a second. **Left** and **Right** jump 30 seconds in the recording.

With **On demand**, the recording continues when you skip forward to live or confirm **Back to live?**, so you can rewind again. **Stop** ends the recording and returns to the live stream. The player asks before changing channels and ends the recording when you leave it.

Use a FAT32 or exFAT USB stick with at least 512 MB free. Only MPEG-TS channels can pause. With **On demand**, a channel at an https address can also only pause on TVs whose system can relay it, which takes Node.js 12 or newer. The CX, C1 and B8 run older versions. On providers that offer it, **Yellow** switches the channel to MPEG-TS.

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
