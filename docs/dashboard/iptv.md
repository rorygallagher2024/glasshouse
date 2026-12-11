# IPTV

IPTV places channels from your IPTV provider, or from a satellite receiver on your network, into a dedicated row on Glasshouse Home, positioned below Channels, and into the IPTV guide. The channels come from a source added on the **IPTV** tab (`/?tab=iptv`): an **M3U playlist link**, an **Xtream Codes login** or a **satellite tuner**, or the free **Free-TV** list for someone with no provider. An M3U link can have an XMLTV guide link beside it (Xtream logins include their own guide automatically). The **IPTV** tab is available regardless of whether Glasshouse Home, Glasshouse Bar or LG's Home is active. A guide link that needs a login takes it the way a playlist link does, as `http://user:password@host/...`.

## Getting started

With no source yet, the **IPTV** tab says what IPTV adds to the TV and offers the three kinds of source as cards. A card opens its form, which has the three kinds along its top to switch between. **Name on the row** is optional: left blank, the source is named after its server.

![The IPTV tab with no source: what IPTV adds, the Xtream login, M3U link and Satellite tuner cards, and Add Free-TV below them](../screenshots/iptv-first-run.jpg)

* **No IPTV provider:** **Add Free-TV** adds the playlist of the [Free-TV project](https://github.com/Free-TV/IPTV), about 2,000 channels from around the world that their broadcasters show free of charge, in a group for each country. Glasshouse does not run or check the list: it is read from GitHub like any other M3U link, refreshed every night, and removed like any other source. Some of its channels play only in their own country.
* **Reading:** A new source is read on the TV, which takes up to a minute for a long playlist. The tab follows it meanwhile.
* **Picking channels:** Once the source is read, the tab says how many channels it has and offers **Pick channels**, which opens the channel manager described under [Choosing channels](#choosing-channels). Until a channel is in the lineup, the tab shows the sources alone: the Guide button, playback and **Open guide on TV** appear once there are channels to act on.

![The IPTV tab once Free-TV is read: 2,182 channels in the playlist, none in the lineup yet, and Pick channels](../screenshots/iptv-pick-channels.jpg)

* **Background sync:** The playlist is parsed locally on the TV upon entry and refreshed automatically every night; the TV guide (XMLTV) is updated every six hours.
* **Account status:** Each configured playlist displays its live channel count, last sync timestamp, subscription expiry date, and maximum simultaneous streams allowed.
* **Playlist actions:**
    * **Refresh:** Re-reads the playlist and guide immediately.
    * **Edit:** Updates credentials or URLs (leaving the password blank preserves the existing password).
    * **Remove:** Deletes the playlist, cached guide, and associated channels from the TV.
* **Satellite tuner (Enigma2):** **Add a satellite tuner** takes the address of an Enigma2 receiver (for example `192.168.1.10`) and, with **The tuner requires authorization** on, only if its web interface asks for one, a user name and password. Glasshouse reads the tuner's OpenWebif: every TV and radio bouquet becomes a group, listed under TV and Radio in **Manage channels** (a radio bouquet by its provider's name alone), channels keep their bouquet order as numbers, logos are the tuner's picons, and the guide covers a week, read from the tuner every six hours. A radio station plays with Glow in the colours of its logo filling the screen and the logo softly blurred in the middle, drifting so a panel does not keep it, once the band closes. It starts some 4 to 6 seconds after it is chosen, as the tuner sends a station's sound in bursts a few seconds apart. A station the tuner's bouquet still lists but the satellite no longer carries there does not play: the tuner's own channel scan puts it right. Several tuners can be added, each as its own playlist. The picture comes from the tuner's stream port, the one its own bouquets name (usually 8001), and the TV passes it on to the player, which lets Home choose among the channel's sound tracks. **Stream port** overrides it, for a tuner whose channels are to come from a different port instead. A tuner whose OpenWebif says it can transcode, found each time its channels are read, is offered **Transcoding** on **Yellow** for every channel, beside MPEG-TS and HLS: the tuner's encoder sends the picture as H.264 at the size set on the tuner (720p, for example) with one AAC sound track and no subtitles, through the TV like MPEG-TS. It comes from the tuner's port 8002; **Transcoded stream port** sets another. A tuner that asks for a login there too is asked again with the saved one when it refuses a channel, and from then on at once; without a saved login, Home says the tuner wants one. Turning **The tuner requires authorization** off removes the saved login. A tuner's channel cannot be paused. A tuner that also serves HLS (openATV's HLS in Transcoding Settings) is found to do so each time its channels are read, from its OpenWebif: **Yellow** then switches a channel between MPEG-TS and HLS, which plays straight from the tuner, transcoded to H.264 with one AAC sound track. Every channel starts as MPEG-TS until switched. The tuner transcodes one channel at a time, so two TVs playing different channels as HLS take it from each other, and its HLS starts with a few seconds of a placeholder picture. HLS with a login of its own is not used, as the TV's player cannot send one. With the **Switch a tuner to the requested channel** switch on (off by default), a channel that finds every tuner busy moves the tuner showing live TV to it. A free tuner is used as it is, and a tuner recording or streaming for someone else is never touched. The tuner is asked one request at a time, and the guide is only read for bouquets that have a channel in the lineup.
* **Channel logos:** Displays the playlist's logo on each IPTV tile. Switched off, channels show their names instead. The switch is under **Guide and playback** on the **IPTV** tab.
* **Open guide on TV:** Once the lineup has channels, opens Glasshouse's IPTV guide directly on the TV from the **IPTV** tab — inside Glasshouse Home when it is active, or in the standalone **Glasshouse IPTV** app (`com.tvweb.iptv`) when Glasshouse Bar, Glasshouse Minimal, a custom launcher or LG's Home is active.
* **Watch from the browser:** Once channels are in the lineup, the **IPTV** tab opens on **Watch**, showing every channel with its number, logo, current programme and progress bar, and what is on next. A channel with no guide shows its group under its name, or only its name when a group is chosen, so the cards stay short. Long lineups show 120 channels at a time, with **Show more** below. Filter by **Starred**, **Radio** (shown when the lineup has radio stations among its TV channels), custom lists or lineup sections, search by channel or programme name, and click any channel to start playing it on the TV immediately (switching smoothly in place if IPTV is already open). Switch to **Settings** beside **Watch** to manage sources, opening options, playback settings and recordings.

    ![The IPTV tab on Watch: 55 UK channels from Free-TV in the lineup, five of them starred, as cards with their numbers and logos](../screenshots/iptv-watch.jpg)
