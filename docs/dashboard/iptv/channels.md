# Choosing channels

Providers often have thousands of channels. You pick the ones you want, and only those are in the guide.

* **The lineup** is every channel you picked, up to 6,000.
* **Home's row** is the few you want on Glasshouse Home, up to 60. Click a channel's star to put it there.

## The channel manager

Press **Manage channels** on the **TV & Radio** tab. It says **Pick channels** until you have some.

![The Manage channels page: the provider's groups on the left, the Sport group open in the middle, and the lineup on the right](../../screenshots/iptv-channels-web.jpg)

| Column | What you do there |
| :-- | :-- |
| **Groups** | Browse the provider's groups, and hide the ones you never want |
| **Channels** | Add or take out channels, or search the whole playlist |
| **Lineup** | Order, rename and number your channels, and arrange Home's row |

The desktop header shows how many channels and groups the source offers, how many channels are in the lineup and how many are on Home. On a phone, swipe between the three tabs.

### Add channels

* **One at a time:** press **Add**.
* **A whole group:** press **Add the whole group**. It then follows the provider, so new channels join by themselves.
* **Several at once:** tick channels or groups, or Shift-click for a range, then use the bar at the bottom.

**Find a channel by name** searches every group. The chips above the list narrow it by quality, such as **4K** or **HD**. For radio they also show the format, such as **MP3**, or **192+ kbps**. Opening a radio group clears a picture filter such as **HD**. Opening a TV group clears a radio format or bitrate filter.

![Five results for Arena, with channel 3 already in the lineup and four channels available to add](../../screenshots/iptv-channels-search.jpg)

### Tidy the lineup

* **Rename:** click the pencil, or double-click the name. Clear the name to get the provider's back.
* **Rename several:** tick them and choose **Rename…** to replace, remove or add text. You see every new name before it is saved.
* **Number:** click a section's first number to change where it starts, such as 101 or 401.
* **Move:** drag channels, or tick them and choose **Move to…**.
* **Undo:** takes back up to 20 changes, until the TV restarts.

??? note "How names and quality are read"

    * Prefixes such as `UK|` become small labels, and tags such as `HEVC` become small badges. Names in capitals are changed to normal case. Hover over a channel to see the original.
    * Quality comes from the provider's name for the channel, not from the picture. A channel with no mark is only under **Any quality**.
    * A radio station's format and bitrate are as listed on Radio Browser, not measured.
    * Radio stations are recognised by the source's own marks, a **Radio** group, their name or an audio-only link.
    * Past 3,000 channels, the guide takes noticeably longer to update.

## Hide channels that do not work

**Check channels**, under **Settings → Channels → Channel health**, tries every channel in your lineup that comes over the internet. Ones that don't work are hidden from the guide, and **Manage channels** says why. A temporary fault clears by itself after a day, or when the playlist is next read.

MPEG-DASH channels protected with PlayReady, Widevine or ClearKey play, with the licence set in the playlist as Kodi writes it (`#KODIPROP`). For Widevine and ClearKey, the stream and its licence server must allow Glasshouse Home with a CORS header (`Access-Control-Allow-Origin`). Other channels protected with DRM can't be played, and are marked.

## On the TV

You can also choose channels without a phone or computer:

* **In the TV app**, open **TV & Radio**.
* **In the guide**, press **Yellow** or hold **OK**, then choose **Find channels**.

![Find channels in the TV app: news 4k typed, with the channels found, their quality and group](../../screenshots/iptv-channels-tv-app.jpg)

Type a name, with a country or quality if you like, such as `news 4k` or `uk sport hevc`. Then choose **Add** or **Put on Home**.

In the TV app, **My channels**, **On Home** and **Groups and numbering** change the order. Renaming is on the dashboard only.

## Logos

Under **Settings → Channels**:

* **Channel logos** shows logos instead of names.
* **Logos in their own colours** is off to begin with, so most logos are drawn in the same warm white and match.

If the TV's own channels have no logos, switch on **Find missing logos** under **Settings → Sources**.
