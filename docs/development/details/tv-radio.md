---
search:
  exclude: true
---

# TV & Radio in detail

How each part of the **TV & Radio** tab, the guide and the player behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [TV & Radio](../../dashboard/iptv/index.md). For how the code is put together, read [Internals](../../IMPLEMENTATION.md).

## Overview

On a TV with only its own tuned channels and the automatic layout, the server loads the player and guide on first use. Home can still show channel logos and the Guide tile. If there are no cached channels, Glasshouse checks the tuner after 45 seconds. Saved playlists, layout edits, settings, reminders or recordings load TV & Radio at startup.

The **TV & Radio** tab brings your channels together: those tuned on the TV itself ([The TV's own channels](#the-tvs-own-channels)), those from your IPTV provider or a satellite receiver on your network, and internet radio. They are in one guide on the TV, and the ones you choose are on a row on Glasshouse Home, below Channels. IPTV channels come from a source added on the tab (`/?tab=iptv`): an **M3U playlist link**, an **Xtream Codes login** or a **satellite tuner**, or the free **Free-TV** list for someone with no provider. An M3U link can have an XMLTV guide link beside it (Xtream logins include their own guide automatically). The tab is available regardless of whether Glasshouse Home, Glasshouse Bar or LG's Home is active. A guide link that needs a login takes it the way a playlist link does, as `http://user:password@host/...`.

For Tvheadend, include the login in the M3U playlist link, for example `http://user:password@tvheadend.local:9981/playlist/channels?profile=pass`. Glasshouse automatically uses that login for Tvheadend channels with the `pass` profile on the same protocol, host and port. It skips channels with their own credentials or tickets and drops the login on redirects.

## Getting started

With no source yet, the **TV & Radio** tab says what IPTV adds to the TV and offers the two most common source types as cards, **M3U link** and **Xtream login**. Below them, **Have a tuner on your network?** offers **Satellite tuner** and **HDHomeRun**. Each opens its form, with the source types along the top: **M3U link**, **Xtream login** and **Tuner on your network**, which then asks **Which tuner?**. Once a source is added, **Add an M3U link**, **Add an Xtream login** and **Add a tuner** add more. **Name on the row** is optional: left blank, the source is named after its server. An **M3U link** to a single HLS stream, rather than a list of channels, becomes one channel with the source's name: the reader recognises the stream's own playlist by its `#EXT-X-TARGETDURATION`, `#EXT-X-MEDIA-SEQUENCE` or `#EXT-X-STREAM-INF` line before any entry.

### No IPTV provider

**Add Free-TV** adds the playlist of the [Free-TV project](https://github.com/Free-TV/IPTV), about 2,000 channels from around the world that their broadcasters show free of charge, in a group for each country. Beside it, **Add iptv-org** adds a compact per-country list from [iptv-org](https://github.com/iptv-org/iptv). The iptv-org and Internet radio country selectors default to the TV's region when it is in the list, and otherwise United Kingdom. Glasshouse does not run or check either list: they are read from GitHub like any other M3U link, refreshed every night, and removed like any other source. Some free channels play only in their own country or go offline; **Check channels** finds and hides them.

### Reading

A new source is read on the TV, which takes up to a minute for a long playlist. The tab follows it meanwhile.

### Picking channels

Once the source is read, the tab says how many channels it has and offers **Pick channels**, which opens the channel manager described under [Choosing channels](#choosing-channels). Until a channel is in the lineup, the tab shows the sources alone: the Guide button, playback and **Open guide on TV** appear once there are channels to act on.

### Background sync

The playlist is parsed locally on the TV upon entry and refreshed automatically every night. If a provider's links stop working after a few hours, **Read the playlist again** in an M3U source's form reads it every 12, 6 or 3 hours, or every hour. An M3U playlist is also read again when one of its channels will not play, at most once an hour, so choosing the channel again a minute later uses its new link. The TV guide (XMLTV) is updated every six hours. When Glasshouse starts or the TV wakes, it can rebuild expired now and next listings from the saved schedule while it waits to contact the provider. If the schedule has run out, listings have to wait for fresh data.

### Account status

Each configured playlist displays its live channel count, last sync timestamp, subscription expiry date, and maximum simultaneous streams allowed.

### Playlist actions

* **Refresh:** Re-reads the playlist and guide immediately.
* **Edit:** Updates credentials or URLs (leaving the password blank preserves the existing password).
* **Remove:** Deletes the playlist, cached guide, and associated channels from the TV.

### More guides for missing channels

In **TV & Radio → Settings → Sources**, add or edit an HDHomeRun, M3U or Xtream source. Under **Guide link (optional)**, expand **More guides for missing channels** and enter XMLTV links in priority order from **Extra guide 1** to **Extra guide 3**. Leave a saved field blank to keep it or tick **Remove** to clear it. Save to refresh. Glasshouse reads up to four feeds in total. Later guides fill missing channels and gaps in the schedule. A programme is added only if it fits without overlapping an earlier guide’s listings.

The XMLTV guide keeps the title and subtitle together for recordings and reminders. New schedules also store the title length when a subtitle follows it, so the grid can show just the title. Older schedules keep their combined titles until refreshed. The guide can also separate a short episode name followed by a colon and a synopsis within the subtitle. Colons in programme names are preserved.

### Channel matching

A matching XMLTV ID takes priority. Glasshouse then looks for a unique display name, ignoring case and spaces but keeping HD and SD distinct. UK names such as **5 HD** and **Channel 5 HD**, or **U&Dave** and **U and Dave**, can match too. A looser match is used only when unambiguous. Notes that iptv-org's lists put after a name, such as **(1080p)** or **[Geo-blocked]**, don't keep it from matching. For a channel that finds nothing, or the wrong entry, choose one with **Programme guide** in [Manage channels](#the-three-column-channel-manager). Where the playlist has no logo, Glasshouse can cache the matched XMLTV channel’s icon. TVHeadend image cache links on the same server can use the guide login with curl.

### HDHomeRun

Select **Tuner on your network**, then **HDHomeRun**, and enter the tuner's address. Glasshouse reads the channels already scanned on the tuner. Use **Pick channels** to add them to your lineup. The TV relays unprotected channels for preview and sound track selection. MPEG-2 video uses the TV’s native player. If all tuners are busy, wait for a tuner to become free and press **OK** to try again. An optional XMLTV link supplies programme listings.

### Internet radio (Radio Browser)

Select **Add internet radio** (under **Settings → Sources** or on the setup card), pick a country (or **Worldwide**), and add it alongside any IPTV sources. Glasshouse loads the 1,000 most played working stations from [Radio Browser](https://www.radio-browser.info/) with their logos, groups them by genre under **Radio** in **Manage channels**, and marks every station as radio for the dedicated **Radio** sub-tab, **Radio screen** mode, and idle screen saver hold.

That list changes every day, with about 13 of the United Kingdom's first 200 different from the day before. Each read also asks for the lineup's stations that are no longer in it: by Radio Browser id, kept in `urls.tsv` as `<key>.id`, or for up to 20 without one, by name. If the request by id fails, the last good list stays. Stations that came into the lineup with a whole genre follow the list.

A source added before the list grew from 200 to 1,000 keeps its link until its country is changed, as a genre added whole would otherwise fill the lineup: the United Kingdom's **General Radio** goes from 46 stations to 325. On an OLED65B8SLC, 1,000 stations took 1.8 seconds to read and 200 took 1.4.

**Choose your own** takes up to 200 stations picked one by one instead. The TV searches Radio Browser by name, in one country or any (`/api/iptv/radio`, `server/lib/iptv-stations.js`), and lists the 50 most played matches. The source keeps each station's Radio Browser id and name, and is read with one request for all the ids, so the nightly read follows a station whose link changes. Stations added go into the lineup when the source is saved and those removed leave it. One taken out of the lineup by hand stays out while it is still in the source.

On webOS 3, a station marked as radio plays in an `<audio>` element, because that TV's `<video>` plays sound-only streams without a sound. This covers internet radio, and stations of an M3U or Xtream source that are marked as radio. A station in your own M3U that isn't marked stays silent there, so add `radio="true"` to its `#EXTINF` line. Stations of a satellite tuner or HDHomeRun, and every station on other webOS versions, play in the `<video>` as before.

### Satellite tuner (Enigma2)

Glasshouse reads a Dreambox's DMM WebInterface when the OpenWebif service list answers HTTP 404. The Dreambox path uses curl and reads programme titles and short descriptions for the same seven-day guide window.

**Tuner on your network**, then **Satellite tuner**, takes the address of an Enigma2 receiver (for example `192.168.1.10`) and, with **The tuner requires authorization** on, only if its web interface asks for one, a user name and password. Glasshouse reads the tuner's OpenWebif: every TV and radio bouquet becomes a group, listed under TV and Radio in **Manage channels** (a radio bouquet by its provider's name alone), channels keep their bouquet order as numbers, logos are the tuner's picons, and the guide covers a week, read from the tuner every six hours. A radio station plays with the configured **Radio screen** (by default a drifting clock, station name, logo and live Now Playing track info on true black so an OLED panel does not burn in) once the band closes. It starts some 4 to 6 seconds after it is chosen, as the tuner sends a station's sound in bursts a few seconds apart. A station the tuner's bouquet still lists but the satellite no longer carries there does not play: the tuner's own channel scan puts it right. Several tuners can be added, each as its own playlist. The picture comes from the tuner's stream port, the one its own bouquets name (usually 8001), and the TV passes it on to the player, which lets Home choose among the channel's sound tracks. **Stream port** overrides it, for a tuner whose channels are to come from a different port instead. A tuner whose OpenWebif says it can transcode, found each time its channels are read, is offered **Transcoding** on **Yellow** for every channel, beside MPEG-TS and HLS: the tuner's encoder sends the picture as H.264 at the size set on the tuner (720p, for example) with one AAC sound track and no subtitles, through the TV like MPEG-TS. It comes from the tuner's port 8002; **Transcoded stream port** sets another. A tuner that asks for a login there too is asked again with the saved one when it refuses a channel, and from then on at once; without a saved login, Home says the tuner wants one. Turning **The tuner requires authorization** off removes the saved login. A tuner that also serves HLS (openATV's HLS in Transcoding Settings) is found to do so each time its channels are read, from its OpenWebif: **Yellow** then switches a channel between MPEG-TS and HLS, which plays straight from the tuner, transcoded to H.264 with one AAC sound track. Every channel starts as MPEG-TS until switched. The tuner transcodes one channel at a time, so two TVs playing different channels as HLS take it from each other, and its HLS starts with a few seconds of a placeholder picture. HLS with a login of its own is not used, as the TV's player cannot send one. With the **Switch a tuner to the requested channel** switch on (off by default), a channel that finds every tuner busy moves the tuner showing live TV to it. A free tuner is used as it is, and a tuner recording or streaming for someone else is never touched. The tuner is asked one request at a time, and the guide is only read for bouquets that have a channel in the lineup.

### Channel logos

Displays the playlist's logo on each IPTV tile. Switched off, channels show their names instead. The switch is under **Settings → Channels** on the **TV & Radio** tab.

### Logos in their own colours

Off by default, so each logo is drawn in one warm white and they match. A logo that fills its box, or has both light and dark parts (such as a white word in a coloured box), keeps its colours either way. So does coloured lettering on a black backing cut to its shape, which would be one white blob. Switched on, every logo keeps its own colours, except a dark one (black, grey or deep-coloured lettering made for a white page), which stays light as it wouldn't show on black. Under **Channel logos**, while they are on.

### Open guide on TV

Once the lineup has channels, opens Glasshouse's IPTV guide directly on the TV from the **TV & Radio** tab, inside Glasshouse Home when it is active, or in the standalone **Glasshouse IPTV** app (`com.tvweb.iptv`) when Glasshouse Bar, Glasshouse Minimal, a custom launcher or LG's Home is active.

On webOS 9.2.2 with LG’s three-minute screen saver timer, opening the guide from another device resets that timer once. The guide can still go idle.

### Watch and Radio from the browser

Once channels are in the lineup, the **TV & Radio** tab shows **Watch** (when the lineup has TV channels), **Radio** (when the lineup has radio stations), and **Settings**. **Watch** lists playable TV channels with their number, logo, current programme and progress bar, and what is on next; **Radio** lists playable radio stations with their logo and genre. Where the lineup has the TV's own channels and others, the TV's own are marked **Satellite**, **Aerial**, **Cable** or **Live TV** beside their names. A channel with no guide shows its group under its name, or only its name when a group is chosen, so the cards stay short. Long lineups show 120 channels at a time, with **Show more** below. Filter by **Starred**, custom lists or lineup sections, search by channel or programme name, and click any channel or station to start playing it on the TV immediately (switching smoothly in place if IPTV is already open). Switch to **Settings** to manage sources, opening options, playback settings, recordings and **Channel health** (**Check channels** probes the HTTP(S) channels in your lineup for dead hosts, 401/403 blocks, 404/5xx errors, webpage links, HLS DRM and DASH DRM this TV cannot play, hiding unavailable ones from Watch, Radio and the TV guide while flagging their reason in **Manage channels**; transient failures clear automatically after 24 hours or when the playlist refreshes, and the check aborts without hiding anything if the TV's network is offline).

### Glasshouse IPTV app

Installs a standalone **Glasshouse IPTV** app (`com.tvweb.iptv`) on the TV so IPTV appears as a regular app tile in LG's Home, Glasshouse Bar, Quick Access and Remote button remapping, and works with the remote's **Guide** button across all supported webOS versions even with Glasshouse Home switched off. It is not preloaded and closes itself when you exit the guide or switch apps, using no memory while closed.

### Start on Glasshouse IPTV (experimental)

Off by default. The TV then starts on Glasshouse IPTV rather than on the last input it was on, and with **Open on the last channel** on, on the channel last watched in it. It opens once each time the TV is switched on: leaving it goes where leaving any other app does. If Glasshouse is not ready within a minute, or is no longer on the TV, the last input opens instead, or Live TV where none is known. After a power cut the TV starts on its last input, over which Glasshouse Home opens where it is on with **Open Home at power-on**. A device on an HDMI input is no longer switched on with the TV over HDMI-CEC. LG's own input list shows **Glasshouse IPTV** as an input. The switch is under **Opening the guide** on webOS 4 to 11 once the app is on the TV. It works with Glasshouse Home on or off, and turns off [Start on Glasshouse Home](../../dashboard/home/startup.md#when-the-tv-is-switched-on), as turning that on turns this off. With Glasshouse Home on, LG's Home auto launch is held off, so that the TV opens its last input rather than Home, and Glasshouse Home is not opened over the input at a wake.

### Open on the last channel

Off by default. The Glasshouse IPTV app then starts the channel last watched in it when it is opened from its tile or a remote button, instead of the guide. **Back** shows the guide, and so does the remote's **Guide** button where it is mapped to Glasshouse. The guide opens as usual where no channel has been watched yet or the last one is no longer in the lineup, and a locked channel still asks for its PIN. The switch is under **Opening the guide** on the **TV & Radio** tab once the app is on the TV.

### Back goes to the previous channel

Off by default, and for the Glasshouse IPTV app only. **Back** then switches between the last two channels, and goes from the guide to the channel last watched. A list, a number being entered or the banner still closes first, and with no other channel watched yet **Back** does what it did before. **Home** leaves the app. The guide is on the remote's **Guide** button where it is mapped to Glasshouse, and in the menu **OK** held opens. The switch is beside **Open on the last channel**.

### Failure handling

If a playlist is temporarily unreachable, the previous channel list is retained. If login authentication is refused, automatic retries pause until edited or refreshed manually, preventing account lockouts from repeated failed attempts.

## The TV's own channels

The satellite, aerial or cable channels tuned on the TV are in the same guide as your playlists, with what is on and, where the TV has them, their logos. No playlist is needed. **OK** on one opens it in LG's Live TV, or in Glasshouse if you choose that. When the guide follows the playing channel, it opens on the channel you are watching in LG's Live TV too.

### Turning it off

**This TV's own channels**, the first of the **Sources** in the **TV & Radio** tab's **Settings**, is on wherever the TV has channels tuned. Off takes them out of the guide and leaves your playlists as they are. Their favourites and lists come back when it is turned on again.

### Open TV channels in

Under that switch. **LG's Live TV** is the default. **Glasshouse** plays them in the same player as your other channels, so channel up and down and the channel list go through both, and the guide has a preview of them. Changing channel takes as long as in LG's Live TV. **Blue** lists a channel's subtitles, which the TV draws itself, in its own style. Until you choose there, the TV's own subtitle settings decide, as in LG's Live TV. The language, or Off, is then kept for every channel, with whether it was the one for the hard of hearing (CC). They are off while the guide is open over the channel, and can show in front of the band. The TV puts them in a window layer that the Glasshouse IPTV app and Glasshouse Home declare in `appinfo.json` (`windowGroup`), in front of the page. From webOS 5 the server first asks the TV to keep the remote with the player, and leaves them off if it does not. Without the layer, webOS 9 and later open them as an app of their own, which closes the player ([#3145](https://github.com/rorygallagher2024/glasshouse/issues/3145)). Glasshouse Home in LG's place gets the layer once the TV restarts after the update, or Home is switched off and on. What LG's Live TV has that Glasshouse does not is a choice of sound track, the red button and your picture settings for TV channels: the TV uses the ones for apps instead. Hold **OK** and choose **Open in LG's Live TV** to go there with the channel you are on. The **TV** tile on Glasshouse Home then names, previews and plays the TV channel last watched, in Glasshouse or in LG's Live TV, or opens the guide where there is none yet, and a channel in its **Channels** row plays in Glasshouse. The one in Glasshouse Bar and the input bar opens Glasshouse too where the Glasshouse IPTV app is on the TV, on the same channel.

### Find missing logos

Off by default. The TV has logos for some channels, and on some sources, such as Finnish cable, for none. Switched on, Glasshouse looks up the others by name in [tv-logos](https://github.com/tv-logo/tv-logos), a public collection on GitHub: in the folder for the TV's country, then those of neighbours whose channels it shares, then the international one. Only a name that matches whole counts, apart from `HD` and the like, so some channels keep their name alone. Radio stations are left out.

They show in the guide, on the dashboard and in Glasshouse Home's **Channels** row, beside the number, while **Channel logos** is on. With the switch off, Home loads nothing for the row's logos: it shows the TV's own there only where it has loaded IPTV anyway. They follow **Logos in their own colours**. With it off, lettering in a box is cut out of it, so it can still be read, and the few that would be left as a plain box keep their colours. On a white tile or row in focus, white lettering is drawn dark. Glasshouse comes with none of them: the TV fetches only those of its own channels, up to 1,000, and keeps them in `/var/lib/tvweb/iptv/tv-logos`. A channel not found is looked for again after 30 days, and after a failure it tries again in an hour. The logos are trademarks of their broadcasters, used only to identify the channels.

### Channels only LG's Live TV can show

One that comes over the internet, one locked in the TV's own settings, and one with no picture after 20 seconds open in LG's Live TV whichever you chose. The wait is that long for a CI+ module and card, which can need well over 6 seconds after standby. A channel that has come to need the TV's PIN since the list was read is handed over after 6. A cable radio service that reports no `Radio` flag but whose channel state is `AUDIO_ONLY` is the exception: after 6 seconds, or as soon as the TV reports that state within the 20, it enters Glasshouse's radio mode, with its sound and the chosen **Radio screen**, instead of handing off. Other channels with no picture hand off when that wait is up. The choice is not offered on a TV where that is all of them.

### Numbers and tabs

They keep the numbers the TV gave them and have a tab for each way they come in, **Satellite**, **Aerial** or **Cable**, or **Live TV** where the TV has none of those. A TV with both an aerial and a dish has two tabs, and **Manage channels** two sections to move, rename or take out. One you had already renamed stays whole. In a list with channels from a playlist too, each says where it comes from, in the guide and on the dashboard. **Manage channels** can move, rename and take them out like any others, and lists, Home's row and the PIN lock work with them.

### Listings

They come from the broadcast, and are on the dashboard's **Watch** and **Radio** cards too, which fill in a moment after the page opens. A TV that has just started has none until it has been on a TV channel for about a minute, and the guide says so.

### After a retune

The new channels appear within an hour of opening the guide, or at once when the switch is turned off and on. A channel that moved keeps its place in your lists and on Home's row, with the name and PIN lock you gave it, and one you took out stays out. It is found again by its name, so one that was renamed, or that shares its name with another new one, may have to be added again.

### Glasshouse Home

Without a playlist, a **TV Guide** tile in the **Inputs** row opens the guide. Put a channel **On Home** and Home gets an IPTV row, with the guide's tile at its end.

### What they cannot do

They have no preview while they open in LG's Live TV, and Glasshouse cannot record or pause them. The guide's search finds them by channel name, not by programme.

### Which TVs

WebOS 3 to 10. It was tested on an OLED65B8SLC (webOS 4.4.3) with satellite and an OLED42C24LA (webOS 9.2.2) with no aerial, whose own channels come over the internet. Owners of an OLED55B7V-Z (webOS 3.9.3) with an aerial, a 55NANO763QA (webOS 7.6.0) with an aerial, and an OLED55A26LA (webOS 7.3.0) with an aerial and a dish, have confirmed it there. Cable channels are confirmed on a 2018 OLED (webOS 4.4.3). LG Channels are left out.

[Performance](../../performance.md#tv-guide) compares this guide with LG's.

## A channel on more than one source

A channel you have by satellite, aerial or cable and in a playlist too, or in two playlists, can be shown once in the guide, with one number, and you choose which source plays it.

### All at once

When channels of the same name are on two sources, **Manage channels** says how many above the lineup. **Show each once…** lists them with a tick beside each: untick any that are not the same channel, then press **Combine**. Nothing is combined until you do. Only names that match exactly apart from `HD` and the like are offered, so a regional version or a **+1** channel never is.

### By hand

For names that differ, such as a shortened one, hold **OK** on the channel in the guide and choose **Same channel as…**, which lists the most similar names first. On the dashboard, select the channels in the lineup and press **Combine into one**.

### Choosing the source

The TV's own channel plays unless you choose otherwise. Hold **OK** on the channel, in the guide or while watching it, and choose **Source**. A channel that is playing changes over at once. In **Manage channels** the choice is under the channel's name.

### When a source fails

If the source you chose does not play or stops, another one takes over after a few seconds, and the TV says which. Your choice stays as it is: it is tried again the next time you go to the channel, once ten minutes have passed. To try it sooner, choose it under **Source**. This happens in Glasshouse's player, so one of the TV's own channels takes over only where **Open TV channels in** is set to **Glasshouse**.

### Number and place

The channel takes the TV's own number and place, or the place you gave it if you had added one of them by hand. No other channel's number changes.

### Listings

If the source you choose has no programme listings, another source's are shown.

### Recording

The TV's own channels cannot be recorded, so a combined channel is recorded from its playlist.

* **Favourites, lists and the PIN lock** count for the channel whichever source plays it.

### Separating them again

Hold **OK** on the channel and choose **Separate these channels**, or select it in **Manage channels** and press **Separate**. **Undo** works too.

## Choosing channels

IPTV subscriptions often contain tens of thousands of streams. Glasshouse organizes them into two tiers:

### The Lineup (up to 6,000 channels, 2,000 per group)

The active channel collection stored on the TV, numbered like a traditional broadcaster guide. Past 3,000 channels the guide takes noticeably longer to update, and **Manage channels** says so.

### Home's row (up to 60 channels)

The channels put **On Home**, which appear directly on the Glasshouse Home screen. On the web dashboard the star beside a channel does it. Radio stations are on a **Radio** row of their own, below the IPTV row, and each row is moved, hidden and ordered by itself. Where Home shows stations alone, the guide's tile is at the end of the Radio row.

Clicking **Manage channels** on the **TV & Radio** tab (**Pick channels** while the lineup is empty) opens a dedicated three-column channel manager:

### Channel name cleanup

Names from providers are automatically normalized for readability on the TV:

* Country and tier prefixes (such as `"VIP: "` or `"UK| "`) are displayed as small prefix labels.
* Resolution and codec tags (such as `ᴴᴰ`, `ᴿᴬᵂ`, or `HEVC`) appear as small quality badges.
* Letters in circles that some playlists put in a name, such as `Ⓖ` and `Ⓢ`, are left out.
* ALL-CAPS names are converted to Title Case.
* Original provider names remain intact when hovering over a channel.

### The three-column channel manager

#### On the left (Groups)

* Lists the provider's channel categories grouped by country or tier, showing total channel count and how many are currently in your lineup.
* **Filter groups:** Quickly filters the list by category name. Choosing another provider clears the filter.
* A green tick marks a group added whole, as a section that follows the provider.
* **Radio:** Radio stations are recognised where the source marks them (a satellite tuner's radio bouquets and services, an Xtream account's radio streams, and M3U entries with `radio="true"` or `tvg-type="radio"`), as well as M3U entries with a **Radio** group, a radio name or `tvg-id` (excluding TV channels such as *Radio Italia TV*), or an audio-only stream URL (`.mp3`, `.aac`, `.ogg`, etc.). A group of radio stations only is listed after the TV groups, under **Radio**. On the TV, any stream that plays with audio and no video automatically enters radio mode, shows the stream's bitrate in the banner when known, and holds off LG's idle screen saver while playing full screen; **Radio screen** under **Settings → Radio** is chosen from small drawings of each. It defaults to **Now playing** (drifting clock, date, station logo and name, live ICY track and artist info where the station sends it, and bitrate on true black), and also offers **Wireframe glasshouse** (the same details along the bottom, under a glasshouse drawn in lines that lights up with the music where the TV lets its sound be read, and moves slowly by itself elsewhere; it stays up while you change station, and fades out and pauses behind the guide, the channel list and the menus so they scroll smoothly at full resolution), **Scrolling waveform** (the last ten seconds of the music going from right to left, as one thin line and its mirror image, brightest where it is newest; a slow swell where the TV's sound can't be read, and fades out behind menus the same way), **Logo only** (roaming logo and track line on black, even when **Channel logos** is off), **Station name** (roaming station name and track line on black), or **Black screen**. **Right** on the remote goes to the next of these while a station plays full screen, names it for a few seconds and saves it as the setting; **Logo only** is passed over for a station with no logo, and in a station that can be paused **Right** still moves through it. With **Screen saver during radio** on (off by default), your screen saver starts over a station after the TV's usual wait instead, and the station keeps playing.

* **Hidden groups:** Unwanted categories (foreign languages, movies, adult) can be moved to the end and excluded from searches.

#### In the middle (Group channels & search)

* Displays channels for the currently selected group, or search results from **Find a channel by name** across the whole playlist (**Only in** restricts search to the active group).
* **Picture quality:** Chips above the channels (**4K**, **Full HD**, **HD**, **SD**, **RAW**, **HEVC**, **HDR**) show only those whose name has that mark, each with its count; only the marks found are offered, and **Any quality** shows every channel again. The quality is read from the provider's name (`FHD`, `1080p`, `ᵁᴴᴰ`), not from the stream. A channel with two marks, such as `FHD RAW`, is under both, and one with none is listed only under **Any quality**. In a group of radio stations only, the picture marks are not offered, as an `HD` in a station's name says nothing about a picture. The choice stays while you open other groups or search, and **Select all** then selects only the matching channels. **Add the whole group** is not offered while a quality is chosen, as it adds every channel of the group.
* **Radio sound quality:** Stations from Radio Browser show their format and bitrate beside the name (`MP3`, `128 kbps`), so versions of one station can be told apart before adding one. The chips then also offer the formats found (**MP3**, **AAC**, **OGG**, **FLAC**) and **192+ kbps**. Both are as listed on Radio Browser, not measured, and a station listed without them shows none. The same format and bitrate show on the station's card under **Watch**, and on the TV's banner while it plays (`AAC · 128 kbps`), in place of how the stream is carried (HLS or MPEG-TS), which says nothing about the sound. The formats of a source added before this version appear once it is next refreshed.
* Channels already in your lineup display their assigned channel number.
* **Add** / **Take out:** Instantly adds or removes individual channels.
* **Add the whole group:** Creates a dynamic lineup section that follows the provider: newly added provider channels join automatically, and dropped channels are removed. Drag channels to reorder them (new channels append to the end).
* **Show in the lineup:** For a group added whole, scrolls the lineup to its section.
* **Take N out of the lineup:** Removes the group's channels that are in the lineup at once.

#### On the right (Lineup & Home row)

* **Home's row:** The channels on it, at the top in row order. While it is empty, one line says that a channel's star puts it there. Click a channel to locate it in the lineup, use **Arrange the order** to reorder via drag-and-drop or arrow buttons, or click **Take all off** to clear the row.
* **Lineup sections:** Numbered channel blocks. The large number beside a section is its first; under the section's name, its numbers run first to last (`101–140`). A section starts immediately after the preceding section or at a custom number (e.g. `101`, `401`, like satellite/cable guides): click its first number to change it.
* **Customization:** Click a section name to rename it, use arrow buttons to move sections up or down, or click the cross icon to remove a section.
* **On Home & renaming:** Click a channel's star to put it on Home's row or take it off; click the pencil icon (or double-click the name) to rename a channel (clearing the name restores the provider's title). With a mouse, a channel's pencil, guide, move and remove buttons appear over the end of its row while the pointer is on it, so names have the row's full width otherwise.
* **Programme guide:** A line at the top says how many channels have no programmes, and **Show…** lists them. There, or with **Programme guide…** on a channel's row or in the bar once it is selected, choose which entry of its source's guides its programmes come from, the closest names first; **Automatic** goes back to the match by ID and name. **Hide programme info** is for a channel whose programmes stay wrong, and **Add a guide to…** for one that none of the guides lists.
* **Empty the lineup:** Clears all channels and sections from the TV.

### Batch editing and keyboard shortcuts

Multiple channels and groups can be selected across searches and filters:

#### Selecting items

Click a channel or group checkbox, Shift-click to select a range, or click the master checkbox at the top of a column to select all items.

#### Bottom action bar

On a wide screen it sits under the two columns the selection was made in: under the groups and channels for those, and under the lineup for its own channels.

* **Groups:** Add selected groups, remove all their channels from the lineup, or hide/show them. Where only one of the selected groups is not yet in the lineup whole, the button names it (**Add UK Sports as a whole group**).
* **Channels:** Add selected channels to the lineup, add them and put them on Home, or choose **Add to…** to create a new section or assign them to an existing section.
* **Lineup:** Put selected channels on Home or take them off, **Move to…** another section, or remove them (pressing Delete also removes selected channels). With two or more selected, **Rename…** changes their names together: find text and replace it, or remove it by leaving the replacement empty (letter case is ignored), and add text at the start or the end. Every name is shown as it is and as it will be before anything is saved. It works from the names as the page shows them, without the provider's prefix and quality tags; **Keep the quality** puts the tags back as text. **Provider's names back** undoes renames of the selected channels, and one **Undo** takes back the whole change.

#### Undo

The **Undo** button at the top reverts up to 20 recent changes (history resets when the TV restarts).

#### Keyboard navigation

Press Escape to clear the current selection, or press it again to exit the channel manager.

### Mobile, TV app, and TV screen management

#### On mobile phones

The three columns are presented as swipeable tabs: **Groups**, **Channels**, and **Lineup**.

#### In the TV app

The **TV & Radio** tab, beside **Home**, does all of it with the arrows and **OK**:

* **Find channels** searches everything the provider has. A provider's headings in its list (`### UK General ###`) are left out, but not a channel written the same way that names a guide or programme (`*** DYN Programm Guide ***`). Type a name, and a country or a quality with it if you like: `news 4k` or `uk sport hevc`. Results show as you type, with every copy of a channel together, the best picture first, and channels from the countries you already have channels from ahead of the rest. The filters above the list narrow it to a country, one of its groups, or a quality. With nothing typed, the list is the provider's countries, then a country's groups; groups that name no country come after the countries.
* Each result ends in **Add** and **Put on Home**: **Left** and **Right** choose between them and **OK** does it, so a run of channels is added with OK and Down. **Put on Home** adds the channel too, if it was not already. On a group, **Right** reaches **Add all**, which adds the whole group and follows the provider, and **Hide**.
* **My channels** lists the lineup, and **On Home** the channels on Home's row, each with **On Home**, **Move** and **Remove**. OK on **Move** picks the channel up, Up and Down move it within its group, and OK leaves it there. A removed channel stays in the list with **Put back** until you leave. This restores its place if the removal was the last edit. Otherwise it adds the channel again.
* **Groups and numbering** has the groups added whole, their order and the number each starts at.
* **Provider** shows when the channels and the programme listings were last read. **OK** on either reads it again. (Renaming channels is on the web dashboard.)

#### On Glasshouse Home

* **Find channels** in the guide's menu (**Yellow**, or **OK** held) opens the same search as the TV app's, and **Back** returns to the guide.
* While arranging rows (hold **OK**), or when the row is empty, an **Add channels** tile on the row opens it too.
* Here **Put on Home** comes first on each result, and **Add** puts the channel in the guide alone.
* **DRM and unsupported streams:** Channels requiring custom player headers are marked and cannot be added. MPEG-DASH channels protected with PlayReady, Widevine or ClearKey play, with the licence server, keys and licence headers set in the playlist's Kodi properties (`#KODIPROP:inputstream.adaptive.license_type` and `license_key`, `drm_legacy` or `drm`), or with the DRM the stream itself names. Glasshouse Home plays Widevine and ClearKey in its page, so their stream and licence server must allow it with CORS headers (`Access-Control-Allow-Origin`), on any redirect too. A licence server on the TV itself is not used: Widevine and ClearKey channels with one are marked, and PlayReady ones use the stream's own. Licence headers go only to the licence server they were set for. Other DRM, and DRM on HLS, is marked and cannot be added. If an unflagged DRM stream fails to play (such as RTÉ streams in public playlists), Glasshouse identifies the restriction, displays an explanatory notice, and marks the channel as protected from then on.

## Full-screen player and controls

Opening a channel from the IPTV row or a live preview fills the screen in every clock position, including the centred clock in the **Bottom Dock** layout.

The playback banner shows the current programme, its progress and what’s next. Without listings, the channel or station name takes the lead. The bottom line shows the channel’s position in its group, the stream format and available remote shortcuts. The guide, the banner, the channel list and the menus take their colour from the [Appearance](../../dashboard/appearance.md) tab. The banner, the channel list and the menus let the picture show through while **Transparency** is on there. To choose for them alone, set **See the channel through the banner and menus** to **On** or **Off** under **TV & Radio → Settings → Guide and playback**. In Black they are always solid.

The banner disappears after five seconds during playback or 30 seconds when paused or after a stream fails. Press **Info** to bring it back. Hiding the banner leaves playback paused or the retry message on screen.

Click the live banner to show or collapse the current programme’s description. **Yellow** does the same while the banner is visible and the stream has no format choices. The expanded banner stays for up to 45 seconds or until the programme ends. A button assigned to [Programme info](remote.md#remote-keys) opens the banner with the description and hides it on the next press.

### Remote navigation

[Timeshift](#timeshift) changes the live playback controls while a recording is active.

* **OK:** Shows or hides the playback banner.
* **Left:** Opens the channel list, a panel on the left of the screen with nine channels of one section, what is on each and how far on it is. The programme band is hidden while the list is open. **Up** / **Down** scroll the list under the focus, which moves only when the list reaches the first or last channel. **Left** and **Right** go through your groups in order, round from the last to the first. **OK** tunes the focused channel and **Back** closes the list, which also closes by itself after 30 seconds without a press.
* **Up / Down / CH+ / CH−:** Tap to change channel. Hold to skip through channels without starting each stream. The Magic Remote's wheel changes channel too, and starts only the one it stops on. The keys stay within the group the channel was picked from, the section or list chosen in the channel list or the guide, or that row's channels when it was opened from Home. The band's "3 of 12" counts within that group. A channel reached by its number, the search or Sport now is outside it, and the keys then step through the entire lineup. With the channel list open, they go through your groups, as Left and Right do.
* **Number keys:** Tap the digits of a channel's lineup number to tune it. If a Quick Access shortcut takes focus from the player, the player discards the number in progress.
* **Info:** Displays the programme banner showing what is on now and next (also appears automatically for 5 seconds on each channel change). "Connecting to" and the channel's name show in the middle of the screen only when an internet channel takes more than three seconds to start, never for satellite, aerial or cable channels.
* **Yellow button:** Lists the stream formats, **MPEG-TS** and **HLS**, for a provider account's channel or a satellite tuner's that serves HLS, and **Transcoding** for a satellite tuner's that can transcode, the one playing marked: **OK** on another switches to it. The TV remembers the selected stream format for each channel. A channel switched to **Transcoding** stays transcoded, where the others may switch between MPEG-TS and HLS on their own.
* **Red:** Back to the channel watched before, and again to return. The previous-channel button of a universal remote does the same, from the lists and the guide as well; in the guide with no channel playing it opens the channel last watched. It remembers the last channel played full screen after the player is closed.
* **OK held:** The player's menu, a panel on the left that looks like Glasshouse Settings, in the channel list's place. It lists only what the channel has, with what each is set to: **Previous channel**, **Recent channels** (the last channels played full screen, the latest first, kept over a restart), **Channel list**, **Groups** and **Sport now**, then **Sound**, **Subtitles**, **Source** and **Stream**. A radio station has no subtitles or Sport now. **Start over**, on a channel with an archive, plays the programme on now from its beginning (the provider serves what it has of one still on; where that ends, on **Right** past the present, and on **Back** or the menu's **Back to live**, the channel is live again). **OK** or **Right** opens a row ending in an arrow, **Left** or **Back** goes back, and closes the panel from its first list.

* **Green / Blue:** **Green** lists the stream's sound tracks and **Blue** its subtitles, with Off first and a tick on the one playing: **Up** and **Down** move to another and **OK** takes it, **Left** or **Back** closes it as it is. The lists of Green, Blue and Yellow open in the menu's place on the left; opened over the channel list, **Left** goes back to the channels. They are there where the stream has them: HLS channels, whose alternative sound and WebVTT subtitles the TV's own player lists, and MPEG-TS channels, from a playlist, an Xtream login, an HDHomeRun or a satellite tuner, whose tracks the TV reads from the stream: with another sound track, the channel opens again in a second or two. A live HLS channel also opens again in the track chosen, at the live point, where its playlist lists its tracks; where it does not, and in catch-up or while paused, the track changes as it plays. Once a channel has opened again this way, choosing another track while paused keeps the pause where **Play** goes on from the archive, which then plays in that track; on a channel paused in its stream's own window, it goes back to live. Its tracks are listed by language, with the playlist's name for them too where two share a language. The first start of each channel after a language is chosen can take a second or more longer, while its playlist is read; one with a single sound track is remembered and starts at once from then on. An MPEG-TS channel's subtitles are teletext (page 777 on Polish channels), marked TXT, or pictures (DVB subtitles, as on UK Freeview through an HDHomeRun), marked DVB, and show in the full-screen player, in step with the picture. The sound chosen on a channel is kept for that channel, and its language is taken again on the next channel that has it. Subtitles stay on, in the language chosen, on every channel that has them, until they are switched off. The band says when a channel has more than its own sound. **Green** also lists the recorded sound tracks while paused, rewound or at live in the recording. In **On demand** and **Always**, **Blue** lists teletext and DVB subtitles from the recording for every supported pause source. A pause keeps the caption with the still picture, and seeking picks up captions from the new place. When subtitles are switched on during playback, captions start after the data the player has already buffered. A SAT>IP link must request the subtitle PIDs. A source that restarts its timestamps mid-recording can put captions out of step.
* **Back or Home:** With the band or the channel list open, **Back** closes it first. With the Magic Remote pointer on, so does a click outside the list; just after the wheel, a click is **OK** on the highlighted channel instead. With neither open, **Home** returns to Glasshouse Home, and so does **Back**, except on a channel chosen from the guide, where it shows the guide. If [Live preview](../../dashboard/home/rows.md#live-preview) is enabled, the channel continues playing in the preview, silently unless **Preview sound** is on.

### A lineup changed while watching

Channels added, removed or reordered from the dashboard reach the open player when the next channel is played, or within a minute. The channel on screen plays on; one removed from the lineup is left out once another channel is chosen.

### Playback

An MPEG-TS channel plays in Glasshouse Home's own player, which reads the stream through the Glasshouse server on the TV. When the provider closes the stream or sends nothing for 15 seconds, the server asks for it again and joins it up, so the picture plays on from what is buffered. A picture that freezes with video still buffered is stepped on after a second and a half and reopened after four seconds, and when the stream itself falls behind, the picture pauses before the buffer runs out and waits until a few seconds are buffered, rather than stuttering. A channel starts once a couple of seconds are buffered, and one that keeps running dry waits for more each time; Home remembers that for the channel, and how often the provider's channels run dry, so the next time it starts with what it needed. A stream that stops arriving, or arrives slower than it plays, is opened again, with the last picture held on screen meanwhile. Where the provider offers a channel as both HLS and MPEG-TS, one that keeps dropping or freezing switches to the other and starts that way next time. With **Start Xtream channels as MPEG-TS** on, an MPEG-TS channel is only reconnected. A channel that has played keeps being retried for 20 minutes, and a network outage is waited out. A stretch missing from the stream is jumped over as soon as the picture reaches it. When a channel has both AAC and Dolby (AC-3 or E-AC-3) sound, Home's player plays the AAC track. A channel the provider refuses on opening is tried again before Home gives up on it. HLS channels, paused live TV, satellite tuner channels, a channel whose video is neither H.264 nor HEVC, and one Home's player fails to decode twice in a row play in the TV's own player.

### Preview in the tile

With **Preview in the tile** enabled under Live preview settings, channels play directly inside their Home tile. Pressing **OK** smoothly expands the video to full screen, and pressing **Back** returns it to the tile without opening a new stream.

## Sport now

Many providers of sport give each event a channel of its own and name the channel after it, with its start: "18:00 Nashville - Ottawa | NHL 11/30", "Mosconi Cup @ Nov 30 7:00 PM", "LIVE | CAGLIARI - MILAN | Mon 30 Nov 20:35 CET". Glasshouse Home reads those names from the channels of your lineup, so add the provider's event groups to it under [Choosing channels](#choosing-channels), and lists the day's events in a **Sport now** row above IPTV's: those on now first, then those starting before 06:00 the next morning. Nothing is fetched for it, and the row is there only while there are events.

* **OK** on an event that is on opens its channel. On one still to come it sets a [reminder](#electronic-programme-guide-epg), marked with a dot, and takes it off again; from ten minutes before the start it opens the channel.
* While a channel plays, or in the guide, **OK held** has **Sport now** in its menu: the same list, to go to another event without leaving the player.
* An event ends with the guide's programme on its channel, where the guide has one that is on at the event's start. A name tells no end, so otherwise it counts as on for three hours.
* A time is read in the zone its name gives (UTC, GMT, CET, EET and their summer names, the North American ET, CT, MT and PT, and a few more). Most names give none: those are read in the zone set under **Time zone for sport start times** on the **TV & Radio** tab, which is the TV's own time until another is picked. Pick the provider's zone where its list is written for another country than the TV's.
* The same event on several channels is listed once, on the first of them in the lineup.
* The names are as fresh as the playlist, which is read once a night: an event the provider adds during the day shows after **Update** on the dashboard.

The row can be moved above or below IPTV's, or hidden, with the others under [Rows & tiles](../../dashboard/home/rows.md). In the Alternative View, which shows no row headings, this row keeps its own, as its tiles carry no channel's name.

## Electronic Programme Guide (EPG)

Under **TV & Radio → Settings → Guide and playback**, choose **Guide layout**. At the default text size, **Compact** shows nine channels with the description beside the programme title. **Detailed** shows eight channels with more room for the title, description and live preview. Both show the current time and date beside the timeline, whichever launcher is active.

The elapsed part of each live programme is shaded up to the current time, even if the start is off screen. A dot over the hours marks the same time.

**Guide live preview** can preview the highlighted channel silently (**On**) or wait until you select it (**Off**). **Follow Glasshouse Home** is available when Glasshouse Home is the active launcher. If you switch launchers, linked previews stay off until you switch back.

To keep watching while browsing, set **TV & Radio → Settings → Guide and playback → Keep the channel playing behind the guide** to **On**, or to **Follow Appearance** to have it on while **Transparency** is on in the [Appearance](../../dashboard/appearance.md) tab. New installs follow Appearance, where Transparency starts off. The guide’s live preview of each highlighted channel is not shown over a playing channel. A radio station has no picture, so the guide previews it only as sound, with **Preview sound** on. Radio stations always keep playing while the guide is open, even with it off. With the remote's **Guide** button mapped to Glasshouse, press it during playback to browse over the full-screen picture. Moving the highlight leaves the current channel and sound alone. **Back**, **Guide** or **OK** on the current live channel returns to the picture. **OK** on another live channel tunes to it. After choosing a channel from the guide, **Back** with the playback controls closed brings the guide back over the channel. **Back** again, with nothing pressed in between, closes both; once another button has been used in the guide, it returns to the picture. In the Glasshouse IPTV app with [**Back goes to the previous channel**](#back-goes-to-the-previous-channel) on, **Back** in the guide always returns to the channel, and **Home** leaves the app.

Press the assigned guide button again to close the guide even when no IPTV channel is playing. If opening it is assigned to a hold, hold the button again. When Glasshouse identifies HDMI 1–4, LG Live TV, Netflix, YouTube, Prime Video or Disney+ as the source the guide opened over, the same button and **Back** return to that source. Opened over Glasshouse Home, the guide leaves the tile chosen there as it was. In the Glasshouse IPTV app with **Back** set to return to the previous channel, **Back** plays the channel last watched instead, and so does a press of the button that has no source to return to.

The filter tabs at the top of the guide (**All**, **On Home**, **Radio**, custom lists, sections, and **Recordings**) can be reordered, by dragging their grips or with the arrow buttons, or hidden under **TV & Radio → Settings → Guide and playback → Guide filters**.

**Guide opens on** sets the starting tab when the guide opens from the player or without a specific channel tile. **The playing channel’s list** selects the playing or last watched IPTV channel in its section tab if there is more than one source (playlists and the TV’s own tuner) and the tab is visible. **Always** opens the selected tab and focuses the playing or last watched channel if it is in that tab.

Without a saved choice, or if the chosen tab is hidden or gone, the guide starts on the first visible tab when the saved order changes the order of available tabs. The comparison includes hidden tabs. With the default order or tabs only hidden, it follows **The playing channel’s list**. The selector shows the effective value. **Reset to default** clears the opening choice, tab order and visibility settings. The choice is stored and backed up with the Home layout.

A return from playback to an existing guide position restores that position. If the guide opens before the lineup or the chosen Recordings tab is available, it applies the opening selection when the data arrives, provided the focus is still where it started.

Moving the highlight within the visible rows updates the programme and preview in place. Scrolling one channel at a time keeps the other rows and their logos in place while new listings load.

Whenever the lineup contains channels, an **IPTV Guide** tile remains accessible on the IPTV row (even if none are on it):

### EPG grid view

**Guide text size** changes the channel names, programmes and times independently of the layout and live preview. Standard shows 2½ hours, Large shows 2 hours and Extra large shows 90 minutes. Channel up and down move by the number of visible rows.

Select **IPTV Guide** or press **Info** on the IPTV row to see the listings. The preview fits above the timeline while the guide is open. Closing the guide restores the preview size chosen for Home. Programmes on now have a brighter background, shaded as far as they have played, and a dot in the chosen accent colour marks the current time over the hours. A light selection highlights the programme in focus, with a matching mark beside its channel. Where a channel has no listings for a quarter of an hour or more, a **No listings** cell takes their place, and **OK** on it plays the channel. A tab where no channel has listings, such as radio stations without a guide, is a plain list of its channels. The guide follows **Home tiles and bars** and any custom **Tile highlight** set on the Home tab.

### Navigation

* **Up / Down:** Moves through channels at the current time slot. The Magic Remote's wheel does the same, a row a notch.
* **Left / Right:** Scrolls horizontally through time (from 2 hours in the past up to 24 hours ahead, or further back where a channel has an archive, below).
* **Red / Green:** A day back or on, for an archive's earlier days. A day other than today is named above the hours.
* **Channel Up / Channel Down:** Pages through channels a full screen at a time.
* **Tabs:** **All** has every channel of the lineup. Beside it are the channels **On Home**, in the order of Home's row, where those are not all of them, **Radio**, the radio stations, where the lineup has TV channels too, your lists, and each group added whole or section you named; channels added one by one have no tab of their own, nor does a group that holds every channel, as **All** shows the same. Moving **Up** from the first channel highlights the tabs; use **Left** and **Right** to switch sections, or point at a tab with the Magic Remote and click it.
* **Programme details:** The top banner displays the title, start/end times, and synopsis of the focused programme, accompanied by a live preview of the channel. **Programme info** opens a window with the channel, airtime, title and description. A key press or click dismisses the window and keeps the programme selected.
* **Tune / Scheduled:** Pressing **OK** on an active programme tunes to the channel; pressing **OK** on an upcoming programme sets a reminder, marked with an amber dot, and pressing it again takes it off. A minute before the programme starts the TV asks, with **Watch** playing its channel on Glasshouse Home and **Record**, on a channel that can be recorded, recording it to the USB stick instead, which a toast confirms, also where it was already set to record; with the screen off, or another question on it, it is not asked. Up to 50 reminders, kept over a restart. **Back** from a channel tuned this way returns to the guide as it was left, in the same tab and place, on the channel playing.

### Archive (catch-up)

Where a provider keeps an archive of a channel (often one to seven days, on Xtream usually on its SD channels), the guide goes back as far as the archive does, and a programme gone by that it still holds is marked with an amber triangle. **OK** on one plays it from its start, a few minutes past its end included, as programmes run late. **Pause** and **Play** pause it, **Left** and **Right**, or **Rewind** and **Fast forward**, go 30 seconds back and on (a minute each from the fifth press in a row), and the band shows the time played. **Up**, **Down** and the channel keys go to channels live, and **Back** or **Stop** returns to the guide where it was. An M3U playlist has an archive where it declares catch-up, as OTT Navigator and Kodi read it: `catchup` (`default`, `append`, `shift`, `archive`, `timeshift`, `flussonic`, `fs` or `xc`), `catchup-source`, and `catchup-days`, `catchup-time`, `timeshift` or `tvg-rec` for its length, on each channel or on the `#EXTM3U` line for all of them. Only the days, on a Flussonic server's address, mean its archive. A channel that declares none has no archive, as before, and neither does one using `vod` or `{catchup-id}`, which need programme ids. It needs a guide with past programmes: without one in the playlist, add its link. Receivers have no archive here.

### Sync schedule

Guide data is parsed from the playlist's XMLTV URL or Xtream account. XMLTV feeds can list each channel alongside its programmes. The full guide updates every 6 hours, while the channels on Home's row refresh every 30 minutes. If an Xtream provider does not answer for single channels, its full guide is used for those too.

### Recording to a USB stick

**Record**, in the **Yellow** menu, records the programme in focus: one on now from that moment to its end, one to come from half a minute before it starts, each to five minutes past the guide's end. It is written to a folder named *Glasshouse recordings* on a USB stick in the TV (FAT32 or exFAT, with 1 GB free; about 3 GB an hour of an HD channel), as an MPEG-TS file any player can open, in parts of 3.5 GB. A programme being recorded, or set to be, has a red dot in the guide, and the same row stops it or takes it off. **Recordings** is the guide's last tab: **OK** plays one, with pause and **Left** and **Right** as for the archive, and **Yellow** twice removes it and its file. One programme is recorded at a time, and only from a channel with an MPEG-TS stream (an Xtream channel, or an M3U link ending in `.ts`). A recording takes one of the account's streams, as a second TV would: on an account that allows one, other channels will not play meanwhile. The TV must be on, or in a standby where Glasshouse runs, for a recording to start; one whose time passed is marked missed. The row under it, **Record every episode**, makes the programme a series: every programme of that title on that channel is set to record as the guide lists it, a week ahead, three at a time so that a title such as the news does not fill the list, and the same row ends the series, taking off its recordings still to come. An episode taken off by hand is not added again. On the dashboard, **Series to record** lists them, and **Recording margins**, there whenever IPTV is set up, sets how long before a programme a recording starts (the half minute above to 15 minutes) and how long past the guide's end it runs (none to 60 minutes, five until set). Two recordings whose margins meet cannot both be set.

### Lists

**Yellow** on a channel in the guide lists, under Record, the owner's own lists (Sport, Children), each **On** where the channel is in it: **OK** puts it in or takes it out, and **New list** makes one, named on the TV's keyboard. A channel can be in several lists, which change no numbers. Each list is a tab in the guide after **On Home** and a page of the player's channel list, and a list left empty goes. Up to 20 lists of 300 channels each. The lists come before the lineup's sections, in the guide's tabs and in the channel list, in the order the dashboard's **Lists** shows them, where **Up** and **Down** move one. On a list's own tab the menu also has **Move up**, **Move down** and **Move first** for the channel in focus, and stays open for the next step.

### On Home and Remove

The same menu has **On Home**, which puts the channel on Home's row or takes it off, and **Remove from my channels**, which takes a second OK.

### PIN lock

A row of the **Yellow** menu, **Locked with the PIN**, locks a channel: Glasshouse Home then asks for a PIN of four digits before playing it, whether from the row, the guide, search, a reminder or a channel change, and does not preview it. The first lock asks for a new PIN, twice; changing a lock asks for it again. Once given it holds until Glasshouse Home is left for an app, an input or standby, four hours at most; a lock just set is in force at once. The number keys type it, or **Up** and **Down** choose each digit and **OK** moves on; five wrong tries make it wait a minute. Once a PIN is set, **PIN lock** on the **TV & Radio** tab says how many channels are locked, and **Clear the PIN** there, from a phone or computer on the same network, removes a forgotten PIN and unlocks every channel. It is refused on the TV's own dashboard, and through an SSH tunnel to the TV, as both reach Glasshouse as the TV does. The lock is Glasshouse Home's: it keeps a channel from being played on the TV, but does not hide the play links from someone who reaches the TV's server.

### Groups and the last channel

**Left** and **Right** in the player's channel list go through its groups (the lineup's sections and the owner's lists). To pick from all of them, hold **OK** and choose **Groups**, which shows how many channels each has; **OK** or **Right** shows that group's channels, and **Back** returns to the groups. With the default tab order, the guide opens on the channel LG's Live TV is showing, where it is opened from there, and otherwise on the one last watched full screen in Glasshouse, which the TV remembers.

### Without colour keys

A Magic Remote from 2025 on (MR25, MR26) has no colour keys and no Pause. Everything above is reached with **OK** held for half a second: in the guide it opens the menu **Yellow** opens, which starts with **Groups**, to go to another tab without going up to the tabs, and also has **Search**, and **A day back** and **A day on** where a channel has an archive. It is a panel on the guide's right, like the player's menu, with what each row is set to: **OK** or **Right** opens a row ending in an arrow, **Left** or **Back** comes back from it, and then closes the menu. The Magic Remote's wheel moves through it. In the player it opens [the player's menu](#full-screen-player-and-controls). A short **OK** in the archive or a recording pauses and plays on, and on a recording in the **Recordings** tab it offers Play and Remove. With the pointer, a click on a channel's name in the guide opens its menu. The guide says so at its top right.

### On the dashboard

The **TV & Radio** tab lists what was made on the TV: the lists, which can be renamed or removed there, the reminders and the recordings, each with its start and the end the guide gives it and with **Remove** (a recording's file goes with it), beside **PIN lock**. A locked channel has a small PIN mark by its name in the guide. The dashboard's **Undo** of a lineup edit leaves the locks as they are.

### Search

**Blue** in the guide opens a search of IPTV, typed on the TV's keyboard: the lineup's channels by name, and the guide's programmes by title or description, accents aside (so "malmo" finds Malmö). Programmes on now come first, then the channels, then programmes to come and those gone by that a channel's archive still has. **OK** on a channel or a programme on now plays the channel, on one from the archive plays it from its start, and on one to come sets a reminder. **Back** goes to Glasshouse Home's rows. Where the view is open for the guide alone, as in the Glasshouse IPTV app, it goes to the guide, from the search and from a channel found by it. With [Search](../../dashboard/home/rows.md#search) switched on, Home's own search panel lists the same hits above LG's films and series. The search runs on the TV and nothing typed leaves it for IPTV.

### Remote Guide button mapping

LG remotes route the physical **Guide** button to LG's broadcast tuner guide by default. On the **TV & Radio** tab, the **The remote's Guide button** setting can be switched to **Glasshouse IPTV guide**, opening the Glasshouse IPTV guide from anywhere on the TV (apps, HDMI inputs, or Home). If there is no playlist, the button automatically reverts to LG's tuner guide. While Glasshouse Home is switched off (with Glasshouse Bar, Minimal, a custom launcher or LG's Home active), it launches the standalone **Glasshouse IPTV** app (`com.tvweb.iptv`) for the guide alone and closes again once you leave, so it takes no memory the rest of the time.

## Stream handling and reliability

### Checking channels

When the provider or its gateway returns a temporary error (500, 502, 503 or 504), a lineup check keeps the previous result for that channel. Check again after the provider recovers.

### Single-stream enforcement

Many IPTV subscriptions permit only one or two simultaneous streams across an entire household. Glasshouse ensures the active stream is cleanly closed before opening the next. If all account streams are currently occupied by other devices, pressing **OK** retries the connection.

### HDHomeRun startup

If the TV’s native player gets no picture when opening a live channel full screen, Glasshouse retries twice. Changing channels or leaving the player cancels the retry. A busy tuner still reports that it is in use.

### Backup stream

If you maintain your own M3U, put a second HTTPS HLS link for the same station on its `#EXTINF` line. For example, use `#EXTINF:-1 glasshouse-fallback="https://backup.example/news.m3u8",News` followed by the usual live `.m3u8` address on the next line. Refresh the source after editing. Full-screen playback tries the backup if the primary fails, even when opened from a preview. Further retries alternate between the two links. Selecting the channel again starts with the primary link. Both feeds share one guide entry, so choose the same edition and schedule. Only use trusted playlists. The backup must work without credentials or custom headers. Previews, radio, recordings and channel checks still use the primary stream. A channel hidden by a health check must be restored before it can be played.

### Auto-reconnection

If a live stream drops unexpectedly, Glasshouse automatically attempts to reconnect at the live broadcast edge for up to one minute before stopping.

### Background efficiency

Automatic playlist and guide refreshes pause while a channel is playing.

### Screen saver protection

Screen savers stay suppressed while watching full screen. The TV itself may take radio, or one of its own channels in Glasshouse's player, for an idle screen, so Glasshouse refuses LG's screen saver while one plays. A paused channel is not held.

### Start Xtream channels as MPEG-TS

A switch on the **TV & Radio** tab of the web dashboard and the TV app, shown with an Xtream account (off by default). Where the account offers both, every channel starts as MPEG-TS rather than HLS; **Yellow** still switches a channel to HLS, and the TV remembers it. With it on, an MPEG-TS channel that keeps dropping is reconnected, never switched to HLS by itself.

### One connection to the provider

However often a channel is opened at once (the TV’s player opens one up to three times, and the preview and the player overlap), the Glasshouse server reads it from the provider once; the TV’s own player takes a provider’s MPEG-TS channel through the server too. Where the Xtream account says how many connections it allows, a channel beyond that many closes the oldest other one first, the recording for **Timeshift** included, so a provider that drops every stream while too many are open never sees one too many. An app on another device using the same account still counts.

### Timeshift

**Timeshift** is under **TV & Radio → Settings → Guide and playback** on the web dashboard, once a source is ready and the lineup has a channel. **Off** is the default. A previously enabled setting becomes **Always**.

The setting is for this recording only: the channels under [Pausing from the provider](#pausing-from-the-provider) pause without it.

* **On demand** starts a USB recording at the first **Pause**. The live relay keeps up to eight seconds of recent stream data in memory, capped at 4 MiB, so the recording can start shortly before Pause.
* **Always** starts recording as soon as a supported channel plays full screen, so earlier playback can be rewound while it is still retained.
* **Tuners with Always:** Satellite tuner (Enigma2) and Tvheadend pass channels, such as those of a Dreambox, switch to **On demand** by themselves. Nothing is recorded until **Pause**, and everything below about **On demand** applies to them. The setting stays **Always** for all other channels.

A writable USB stick needs at least 512 MiB free. FAT32 and exFAT are supported. The recording uses up to 2 GiB, leaving 256 MiB free and discarding the oldest chunks as it fills. An HD channel writes about 3 GB an hour. The recording ends when playback stops, the channel changes, the player lease expires (for example in standby), the server stops or the mode changes. Closing the full-screen player ends an **On demand** recording. An **Always** recording stays while the channel plays on in the preview on Home.

Pause works with full-screen MPEG-TS. For ordinary playlist streams the URL must end in `.ts` before any query. HDHomeRun supports both modes. Relayed Enigma2 MPEG-TS (including transcoded output) and authenticated Tvheadend pass streams always record as **On demand** does, whichever of the two is chosen. **Yellow** selects MPEG-TS when the provider offers a choice. HLS, the TV's own tuner and row previews cannot start pause recordings.

Both **On demand** and **Always** record every sound track the source sends. Changing tracks continues at the same picture in the existing recording. Transcoded output has one sound track. Tvheadend pass offers sound selection only in the recording. Extra tracks use USB space and shorten the time kept.

* **Pause / Play:** Pause freezes the picture. **Play** or another press of **Pause** resumes, even if the request has to wait for the **On demand** recording to open. On-demand seeks are available from the first Pause and can queue while the recording starts. **OK** opens the channel list while seeking is available.
* **Left / Right:** Each tap selects a ten-second step. Taps within 600 ms of release accumulate before a single jump. A hold starts scrubbing after 550 ms, at about 20 recorded seconds per second, rising to 60 after two seconds and 180 after five. Release jumps to the target, bounded by the oldest retained point and live. If release is missing, a hold settles after 1.2 s without repeats, and a press without repeats falls back to one step after eight seconds. A jump to live resumes playback and keeps recording. At earlier targets, playing stays playing and paused stays paused. The decoder opens muted for a paused jump and waits for the target picture before freezing again. **Play** continues from there.
* **Rewind / Fast forward:** On a remote with these buttons they work as **Left** and **Right** do, taps and holds alike. Where nothing can be skipped they do nothing.
* **Banner:** At live it shows programme progress when listings are available. While paused, behind live or choosing a jump, it shows the delay and any selected target in minutes and seconds. The bar spans the retained recording and fills to the current or selected position once the server reports a positive recording length. The remaining pause time is recalculated at the new position. Playback resumes when the estimate drops to 15 seconds or less.
* **Back:** With menus and programme details closed, **Back** asks “Back to live?” when paused, seeking, or more than three seconds behind live. **OK** plays live and keeps the recording in both modes. **Back**, any other key or ten seconds dismiss the prompt. Dismissal leaves playback as it was, including a paused picture.
* **Ending an on-demand recording:** Within five seconds of confirming “Back to live?”, **Back** asks “End recording?” **OK** ends the recording and stays live. **Back** or the prompt timeout leaves it running. Outside the window, **Back** at live follows the normal player controls. **Always** follows those controls at live without the second prompt. Held-key repeats leave prompts open.
* **Stop:** In **On demand**, **Stop** ends the recording and returns directly to live, even with a prompt open. In **Always**, it offers “Back to live?” under the same playback conditions as **Back**.
* **Channel change:** A different channel asks “Change channel?” while an on-demand recording is active, including at live and when switching from the guide. During **Always**, a normal player channel change asks while paused, seeking or more than three seconds behind live. Confirmation discards the old recording. **Back**, any other key or the prompt timeout keeps the channel and recording.

The worker estimates seek positions from the average byte rate, with a starting cushion near live. The first picture after a jump can differ from the selected position by several seconds, especially with a variable bitrate.

**On demand** needs a running local MPEG-TS relay. HTTPS streams served directly to the player on TVs with Node.js below 12 cannot pause in this mode. **Always** uses a separate downloader for eligible streams. If it cannot start recording, live playback continues. A provider refusal before any bytes suspends **Always** recording attempts for that channel for ten minutes.

The first on-demand resume starts near the paused picture. The stream held in memory may cover less than the player's buffered lead, and the decoder needs a usable starting point. Home holds the paused picture while the new decoder opens where it can copy the frame. Otherwise it keeps the original paused decoder until Play or a seek. A CX on webOS 5.6.2 briefly showed black and skipped about a second. If opening the recording fails, playback returns to the live stream.

### Pausing from the provider

Two kinds of channel pause without a USB stick. **Left** and **Right** keep opening and closing the channel list on them. A dot on the band's progress bar shows where the picture is, and the bar how much of the programme has aired. With the Magic Remote's pointer, a click on the picture shows the band, as **OK** does, and moving the pointer keeps it up but never shows it; dragging the dot, or clicking the bar, goes to that moment of the programme, as far back as the archive, the stream's window or the stick reaches, with the time shown above the dot while dragging. **Back to live**, at the band's top right while behind live or playing from the archive, goes live. The same works on a USB recording and on a programme from the archive:

* **From an M3U's archive:** A channel whose M3U declares catch-up (above) pauses with **Pause** whatever **Timeshift** is set to, and is not recorded to the stick. **Play** goes on from the provider's archive where it was paused, as **Start over** does, and **Rewind** (⏪) from live goes 10 seconds back a press the same way. As an archive lags live, it starts at least 30 seconds back. From there the archive's keys apply, and **Right** or **Fast-forward** past the present, or **Back**, goes live again.
* **In the stream's own window:** An HLS or DASH channel that keeps two minutes or more of its own past (a DVR window) pauses whatever **Timeshift** is set to, and **Rewind** and **Fast-forward** go 10 seconds back and on a press within it. **Back** behind live asks "Back to live?" as above. A pause longer than the window goes on from the oldest part it still has.

### Security & privacy

Playlist URLs and Xtream login credentials remain stored strictly on the TV (`/var/lib/tvweb`). They are never displayed on the dashboard again, never transmitted to Home Assistant, and never written to debug logs. See [Security](../../SECURITY.md#iptv).