* **Glasshouse IPTV app:** Installs a standalone **Glasshouse IPTV** app (`com.tvweb.iptv`) on the TV so IPTV appears as a regular app tile in LG's Home, Glasshouse Bar, Quick Access and Remote button remapping, and works with the remote's **Guide** button across all supported webOS versions even with Glasshouse Home switched off. It is not preloaded and closes itself when you exit the guide or switch apps, using no memory while closed.
* **Failure handling:** If a playlist is temporarily unreachable, the previous channel list is retained. If login authentication is refused, automatic retries pause until edited or refreshed manually, preventing account lockouts from repeated failed attempts.

## Choosing channels

IPTV subscriptions often contain tens of thousands of streams. Glasshouse organizes them into two tiers:

* **The Lineup (up to 2,000 channels):** The active channel collection stored on the TV, numbered like a traditional broadcaster guide.
* **Home's row (up to 60 starred channels):** The favourite channels chosen with a star to appear directly on the Glasshouse Home screen.

Clicking **Manage channels** on the **IPTV** tab (**Pick channels** while the lineup is empty) opens a dedicated three-column channel manager:

![The IPTV channels page: the provider's groups on the left, the UK group open in the middle with three channels picked, and the lineup on the right, under the seven channels starred for Home's row](../screenshots/iptv-channels-web.jpg)

#### Channel name cleanup

Names from providers are automatically normalized for readability on the TV:

* Country and tier prefixes (such as `"VIP: "` or `"UK| "`) are displayed as small prefix labels.
* Resolution and codec tags (such as `ᴴᴰ`, `ᴿᴬᵂ`, or `HEVC`) appear as small quality badges.
* Letters in circles that some playlists put in a name, such as `Ⓖ` and `Ⓢ`, are left out.
* ALL-CAPS names are converted to Title Case.
* Original provider names remain intact when hovering over a channel.

#### The three-column channel manager

* **On the left (Groups):**
    * Lists the provider's channel categories grouped by country or tier, showing total channel count and how many are currently in your lineup.
    * **Filter groups:** Quickly filters the list by category name.
    * **Radio:** Radio stations are recognised where the source marks them: a satellite tuner's radio bouquets and services, an Xtream account's radio streams, and M3U entries with `radio="true"` or `tvg-type="radio"`. A group of radio stations only is listed after the TV groups, under **Radio**. A playlist that marks nothing lists its stations as TV channels.
    * **Hidden groups:** Unwanted categories (foreign languages, movies, adult) can be moved to the end and excluded from searches.
* **In the middle (Group channels & search):**
    * Displays channels for the currently selected group, or search results from **Find a channel by name** across the whole playlist (**Only in** restricts search to the active group).
    * Channels already in your lineup display their assigned channel number.
    * **Add** / **Take out:** Instantly adds or removes individual channels.
    * **Add the whole group:** Creates a dynamic lineup section that follows the provider: newly added provider channels join automatically, and dropped channels are removed. Drag channels to reorder them (new channels append to the end).
    * **Take out group:** Removes all channels belonging to the group from the lineup at once.
* **On the right (Lineup & Home row):**
    * **Home's row:** Starred channels displayed at the top in row order. Click a channel to locate it in the lineup, use **Arrange the order** to reorder via drag-and-drop or arrow buttons, or click **Unstar all** to clear the row.
    * **Lineup sections:** Numbered channel blocks. A section starts immediately after the preceding section or at a custom number (e.g. `101`, `401`, like satellite/cable guides).
    * **Customization:** Click a section name to rename it, use arrow buttons to move sections up or down, or click the cross icon to remove a section.
    * **Starring & renaming:** Star a channel to toggle it on Home's row; click the pencil icon (or double-click the name) to rename a channel (clearing the name restores the provider's title).
    * **Empty the lineup:** Clears all channels and sections from the TV.

#### Batch editing and keyboard shortcuts

Multiple channels and groups can be selected across searches and filters:

* **Selecting items:** Click a channel or group checkbox, Shift-click to select a range, or click the master checkbox at the top of a column to select all items.
* **Bottom action bar:**
    * **Groups:** Add selected groups, remove all their channels from the lineup, or hide/show them.
    * **Channels:** Add selected channels to the lineup, add and star them, or choose **Add to…** to create a new section or assign them to an existing section.
    * **Lineup:** Star/unstar selected channels, **Move to…** another section, or remove them (pressing Delete also removes selected channels).
* **Undo:** The **Undo** button at the top reverts up to 20 recent changes (history resets when the TV restarts).
* **Keyboard navigation:** Press Escape to clear the current selection, or press it again to exit the channel manager.

![A search for BBC across every group: 26 channels found, each with its group and, where it is in the lineup, its number](../screenshots/iptv-channels-search.jpg)

#### Mobile, TV app, and TV screen management

* **On mobile phones:** The three columns are presented as swipeable tabs: **Groups**, **Channels**, and **Lineup**.

    ![The lineup on a phone](../screenshots/iptv-channels-phone.jpg)

* **In the TV app:** The **IPTV** section provides remote-friendly lineup editing: view and reorder Home's row, browse provider groups, star/unstar channels with **OK**, and use **Numbers start at** to advance section numbering by hundreds. (Renaming channels requires the web dashboard).

    ![IPTV channels in the TV app](../screenshots/iptv-channels-tv-app.jpg)

* **Directly on the TV screen (Add channels tile):**
    * While arranging rows (hold **OK**), or when the lineup is empty, an **Add channels** tile appears on the row.
    * Selecting it opens a search panel to browse playlists, groups, and channels directly from the couch.
    * **DRM and unsupported streams:** Channels requiring custom player headers or DRM encryption are marked and cannot be added. If an unflagged DRM stream fails to play (such as RTÉ streams in public playlists), Glasshouse identifies the restriction, displays an explanatory notice, and marks the channel as protected from then on.

## Full-screen player and controls

When opening a channel from the IPTV row or live preview, playback opens full screen:

* **Remote navigation:**
    * **OK:** Shows the programme band at the bottom, and hides it again. It has the channel's logo, number and name, the programme on now with its times above its progress bar, what is next under it, and one line along the screen's bottom with the channel's place in its group, the stream's format and the keys' hints, each as the key and what it does ("Green: Sound track").
    * **Left:** Opens the channel list, seven channels of one section running down the left side of the screen with the focus on the middle one. The programme band is hidden while the list is open. **Up** / **Down** scroll the list under the focus, which moves only when the list reaches the first or last channel. **OK** tunes the focused channel, **Right** or **Back** closes the list, and **CH+** / **CH−** switch sections.
    * **Up / Down / CH+ / CH−:** Steps through the channels of the group the channel was picked from: the section or list chosen in the channel list or the guide, or the favourites when it was opened from Home's row. The band's "3 of 12" counts within that group. A channel reached by its number, the search or Sport now is outside it, and the keys then step through the entire lineup. With the channel list open, CH+ and CH− switch sections.
    * **Number keys:** Directly jumps to a channel by its lineup number.
    * **Info:** Displays the programme banner showing what is on now and next (also appears automatically for 5 seconds on each channel change).
    * **Yellow button:** Lists the stream formats, **MPEG-TS** and **HLS**, for a provider account's channel or a satellite tuner's that serves HLS, and **Transcoding** for a satellite tuner's that can transcode, the one playing marked: **OK** on another switches to it. The TV remembers the selected stream format for each channel. A channel switched to **Transcoding** stays transcoded, where the others may switch between MPEG-TS and HLS on their own.
    * **Red:** Back to the channel watched before, and again to the one before that, as a remote's previous-channel key. It remembers the last channel played full screen after the player is closed.
    * **Green / Blue:** **Green** lists the stream's sound tracks and **Blue** its subtitles, with Off first, numbered and the one playing marked as in the channel list: **Up** and **Down** move to another and **OK** takes it, **Right** or **Back** closes it as it is. The lists of Green, Blue and Yellow open in the channel list's place, under the channel's name; with the channel list open, they take its place, and **Left** goes back to the channels. They are there where the stream has them: HLS channels, whose alternative sound and WebVTT subtitles the TV's own player lists, and a satellite tuner's channels, whose sound tracks the TV reads from the stream (Polish and the original in AC-3, for example): the channel opens again with the one chosen, in a second or two. A tuner channel's teletext subtitles (page 777 on Polish channels) are listed with a TXT badge and shown at the bottom of the picture in the full-screen player, in step with it; DVB (picture) subtitles are not shown. Home's own MPEG-TS player plays one sound track and no subtitles. The language chosen is taken again on the next channel that has it, and the band says when a channel has more than its own sound.
    * **Back or Home:** With the band or the channel list open, **Back** closes it first. With neither open, Back or Home returns to Glasshouse Home. If [Live preview](home.md#live-preview) is enabled, the channel continues playing in the preview, silently unless **Preview sound** is on.
* **Playback:** An MPEG-TS channel plays in Glasshouse Home's own player, which reads the stream through the Glasshouse server on the TV. When the provider closes the stream or sends nothing for 15 seconds, the server asks for it again and joins it up, so the picture plays on from what is buffered. A picture that freezes with video still buffered is stepped on after a second and a half and reopened after four seconds, and when the stream itself falls behind, the picture pauses before the buffer runs out and waits until a few seconds are buffered, rather than stuttering. A channel starts once a couple of seconds are buffered, and one that keeps running dry waits for more each time; Home remembers that for the channel, and how often the provider's channels run dry, so the next time it starts with what it needed. A stream that stops arriving, or arrives slower than it plays, is opened again, with the last picture held on screen meanwhile. Where the provider offers a channel as both HLS and MPEG-TS, one that keeps dropping or freezing switches to the other and starts that way next time. A channel that has played keeps being retried for 20 minutes, and a network outage is waited out. A stretch missing from the stream is jumped over as soon as the picture reaches it. When a channel has both AAC and Dolby (AC-3 or E-AC-3) sound, Home's player plays the AAC track. A channel the provider refuses on opening is tried again before Home gives up on it. HLS channels, paused live TV, satellite tuner channels, a channel whose video is neither H.264 nor HEVC, and one Home's player fails to decode twice in a row play in the TV's own player.
* **Preview in the tile:** With **Preview in the tile** enabled under Live preview settings, channels play directly inside their Home tile. Pressing **OK** smoothly expands the video to full screen, and pressing **Back** returns it to the tile without opening a new stream.

![The IPTV row on a C2 in the Alternative View: BBC One previewing in its tile, then BBC Two, ITV1, STV, BBC Alba, BBC Four and BBC Scotland with their logos, what is on now and next, and the guide at the end](../screenshots/iptv-preview-in-tile.jpg)

## Sport now

Many providers of sport give each event a channel of its own and name the channel after it, with its start: "18:00 Nashville - Ottawa | NHL 11/30", "Mosconi Cup @ Nov 30 7:00 PM", "LIVE | CAGLIARI - MILAN | Mon 30 Nov 20:35 CET". Glasshouse Home reads those names from the channels of your lineup, so add the provider's event groups to it under [Choosing channels](#choosing-channels), and lists the day's events in a **Sport now** row above IPTV's: those on now first, then those starting before 06:00 the next morning. Nothing is fetched for it, and the row is there only while there are events.

* **OK** on an event that is on opens its channel. On one still to come it sets a [reminder](#electronic-programme-guide-epg), marked with a dot, and takes it off again; from ten minutes before the start it opens the channel.
* While a channel plays, or in the guide, **OK held** has **Sport now** in its menu: the same list, to go to another event without leaving the player.
* An event ends with the guide's programme on its channel, where the guide has one that is on at the event's start. A name tells no end, so otherwise it counts as on for three hours.
* A time is read in the zone its name gives (UTC, GMT, CET, EET and their summer names, the North American ET, CT, MT and PT, and a few more). Most names give none: those are read in the zone set under **Time zone for sport start times** on the **IPTV** tab, which is the TV's own time until another is picked. Pick the provider's zone where its list is written for another country than the TV's.
* The same event on several channels is listed once, on the first of them in the lineup.
* The names are as fresh as the playlist, which is read once a night: an event the provider adds during the day shows after **Update** on the dashboard.

The row can be moved above or below IPTV's, or hidden, with the others under [Rows & tiles](home.md#rows-tiles). In the Alternative View, which shows no row headings, this row keeps its own, as its tiles carry no channel's name.

## Electronic Programme Guide (EPG)

Whenever the lineup contains channels, an **IPTV Guide** tile remains accessible on the IPTV row (even if no channels are currently starred):

![The guide on a C2: BBC News on BBC Two in focus and previewing at the top, and the lineup's channels with their logos down the left over two and a half hours](../screenshots/iptv-home-guide.jpg)

* **EPG grid view:** Selecting **IPTV Guide** (or pressing **Info** while on the IPTV row) displays a 2.5-hour programme timeline starting 30 minutes before the current time, marked with an amber vertical line at the current time. A title too long for its cell or for the top strip runs along to its end and back once its programme has stood in focus for a moment.
* **Navigation:**
    * **Up / Down:** Moves through channels at the current time slot. The Magic Remote's wheel does the same, a row a notch.
    * **Left / Right:** Scrolls horizontally through time (from 2 hours in the past up to 24 hours ahead, or further back where a channel has an archive, below).
    * **Red / Green:** A day back or on, for an archive's earlier days. A day other than today is named above the hours.
    * **Channel Up / Channel Down:** Pages through channels a full screen at a time.
    * **Top section tabs:** Moving **Up** from the first channel highlights section and favourites tabs; use **Left** and **Right** to switch sections, or point at a tab with the Magic Remote and click it.
    * **Programme details:** The top banner displays the title, start/end times, and synopsis of the focused programme, accompanied by a live preview of the channel.
    * **Tune / Scheduled:** Pressing **OK** on an active programme tunes to the channel; pressing **OK** on an upcoming programme sets a reminder, marked with an amber dot, and pressing it again takes it off. A minute before the programme starts the TV asks, with **Watch** playing its channel on Glasshouse Home; with the screen off, or another question on it, it is not asked. Up to 50 reminders, kept over a restart. **Back** from a channel tuned this way returns to the guide as it was left, in the same tab and place, on the channel playing.
* **Archive (catch-up):** Where an Xtream provider keeps an archive of a channel (often one to seven days, usually on its SD channels), the guide goes back as far as the archive does, and a programme gone by that it still holds is marked with an amber triangle. **OK** on one plays it from its start, a few minutes past its end included, as programmes run late. **Pause** and **Play** pause it, **Left** and **Right** go 30 seconds back and on (a minute each from the fifth press in a row), and the band shows the time played. **Up**, **Down** and the channel keys go to channels live, and **Back** or **Stop** returns to the guide where it was. M3U playlists and receivers have no archive here.
* **Sync schedule:** Guide data is parsed from the playlist's XMLTV URL or Xtream account. XMLTV feeds can list each channel alongside its programmes. The full guide updates every 6 hours, while starred channels on Home's row refresh every 30 minutes. Channels lacking EPG data indicate none is available.
* **Recording to a USB stick:** The first row of the **Yellow** menu, **Record**, records the programme in focus: one on now from that moment to its end, one to come from half a minute before it starts, each to five minutes past the guide's end. It is written to a folder named *Glasshouse recordings* on a USB stick in the TV (FAT32 or exFAT, with 1 GB free; about 3 GB an hour of an HD channel), as an MPEG-TS file any player can open, in parts of 3.5 GB. A programme being recorded, or set to be, has a red dot in the guide, and the same row stops it or takes it off. **Recordings** is the guide's last tab: **OK** plays one, with pause and **Left** and **Right** as for the archive, and **Yellow** twice removes it and its file. One programme is recorded at a time, and only from a channel with an MPEG-TS stream (an Xtream channel, or an M3U link ending in `.ts`). A recording takes one of the account's streams, as a second TV would: on an account that allows one, other channels will not play meanwhile. The TV must be on, or in a standby where Glasshouse runs, for a recording to start; one whose time passed is marked missed.
* **Lists:** **Yellow** on a channel in the guide lists, under Record, the owner's own lists (Sport, Children), each marked with the amber dot where the channel is in it: **OK** puts it in or takes it out, and the last row makes a new list, named on the TV's keyboard. A channel can be in several lists, which change no numbers. Each list is a tab in the guide after the favourites and a page of the player's channel list, and a list left empty goes. Up to 20 lists of 300 channels each. The lists come before the lineup's sections, in the guide's tabs and in the channel list, in the order the dashboard's **Lists** shows them, where **Up** and **Down** move one. On a list's own tab the menu also has **Move up**, **Move down** and **Move first** for the channel in focus, and stays open for the next step.
* **PIN lock:** The last row of the **Yellow** menu, **Locked with the PIN**, locks a channel: Glasshouse Home then asks for a PIN of four digits before playing it, whether from the row, the guide, search, a reminder or a channel change, and does not preview it. The first lock asks for a new PIN, twice; changing a lock asks for it again. Once given it holds until Glasshouse Home is left for an app, an input or standby, four hours at most; a lock just set is in force at once. The number keys type it, or **Up** and **Down** choose each digit and **OK** moves on; five wrong tries make it wait a minute. Once a PIN is set, **PIN lock** on the **IPTV** tab says how many channels are locked, and **Clear the PIN** there, from a phone or computer on the same network, removes a forgotten PIN and unlocks every channel. It is refused on the TV's own dashboard, and through an SSH tunnel to the TV, as both reach Glasshouse as the TV does. The lock is Glasshouse Home's: it keeps a channel from being played on the TV, but does not hide the play links from someone who reaches the TV's server.
* **Groups and the last channel:** **Left** in the player's channel list shows its groups (the lineup's sections and the owner's lists) with how many channels each has; **OK** or **Right** shows that group's channels. The guide, opened on no channel in particular, opens on the channel last watched full screen, which the TV remembers.
* **Without colour keys:** A Magic Remote from 2025 on (MR25, MR26) has no colour keys and no Pause. Everything above is reached with **OK** held for half a second: in the guide it opens the menu **Yellow** opens, which starts with **Groups**, to go to another tab without going up to the tabs, and also has **Search**, and **A day back** and **A day on** where a channel has an archive. It is the player's channel list mirrored on the guide's right, under the channel's name, each row with a picture, a number and a line saying what it does (Groups too, as the player's channel list shows them), and the amber dot where a list holds the channel, the channel is locked or a reminder is set: **Left** or **Back** closes it, and **Right** comes back from Groups or Sport now. In the player it opens a menu in the channel list's place, under the channel's name, with Previous channel, **Sound**, **Subtitles** and **Stream** (the lists Green, Blue and Yellow open), the channel list and Sport now, each with a line under its name saying what it does; **Left** in a list opened from it comes back to it. A short **OK** in the archive or a recording pauses and plays on, and on a recording in the **Recordings** tab it offers Play and Remove. With the pointer, a click on a channel's name in the guide opens its menu. The guide says so at its top right.
* **On the dashboard:** The **IPTV** tab lists what was made on the TV: the lists, which can be renamed or removed there, the reminders and the recordings, each with **Remove** (a recording's file goes with it), beside **PIN lock**. A locked channel has a small PIN mark by its name in the guide. The dashboard's **Undo** of a lineup edit leaves the locks as they are.
* **Search:** **Blue** in the guide opens a search of IPTV, typed on the TV's keyboard: the lineup's channels by name, and the guide's programmes by title or description, accents aside (so "malmo" finds Malmö). Programmes on now come first, then the channels, then programmes to come and those gone by that a channel's archive still has. **OK** on a channel or a programme on now plays the channel, on one from the archive plays it from its start, and on one to come sets a reminder. With [Search](home.md#search) switched on, Home's own search panel lists the same hits above LG's films and series. The search runs on the TV and nothing typed leaves it for IPTV.
* **Remote Guide button mapping:** LG remotes route the physical **Guide** button to LG's broadcast tuner guide by default. On the **IPTV** tab, the **The remote's Guide button** setting can be switched to **Glasshouse IPTV guide**, opening the Glasshouse IPTV guide from anywhere on the TV (apps, HDMI inputs, or Home). If there is no playlist, the button automatically reverts to LG's tuner guide. While Glasshouse Home is switched off (with Glasshouse Bar, Minimal, a custom launcher or LG's Home active), it launches the standalone **Glasshouse IPTV** app (`com.tvweb.iptv`) for the guide alone and closes again once you leave, so it takes no memory the rest of the time. *(Note: on webOS 11 the setting is offered only on a TV whose key handler Glasshouse knows how to change, see the [Remote tab](remote.md). It then restarts the TV's screen once, and again each time the TV starts).*

## Stream handling and reliability

* **Single-stream enforcement:** Many IPTV subscriptions permit only one or two simultaneous streams across an entire household. Glasshouse ensures the active stream is cleanly closed before opening the next. If all account streams are currently occupied by other devices, pressing **OK** retries the connection.
* **Auto-reconnection:** If a live stream drops unexpectedly, Glasshouse automatically attempts to reconnect at the live broadcast edge for up to one minute before stopping.
* **Background efficiency:** Automatic playlist and guide refreshes pause while a channel is playing.
* **Screen saver protection:** Screen savers stay suppressed while watching full screen.
* **Pause live IPTV:** With the switch of that name enabled on the **IPTV** tab (off by default) and a USB stick in the TV, **Pause** on the remote pauses a channel played full screen, and **Play** or Pause again goes on from the same picture. The stick must be formatted FAT32 or exFAT, with at least 512 MB free. Only MPEG-TS channels can pause (**Yellow** switches a provider's channel to MPEG-TS); previews on the row and HLS channels are never recorded.
    * **Recording:** While a channel plays full screen, the TV records it to the stick, up to 2 GB (about half an hour of an HD channel), and deletes the recording when the channel stops, changes or the TV goes to standby. The stick is written for as long as a channel plays, about 3 GB an hour, which wears a cheap stick sooner.
    * **Left / Right:** Go 30 seconds back or forward in what was recorded, back as far as the stick holds and forward as far as live, with a moment's reconnect at each jump. The channel list is on **OK** for such a channel, and **Right** closes it.
    * **Back:** Behind live, asks "Back to live?": **OK** goes to the live point and Back again stays. At the live point Back closes the player as ever. A remote's **Stop** asks the same, and changing channel from behind live asks "Change channel?" the same way, as the recording goes with the channel.
    * **Band:** Shows how long the pause can last and how far behind live the channel is. A pause that reaches the start of what the stick holds plays on by itself.
* **Security & privacy:** Playlist URLs and Xtream login credentials remain stored strictly on the TV (`/var/lib/tvweb`). They are never displayed on the dashboard again, never transmitted to Home Assistant, and never written to debug logs. See [Security](../SECURITY.md#iptv).

