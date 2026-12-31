# Internals

How Glasshouse works on the inside, for people and agents who change the code. To use it, start with [Installing](install.md).

This is a long page to look things up in. Good places to start:

| Subject | Section |
| :-- | :-- |
| **How it fits together** | [Architecture](#architecture) |
| **What the TV's software can't do** | [Platform constraints](#platform-constraints) |
| **Where readings come from** | [Telemetry](#where-the-telemetry-comes-from) |
| **Remote buttons** | [The filter chain](#remote-keys-through-the-compositors-filter-chain) |
| **Glasshouse Home** | [Glasshouse Home](#glasshouse-home) |
| **IPTV** | [Worker processes](#iptv-worker-processes-and-published-snapshots) |
| **Screen savers** | [Staging and start-up](#screensaver-staging-boot-persistence) |
| **Updates** | [The updater](#in-place-updater-and-binary-probing) |

[Feature details](development/details/home.md) has how each feature behaves, and [TV research](development/TV-RESEARCH.md) how LG's software does.

---

## Architecture

```
                  ┌─────────────────────────────────────────┐
                  │          LG webOS TV (Rooted)           │
                  │              (Node 0.12)                │
                  │  ┌───────────────────┐ ┌─────────────┐  │
                  │  │ HTTP Dashboard UI │ │  MiniMQTT   │  │
                  │  │ (Port 8080)       │ │  Client     │  │
                  │  └─────────┬─────────┘ └──────┬──────┘  │
                  │            │                  │         │
                  │            ▼                  ▼         │
                  │   In-Flight Concurrency Mutex & Caching │
                  │            │                  │         │
                  │            ▼                  ▼         │
                  │   Direct execFile (luna-send -w 2000)   │
                  │      webOS Luna Bus & /proc telemetry   │
                  └───────────────────────────────┬─────────┘
                                                  │
                                    MQTT TCP 1883 │ (Telemetry + Controls)
                                                  ▼
                  ┌─────────────────────────────────────────┐
                  │          MQTT Broker / Mosquitto        │
                  └───────────────────────┬─────────────────┘
                                          │
                                          ▼
                  ┌─────────────────────────────────────────┐
                  │              Home Assistant             │
                  │      (Auto-Discovered Entities)         │
                  └─────────────────────────────────────────┘
```

### High-Stability Process Execution
Older Linux kernels and Node 0.12 can encounter process deadlocks or child leaks when `child_process.exec()` is called frequently (spawning `/bin/sh` without timeout parameters). 

`tvweb.js` solves this with:
1. **Direct `execFile`**: Invokes `/usr/bin/luna-send` directly with zero shell overhead.
2. **Internal Daemon Timeout**: Luna calls use `-w 2000` to prevent orphaned background processes if a system bus stalls.
3. **In-Flight Concurrency Mutex**: If multiple HTTP pollers or MQTT intervals request stats simultaneously, they are coalesced into a single execution pipeline.
4. **Memory Caching**: Telemetry is cached for 1.5 seconds, delivering sub-20ms HTTP responses with zero subprocess spawning during rapid UI updates.
5. **Deterministic MQTT Client Session**: Uses a static client ID and periodic availability reaffirmation so TV reboots or network reconnects never leave entities trapped in an "Unavailable" state.

### Serving the dashboard

`ui.html` is served with its stylesheet and scripts put back inline, gzipped
once at start (about 170 KB). It goes out with `Cache-Control: no-cache` and an
ETag hashed from the page, so a browser keeps it and asks each time, and an
unchanged page comes back as a 304 with no body. The ETag comes from the content
rather than the version: a deploy of uncommitted changes keeps the version.
Text assets under `/assets/` (HTML, CSS, JavaScript, JSON and SVG) are cached
in memory when first read, and go out gzipped to a browser elsewhere on the
network that accepts it: a translation file of 450 to 540 KB is 120 to 135 KB.
The compressed copy is made when a request from the network first asks for it
and then kept beside the file. The TV's own pages get them as they are: over
loopback fewer bytes save nothing, and `gzipSync` holds the server's thread,
126 to 161 ms for a translation file on a B8 (webOS 4.4.3, node 0.12.2).

Local `.m3u` and `.m3u8` files under `/assets/` are read on each request,
with `Cache-Control: no-cache` and a content-hashed ETag. A playlist can change
between releases, including a replacement URL of the same length. It is not
kept in the static asset cache.

### What it costs the TV

Measured with `scripts/footprint.sh` on 2026-10-03, over a minute each, with MQTT publishing every 10s and no dashboard open:

| TV | Server CPU (one core) | Server memory | luna-send children | TV memory available |
| :-- | :-- | :-- | :-- | :-- |
| OLED65B8SLC (webOS 4) | 1.4–1.7% | 29–42 MB | 5, 6 MB | 432–445 of 1976 MB |
| OLED42C24LA (webOS 9.2) | 1.2–1.3% | 35–38 MB | 5, 10 MB | 525–535 of 1996 MB |

The children are the five subscriptions held open for live state, to which a TV whose SurfaceManager reports its windows adds two while the MQTT bridge is enabled. These two are started explicitly by the bridge; a TV without MQTT runs neither. Memory is the lower figure just after a start and grows towards the higher one. An open dashboard adds the reads behind each refresh; `./scripts/footprint.sh <tv-ip>` measures it for any TV.

---

---

## The TV's own channels in the IPTV guide

`lib/iptv-tuner.js` gives the tuner's channels to `lib/iptv` as one more
playlist, with a fixed id (`p0000000000`) that is never in `config.playlists`,
so no job, refresh or health check touches it. They are one group section of
the lineup for each source, made once (`place()`; `tunerPlaced` and
`tunerSplit` in `selection.json`), so names, lists,
favourites, order and the PIN need nothing of their own. `iptv-lineup`'s
`compute()` keeps the TV's numbers for them and skips the section while the
switch is off (`config.tuner === false`).

- The first source's section is the group `tuner`, which holds every channel no
  other section has: those of a source in `tunerSplit` are in `tuner-<source>`.
  A section with no channels tuned stays in the selection and out of the lineup.
- When the guide follows the playing channel, it uses the channel LG's Live TV
  is on from `onTv` in the catalogue,
  outside its `rev`. `lib/home` follows `tv/getCurrentChannel` while Live TV is
  in front (a `luna-send`, about 0.25 MB on an OLED65B8SLC), with Glasshouse
  Home off too. It is null once anything else has been in front or a channel
  has played in Glasshouse, and the catalogue waits 300 ms for it at most.
- The channel list is read once and kept in `tv-channels.json`, then again only
  when a page asks for the lineup and the copy is over an hour old. An empty
  answer does not replace it. Nothing runs on a timer.
- `/api/iptv/schedule` for one of them takes a six-hour block (`20261222-2`,
  UTC) rather than a day. Requests that arrive together are read in one call,
  eight channels at a time. An empty block is asked for again after a minute.
- `/api/iptv/play` with one opens it with `tv/openChannel`. One with the PIN
  lock needs the token of a PIN just given.
- With `config.tunerHere`, the page plays them itself. `POST /api/iptv/tune`
  answers with the `tv://` address for a `service/webos-broadcast` source or,
  given the `mediaId` of a stream the page has open, moves that stream with
  `utp.broadcast/changeChannel`. `GET /api/iptv/tune` says whether it has a
  picture, as the `<video>` reports `playing` on a black channel too. With none
  in 6 s, the page asks `/api/iptv/play` for LG's Live TV with `lg: true`.
- A channel with `rfIpChannel` or `locked` in the TV's list has `lg: true` in
  the lineup, and always opens in LG's Live TV.
- On Home, `sources.iptv` (`onHome()`) stays false with no playlist and nothing
  put on Home, so IPTV's row and scripts are not loaded there. The guide's tile
  is in the Inputs row instead: `guideTile` in the catalogue and `tv-guide` in
  `order.dev`. It is not in `devices`, as the bars and launchers open what they
  find there as inputs. Home loads IPTV's scripts when the tile is pressed.

## IPTV: worker processes and published snapshots

Glasshouse Home's IPTV row (`lib/iptv.js`) reads the owner's IPTV
playlists, which run to tens of MB with films and series in them, and XMLTV
guides of 50 to 200 MB. None of that is read in the server, whose one thread
also answers the remote, the dashboards and MQTT. Each job is a process of
its own, `lib/iptv-worker.js` with its readers in `lib/iptv-parse.js`:

- **Started like every child**, through `children.launch`, as `nice -n 19 node
  --max_old_space_size=64 iptv-worker.js` (24 MB for a search) in a process
  group of its own (`detached`). The job is one JSON line on its stdin, which
  stays open: the worker exits, killing its own curl, when it closes, so a
  server that dies leaves no worker behind. Timeouts and cancelling kill the
  whole group. The job line may be up to 4 MB, including a full lineup's
  channel names and groups; its limit applies across chunks and to a complete line.
- **Downloaders wait a turn** before starting curl or wget, as the debugger
  firewall calls do. Node 8 on webOS can abort a child before exec. A downloader
  killed by SIGABRT before any body bytes arrive is retried once after 200 ms,
  and reported as `aborted` if it happens again;
  a partial body is never replayed into the playlist or guide reader.
- **Two lanes.** Background jobs (reading a playlist, the lineup's
  play links and logos, the guide, now and next again) run one at a time, in
  order, a kind for a playlist only once in the queue. Browse and search for
  the channel finders run beside them, one at a time, a new one replacing the last.
- **Memory is measured by the server**, once a second while a worker runs:
  the RSS in `/proc/<pid>/statm` of the worker and the curl it reports
  starting. Over 160 MB for the background lane, 90 MB for search or 220 MB
  between them, or with the TV's `MemAvailable` under its floor for three
  measures in a row or 30 MB under it at once, the background job is stopped and
  queued again for at least a minute; a search over its own share fails. The
  floor and what a job needs to start depend on the mode, `lib/iptv-memory.js`,
  which the server picks from the TV's memory; there is no setting.
  **Normal**, from 1.5 GB of memory: a floor of 150 MB and 210 MB to
  start, with a 64 MB heap; with less available the job runs in economy instead.
  **Economy**, below that: a floor of 12% of the TV's memory, from
  90 MB to 150 MB, and to start that floor and the job's cost: 125% of what it
  last used on that playlist, else 30 MB and 0.7 MB per 1,000 channels for reading
  a list or the lineup, else 60 MB. An edit the owner is waiting on asks at most
  20 MB over the floor. The heap is 60% of the cost, from 24 MB to 64 MB, and a
  worker that dies on it has the full one next time; a batch of logos is 40, not
  300. A gzip body is held back while it is unzipped, so a TV slower than its
  connection does not collect the download in memory: on a 55EG910V (webOS
  2.2.3) a guide that was stopped at 165 MB now peaks at 51 MB. In either mode a job also needs 70 MB free where the snapshots live (`df`). Its output is not known before it runs, so the
  worker counts every byte it writes and stops with `disk` once only 50 MB
  would be left.
- **Home can draw the IPTV Guide tile from the catalogue alone.** With
  channels in the lineup and none pinned, Home draws its rows before loading
  the player and guide. An early OK on the guide tile waits for the lineup
  unless the user moves away. Pinned channels need the IPTV renderer, so
  Home remembers to fetch it early on the next launch. The standalone IPTV
  app and direct guide or playback requests start loading it immediately.
  `home.html` keeps stand-ins for the IPTV module until its files load or
  the ten-second timeout expires.
- **A stream that fails** is reconnected with a fresh URL, which opens a live
  channel at the live point. A stall is the picture's `currentTime` not
  moving for 8 s, whatever events the `<video>` sent, or for 3 s with under
  half a second buffered past it, as every stall logged on a provider's
  stream had under a second. A radio station whose clock has yet to start gets
  the 8 s, as webOS 4's player calls it playing 3 to 5 s before that. A stream
  that ends reconnects at once. Stuck at a hole with more buffered after it,
  Home steps over it after 2.5 s instead. Reconnects
  wait 0.4, 1.5, 3, 5, 8 then 10 s; a channel that has played gets eight in
  a row, about a minute, as a provider's CDN was seen sending nothing for 30
  to 50 s at a time, and has them all back after 30 s of playing. One that
  never played gets two, as a one-stream account can refuse a channel change
  for a moment, and none for no picture at all on a first open; no picture
  after a refused try gets the two as well. Each reconnect adds
  `gh=<time>` to the URL, as a provider's CDN may be holding a copy of the
  playlist the TV cannot read, such as one gzipped for a client with no
  `Accept-Encoding`. Home sends no Referer, as `localhost` gets a 204 from the
  same CDN. The message only mentions a limit on streams for a playlist with an
  account, which `/api/iptv/stream` reports as `account`.
- **Home's own player for MPEG-TS**: a provider's MPEG-TS channel plays in
  mpegts.js (`assets/vendor/mpegts.js`, loaded on the first such channel,
  driven by `assets/home-iptv.js`),
  which reads it through `/api/iptv/relay` and feeds the TV's decoder through
  Media Source Extensions. On top of the rules above: under half a second
  buffered, the picture is paused until 3 s are buffered again, 3 s more each
  time on the same stream up to 12 s, and reopened if that does not come; a
  hole ahead is jumped as the picture reaches it; a picture frozen with over a
  second buffered is stepped on (`currentTime + 0.1`, at most once in 30 s)
  after 1.5 s and reopened after 4 s. It keeps 12 to 24 s behind the picture:
  a browser removes video up to the next keyframe after the end it is given.
  A channel with no H.264 or HEVC video, with MPEG sound (MP2, read as mp3:
  a G3 on webOS 10.3 showed no picture with it), with two decoding errors
  in a visit without 30 s of playing between them, or with no picture in
  12 s on its first open, goes to the TV's player for the rest of the visit.
  mpegts.js reads the stream on the page rather than in a worker, which held
  a G3's page about 34 MB lower on a 720p channel. HLS, paused
  live TV, satellite tuners, and an https link on node before 12 (no usable CA
  bundle) use the TV's player.
- **MPEG-DASH and its DRM**: a channel is DASH by its address (`.mpd`,
  `extension=mpd` or `output=mpd`), by Kodi's `manifest_type=mpd`, or by
  DRM properties on a link of no other type. `lib/iptv-drm.js` reads Kodi's
  `#KODIPROP` DRM in its three forms (`inputstream.adaptive.drm` JSON,
  `drm_legacy`, and `license_type` with `license_key`) when the playlist is
  read, also from lines before an entry's `#EXTINF`, and keeps the result
  beside the channel's link (`<key>.dash` in `urls.tsv`, then the `dash`
  text in `streams`), as private as the link. PlayReady, Widevine with a
  licence server and ClearKey play; any other system, a Widevine channel with
  no licence server, and DRM on HLS or MPEG-TS mark the channel protected, as
  before. Where the playlist names no DRM, or a ClearKey licence server with
  no keys, `/api/iptv/stream` reads the first 512 KB of the MPD for its
  `ContentProtection` (PlayReady before Widevine before ClearKey) and
  `default_KID`s, and gives `dash` with the result. Home
  (`assets/home-iptv-dash.js`) plays a clear or PlayReady channel in the TV's
  own player through a `<source>` of type
  `video/mp4;mediaOption={"mediaTransportType":"MPEG-DASH"}`; for PlayReady it
  first loads a client of `com.webos.service.drm` (`load`, `getRightsError`
  subscribed, `sendDrmMessage` with the licence server and any custom data)
  and adds its `clientId` under `option.drm`. Widevine and ClearKey play
  through Shaka Player 5.3.6's ES5 DASH build (`assets/vendor/shaka-player.dash.js`,
  loaded on the first such channel). Home's page is on `http://127.0.0.1:8080`,
  not `file://` as a packaged app's is, so Chromium holds its requests to CORS:
  the MPD, any redirect to it, its segments and the licence server must send
  `Access-Control-Allow-Origin`, and the licence server answer a preflight. For a ClearKey server and an MPD that names only other
  systems, the page asks the server for the MPD's KIDs itself and gives Shaka
  the keys. A DRM failure no reconnect mends (no client, a rights error, a
  licence refused with 401 or 403, no key system) is shown at once and
  checked as a failed channel is; anything else reconnects. A channel change
  waits for the last DRM client's unload (3 s at most) and for Shaka's
  destroy, which empties the `<video>`. The design follows
  [webos-iptv-player](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-dash.md).
- **The relay rejoins**: for Home's player, `relayStream` follows up to 4
  redirects and tries all of a host's IPv4 addresses at once, keeping the
  first to connect for 10 minutes. A stream that closes, errors, or sends
  nothing for 15 s while being read is asked for again in the same response
  (after 0.3, 1, 2, 3, 4, 5 and 5 s; all back after a minute of stream).
  `lib/iptv-splice` joins the connections: per elementary stream it drops a
  PES whose timestamp is not after the last one sent, and holds the latest
  until the next starts, so one cut short comes whole from the next
  connection. Timestamps more than a minute back mean the channel started
  again: the response ends and Home reopens it.
- **One connection per channel**: an account may allow one connection,
  and a panel seen dropping every stream of an account about every 20 s
  while more were open. The TV's player opens a channel up to three times
  at once, and Home's preview and player overlap, so a channel's relays
  share one request to the provider (`sharedRequest`, keyed by the channel,
  so one joining after the panel's redirect joins the stream behind it). A
  relay that holds the shared stream back for 10 s while another reads is
  closed. Where the Xtream login names `max_connections`, a relay for a
  channel beyond that many closes the oldest other channel's relays before
  it connects. The TV's player reads a provider's MPEG-TS channel through
  the relay as well (`native=1`: no `Splice`, the stream as it comes, as
  that player reconnects itself), where it took the provider's link before.
  An **Always** recording reads the provider on its own connection and
  counts against `max_connections` as the oldest channel
  (`timeshift.recording`). **On demand** shares the live relay's connection. With **Always**, tuner and
  Tvheadend pass channels fall back to **On demand** automatically.
  Archive programmes are outside this count.
- **Stream events go to the log**: Home posts each start, stall, error,
  skipped hole, reconnect, recovery and give-up to `/api/iptv/event`, which
  writes one `iptv: stream` line each (at most 120 an hour) with the
  channel's key, never its URL.
- **https channels on webOS 2.** LG's player there speaks no TLS newer than 1.0.
  `lib/iptv-hls.js` asks a channel's server once, with the TV's curl, whether
  it takes 1.0. If not, the playlist and its pieces come through
  `/api/iptv/hls/<number>`, for the TV's own pages only. No other webOS version
  asks for that or passes pieces through. The same pages load
  `assets/media-events.js` where a `<video>` has no `onplaying`, which is
  webOS 2 alone.
- **An HLS channel's sound track.** Changed through `audioTracks` while it
  plays, the new sound has to be lined up with the picture LG's player has
  buffered. So Home opens the channel again, and `pickSound` in
  `lib/iptv-hls.js` gives the player the master playlist with the chosen
  `EXT-X-MEDIA` track alone, at `/api/iptv/hls/<number>`; everything else in it
  still comes from the provider. Without a playlist that lists the tracks, in
  an archive or while paused, Home switches through `audioTracks`. Reading the
  playlist adds 0.8 s to a channel's start on a B8, and up to 4 s from a slow
  server, so Home remembers a channel whose playlist has no choice of track
  (`soleSound` in `assets/home-iptv.js`) and does not ask again until the TV's
  player lists more tracks than it did, or for 30 days. Paused in a channel
  opened in one track, the player has no other to switch to: where Play goes on
  from the archive, the pause is kept and the archive opens in the new track;
  in the stream's own window, the channel opens again at live. webOS 11 lists
  the sound inside the video as well as the playlist's entry for it, one as
  `hin` and the other as `hi`: Home shows one of them (`eachSoundOnce`). The log's
  `sound` line says which (`reopen`, `in-place`, `archive`, or `refused` where
  the player would not play that playlist), and `sound-ready` how long it took.
- **MPEG-TS instead of HLS**, a channel at a time: an Xtream panel serves a
  live channel either way by the URL's extension. Yellow in Home's player
  posts `/api/iptv/output`, which keeps the channel's key in the playlist's
  `ts` list in `config.json`; `streamUrl` then turns its `.m3u8` into `.ts`,
  one long download with no playlist to go stale. Offered (`switchable`) for
  an Xtream channel unless the panel's `allowed_output_formats` lacks one of
  the two.
- **Pausing live TV** uses `lib/iptv-timeshift.js` and its worker
  `lib/iptv-timeshift-worker.js`. In **Always**, Home requests
  `/api/iptv/stream` with `full=1` and receives the worker's tokenized loopback
  URL. The worker runs in a separate process group with a 16 MiB heap
  limit and reads the provider through curl or wget with a VLC User-Agent.
  See [source limits](development/details/tv-radio.md#timeshift).
- **On demand** starts the worker through the TV-only
  `POST /api/iptv/pause`. The server subscribes to the active relay before
  probing USB. The relay selects a prefix from the memory tail using the
  player's buffered lead. It starts with programme tables before a marked
  video access point where available, or allows up to one extra second to
  find a start. The prefix and subsequent bytes go to the worker on fd 3.
  Both modes store the raw MPEG-TS, including all sound tracks the source sends. The worker publishes its URL after the
  first write, and the first native open starts at byte zero. When ending
  the recording, Home resumes the original live player before dropping
  the worker's subscription.
- **Playback from USB** uses packet-aligned chunks of about 8 MiB and
  reads them in 64 KiB pieces. TCP backpressure holds the read position
  during Pause, and reconnects continue from that position. Explicit seeks
  reopen with `behind=<seconds>` or `live=1`. The worker estimates the target
  from the average byte rate and leaves the greater of six seconds' worth
  of data and 256 KiB ahead where available. `GET /api/iptv/timeshift` reports
  retained length and capacity at that rate. Home counts the picture's
  delay separately from the worker's read position. Home renews the
  two-minute player lease every minute without `full` while paused, so LG's
  screen saver can appear over the still. Stream and lease requests carry
  the page ID and sequence to keep delayed requests from superseding a
  newer player.
- **Recorded sound** is handled by `lib/iptv-timeshift-sound.js`.
  Each connection filters sound by `audio=<pid>` or `lang=<code>` and adds
  the black picture for tuner radio. The subtitle tap still reads the raw
  bytes. On a sound switch, `resume=<ms>.<id>` maps elapsed playback time
  to a stored offset using the previous connection's PTS samples. Retries
  with the same ID use the same offset, bounded by the retained data.
  The worker sends `{ sound: { audio, chosen } }` separately from subtitle
  messages. The session's sound list takes precedence in `/api/iptv/tracks`.
- **Recorded subtitles** in **On demand** and **Always** use the recorded
  service's program number to select its PMT when the PAT lists several
  services. The worker decodes teletext into timed text cues and forwards DVB
  packets for the server to draw with the selected page. Each player connection
  starts a new cue run and takes its clock from the first video PTS, even if
  the first chunk is later evicted. The **On demand** relay that feeds the
  recorder has no subtitle reader because it follows the source ahead of the
  picture.
- **Pause mode compatibility:** `GET /api/iptv/timeshift` also returns
  the configured `mode` and legacy `on` flag. The saved `timeshiftMode`
  and a mode update use `off`, `demand` or `always`. A legacy boolean in
  the config, settings backup or POST maps true to **Always** and false to **Off**.
- **On demand** source limits and possible ways around them:
  - *https below Node 12.* The limit is Node 0.12's certificate store. The
    official 0.12.2 build (x64) rejects github.com; 8.12.0 verifies it, and
    reaches TLS 1.2 servers but not TLS 1.3-only ones. So the relay could
    carry https itself from Node 8, fetch it through the TV's curl below
    that, and leave the channel to the TV's player where either fails.
    Not built: no https `.ts` channel was found among the sources tried.
  - *HLS.* The player fetches the segments itself, so there is no relayed
    stream to record. The server would have to fetch or pass through the
    playlist and segments, where the https question comes up again.
- **One search at a time**: the lane is taken before the memory check
  answers, so a search asked for meanwhile replaces it rather than starting
  beside it.
- **Downloads are parsed as they arrive**, through curl or wget, and never
  saved: an M3U line by line, Xtream's JSON arrays an element at a time, an
  XMLTV guide an element at a time, unzipped on the way when its first bytes
  say gzip. A JSON list that never closes, or a guide that stops before
  `</tv>`, is refused as cut off rather than its first part published. Ceilings: 300 MB downloaded, 1.5 GB unzipped, 64 KB an M3U entry
  or JSON element, 2 MB an XMLTV element, 500,000 entries.
- **Snapshots.** A job writes a candidate folder (`snap-`, `sel-`, `guide-`,
  `nn-`) and reports it done; the server checks the playlist is still there
  at the same generation, writes `current.json` pointing at it, and only once
  that write succeeds uses it. A failed or stale candidate is deleted, so a failed refresh, an edit or a restart
  leaves the last good snapshot published. Folders nothing points at go a
  minute later.
- **The server reads only small, bounded files**: `meta.json` (16 KB),
  `groups.json` (384 KB, every group with its count), `added.json` (3 MB,
  the lineup's channels), `nownext.json` (2 MB), a play link (4 KB) and a
  browse or search result (96 KB), each held under its limit by the worker
  before it reports.
  `index.tsv`, `urls.tsv` and `keys.tsv` are read only by workers; logos and
  a channel's day of the guide go to Home unread.
- **Guides and play links in few files** (`iptv-pack.js`): `schedule/` and
  `streams/` have at most 65 files each, a channel's texts in one of 64 by a
  hash of its key, in deflated blocks of 32 KB with an index at the end. A
  file for each came to 17,000 for 6,000 channels, twice that while a guide is
  replaced, and an OLED65B8SLC (webOS 4.4.3) holds 32,768 on that storage, LG's
  own among them. A job starts only with 3,000 of them free. The short EPG,
  read every half hour, links the last guide's files and puts its channels in
  `OVER`, which is read first. A guide written by an earlier version is read
  as it is until the next one.
- **A guide is never whole in memory.** Its programmes go to a file as they are
  read (`Spill`), then each channel's are put in order and written in turn.
  Node 0.12 is slow to let go of small buffers, and keeps some 3 KB of each
  deflate for good, hence the shared buffers and the blocks. On the same B8,
  with 64 half-hour programmes a channel:

  | Channels | Before | Now |
  |---|---|---|
  | 2,000 | 81 s, 82 MB, 5,337 files | 49 s, 60 MB, 67 files |
  | 6,000 | ran out of memory | 99 s, 90 MB, 67 files |
- **Keys.** An Xtream channel's key is its stream id. An M3U entry gets a
  random key, carried to the next read by the SHA-1 of its full URL, else by
  a hint (name, group, tvg-id, host and last path segment) only when exactly
  one old key and one new entry share it: a channel whose token rotated keeps
  its key; two whose links differ only in a token, both rotated, are not
  guessed. A key gone after a refresh is matched again only to the one entry
  with its name and group, else shown as gone.
- **Enigma2 tuner.** A tuner is a playlist kind (`enigma2`). In OpenWebif,
  `/api/getservices` lists the TV bouquets (references starting
  `1:7:`), and with `sRef` set to the radio root (`1:7:2:…FROM BOUQUET
  "bouquets.radio"`) the radio ones, which it names `1:7:1` like a TV
  bouquet; their M3U gives radio services (`1:0:2:`) that stream from the same
  port. A radio bouquet's group is named for its provider and Radio
  (`CANAL+ - Kanały radiowe` is `CANAL+ Radio`, with no dash, which would
  read as a prefix), so a section made of it reads the same on the dashboard
  and the TV in any language the receiver uses. Their names go into `meta.json` as `radioGroups`, and `groups` gives a
  tuner's groups a `band` of `tv` or `radio` for the dashboard to list them
  apart. A radio list that cannot be read leaves the TV bouquets as they are.
  M3U and Xtream sources mark radio per channel (`radio="true"` or
  `tvg-type="radio"`, and Xtream's `radio_streams`), kept as the `r` flag in
  `index.tsv` and `radio` in `added.json` and the lineup; a group whose
  channels are all radio goes into `radioGroups` the same way.
  Each bouquet's `/web/services.m3u` is read as an M3U feed, so a
  channel's key is the SHA-1 carry of its stream URL and its `tvg-id` is the
  service reference the guide is matched on. Markers (`1:64:`) are dropped.
  Picons come from the same host and are the only logos fetched with the
  tuner's login (Basic, passed to curl through its config on stdin, never in
  the command line). The guide is `/api/epgmulti` per bouquet that holds a
  lineup channel, parsed an element at a time and written out a service at a
  time, since the tuner answers grouped by service and ignores an end time
  (about 13 MB for three days of a 200-channel bouquet): events are kept for
  seven days ahead, 2,500 a channel, descriptions cut at 240 characters.

  A 404 from the first `/api/getservices` selects DMM WebInterface.
  The worker gets an XML session ID from `/web/session` and sends it in
  form POSTs to `/web/getservices`, `/web/services.m3u` and `/web/epgmulti`.
  HTTP 412 renews the session and retries the request once. DMM requests
  reject redirects. curl reads the login and form from stdin.
  The M3U's service reference and bouquet identify the channel across
  refreshes. The stream URL keeps the receiver's streaming port, with
  userinfo and query parameters stripped. Picons are read with GET from
  `/file?file=…` on the same origin. DMM's guide takes a duration in
  minutes, can interleave events from different services, and is limited
  to 300 MiB per bouquet (both on the wire and after decompression) and
  64 KiB per XML record.

  The tuner is read one request at a time with a pause between, as Enigma2
  becomes unresponsive under many rapid requests.
  The M3U carries the receiver's own streaming port in each channel's URL;
  `streamPort`, set, replaces it in `streamUrl` for every channel, for a
  tuner whose channels are to come from a different port instead.
  A tuner's channels are played through `/api/iptv/relay`, for the TV's own
  Home only. The stream port is asked without a login; one that answers 401
  or 403 is asked again at once with the OpenWebif login, with Basic auth,
  and that tuner gets it from the start until the server restarts
  (`streamAuth`). A `<video>` cannot send a login and drops one written into
  its URL. A playlist saved with the former `streamLogin` switch starts with
  it known and loses the switch when read. The stream passes through
  `lib/iptv-tsaudio`, which reads the channel's sound tracks from its PMT:
  the receiver streams every track a channel carries (TVN 7 HD: Polish in
  MPEG audio and the original in AC-3), but the TV's player plays the first
  one listed and offers no other (webOS 11 listed one). The PMT is found by
  the program number in the channel's reference, as the receiver passes the
  transponder's whole PAT, and gathered over the packets it takes (TVN 7
  HD's is 194 bytes). With a track asked for (`audio=PID` or `lang=` ISO
  639, from Home), each PMT is rewritten to list that one alone, with its
  CRC, in as many packets as it needs, and the other tracks' packets are
  dropped (not the PCR's, should it ride on one). Nothing asked for, the
  stream passes unchanged. `/api/iptv/tracks` gives Home the list the relay
  read; switching opens the channel again with the new choice, and the
  language is kept for the next channel.
  The same PMT's teletext descriptor names the subtitle pages (types 2 and
  5); `lib/iptv-teletext` reads those PIDs' PES as each is whole (by its
  length), decodes rows 1 to 23 of the pages (bit-reversed bytes, Hamming
  8/4 addresses and header, odd-parity 7-bit text, the 13 national
  characters chosen by the page's language: TVN 7 HD's `|@_}{` are
  `śąółż`), and keeps a cue at the next header of the page's magazine, with
  the header's PTS, an empty one for a cleared page and none for a page sent
  again. `/api/iptv/subs?page=777&since=` gives Home the cues and the relay's
  clock: the first and latest video PTS it sent. Home draws a cue at its PTS
  against the `<video>`'s `currentTime`, read as PTS when it is within two
  minutes of the latest, else as time since the first (which one the TV's
  player does is logged as a `subs` stream event).
  Every other MPEG-TS channel goes through the same reader: a playlist's or an
  Xtream login's after `lib/iptv-splice`, and an HDHomeRun's. Home sends both
  the PID kept for the channel and its language, and the language stands in
  where the channel no longer has that PID.
  A subtitling descriptor (0x59) names DVB subtitles, which are pictures
  (EN 300 743). `/api/iptv/subs?page=D<PID>-<page>` has `lib/iptv-dvbsub` draw
  them from then on: regions and objects as the display sets change them, 2, 4
  and 8 bits a pixel, both fields, the colours sent or the standard ones. A cue
  is the visible part of each region as a palette PNG, with its place on the
  screen the display definition gives (720x576 without one) and how long it may
  stay. The first is shown from the next page that starts afresh.
  A tuner that serves HLS (openATV's `enigma2-live555`, HLS in Transcoding
  Settings) is found when its playlist is read: OpenWebif's `/ajax/webtv`
  page passes the HLS server's address to its player setup
  (`playerObj.setup('', '8001', 'http://host:8090/stream.m3u8', …)`), empty
  while it is off, and its port and path go into the snapshot's `meta.json`
  as `hls`. The HLS port itself is never asked: any request there, even for
  `/`, starts the receiver's encoder on the last channel. Such a tuner's
  channels are switchable: HLS is `http://<tuner>:8090/stream.m3u8?ref=<ref>`,
  played by the TV's player straight from the tuner (H.264 with one AAC
  track, a few seconds of a placeholder first), and MPEG-TS goes through the
  relay as above, which always asks for MPEG-TS. `flip` lists the channels
  the owner switched to HLS (`setOutput`); the rest play as MPEG-TS. A
  playlist saved with the former `hlsFirst` (every channel as HLS, `flip`
  then listing the MPEG-TS ones) loses both when read. An address with a login is not used, as the TV's player
  cannot send one. HLS fails behind a stream port login on openATV 8.1:
  `enigma2-live555` reads 8001 without one (openatv/enigma2#4118).
  A tuner whose OpenWebif's `/api/about` says `transcoding: true` (read with
  its playlist into `meta.json` as `transcoding`) can also play a channel
  transcoded by the receiver's encoder, on its
  transcoding port (8002 by default), asked as `http://<tuner>:8002/<ref>`.
  On the receiver tried it answered with MPEG-TS of one program numbered 1
  (not the service ID), H.264 at the size set in the receiver's transcoding
  settings (720p) and one AAC track, about 7 Mbit/s, the first picture after
  some 6 s. It goes through the relay with
  `as=transcode`, which reads the stream's only program rather than the
  channel's. The encoder serves one stream at a time: a second request takes
  it and the first is answered 502. As the TV's player opens a channel a
  second time while the first plays, a transcoded channel's relays share one
  request to the encoder (`encoderRequest`), each getting the stream from
  when it joined, and the request ends when the last relay goes.
  A radio station (service type 2 or 0xA) is offered as MPEG-TS only and
  relayed through `RadioMux` (lib/iptv-tsaudio): a PAT and PMT of its own
  (program 1, H.264 on `BLACK_PID` and the station's own entry for its
  chosen track, its PCR where the station sends it), the track's and PCR's
  packets as they come, and one black 640x360 frame 25 times a second along
  the track's PTS, up to 0.2 s ahead. While the receiver is silent for 100
  ms the relay sends seven null packets: it sends a station in 3 s bursts,
  and the TV's player asks again after 3 s with nothing. Why sound alone,
  layer II alone and fewer frames do not play on webOS 11.2 is in
  TV-RESEARCH.md. Home shows such a station on pure black with a drifting
  Clock + Now Playing view (`radioArt` in home-iptv-ui.js, reading live ICY
  `StreamTitle` metadata via `lib/iptv-icy.js` and `/api/iptv/radiometa`).
  The playlist's `transcodePort` replaces 8002 where set, for a
  receiver whose encoder is on another port. Nothing asks the port before a
  channel is played on it, as a request there starts the encoder. `transcode`
  lists the channels the owner chose to have transcoded, which keep their
  place in `flip`; a transcoded channel is never switched on its own.
  Only the tuner's own host name is asked, an answer other than 200 is a 502 (`login` for a 401 or 403), a
  silent tuner is dropped after 20 s, and the recording that lets Home pause
  is not used for such a channel.
- **Search.** `/api/iptv/search` reads the whole index in the worker. Every word
  of the query is in the channel's name, among its quality marks (`4k` finds
  `ᵁᴴᴰ`) or starts a word of its group (`uk`), one of them at least in the
  name. Matches are ordered by how closely the name matches, with countries
  the lineup has no channels from behind, then by name without the provider's
  prefix and marks, then by quality. `region` keeps to one country, read from
  the group's name (`UK| SPORT`), and `page` and `size` page through.
  The next page uses the last match's sort key and the same country order.
  A jump ahead skips up to 6,000 sort keys per pass to fit a 24 MB heap.
- **Schedule.** A playlist is read daily between 03:00 and 05:00, the guide
  every six hours (an Xtream login's `xmltv.php` once the lineup goes beyond
  the row's favourites or one of them has an entry chosen from it, and its
  short EPG for the other favourites every 30
  minutes, each job linking the other's channels from the last guide rather
  than dropping them; a panel that fails the short EPG for every favourite has
  `xmltv.php` read in its place, and is asked again every six hours), failures
  backing off 15 minutes, an hour, 6 and 24 hours, or a 429's `Retry-After` if longer. A refused login stops a
  playlist's jobs until it is edited or refreshed, except where only a guide
  read to choose from was refused. Times are kept in
  `config.json`; overdue jobs run 3 to 8 minutes after a start or a wake, and 20 minutes
  after on webOS 2.
  While Home plays a stream it renews a 2-minute lease, and background jobs
  wait for it, but none more than two hours past due.
- **Archive (catch-up).** An Xtream channel's `tv_archive_duration`, or an M3U
  entry's `catchup-days`, `tvg-rec` or `timeshift` (days, seven at most), is kept as the last column of `index.tsv` and goes to the
  lineup as `archive`. Such a channel's guide keeps its past programmes for
  those days: the XMLTV job reads them, a favourite's EPG job asks
  `get_simple_data_table` (the whole guide, past included) rather than
  `get_short_epg`, and days a new guide no longer lists stay from the last
  one. `/api/iptv/catchup` (the TV's own Home only, as the address carries
  the login) answers
  `/timeshift/user/pass/minutes/YYYY-MM-DD:HH-MM/stream.m3u8`, the start in
  the panel's local time: its offset from UTC is worked out from
  `server_info`'s `time_now` and `timestamp_now` at each playlist refresh,
  so it can be an hour out for a day after a change to or from summer time.
  The length is the guide's and five minutes. Home plays it in the TV's own
  player, which seeks within an HLS archive; elsewhere a seek opens the
  address again from that minute.
- **An M3U's own catch-up** (`lib/iptv-catchup.js`, after
  [webos-iptv-player](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/catchup-formats.md)).
  The reader takes `catchup`/`catchup-type`, `catchup-source`,
  `catchup-days`, `catchup-time`, `timeshift`, `tvg-rec`,
  `catchup-correction` and `catchup-enable` from each `#EXTINF`, the
  `#EXTM3U` line's as defaults; once any channel names its own, the header's
  is dropped for those that do not (the worker, which writes the entries
  first). The days go to `index.tsv`'s archive column with flag `c`, and the
  settings, as JSON, beside the link (`<key>.catchup` in `urls.tsv`, then
  `catchup` in `streams`), as private as it. `vod`, `{catchup-id}` and a
  start named only to the hour or day are left out, so such a channel has
  no archive, as before. An archive address on the TV itself is refused
  (`allowLoopback`). `/api/iptv/catchup` fills the template or rule for
  the programme, up to now for one still on, with the TV's own UTC offset
  for date parts (`lib/history`'s, else node's), and says `open` for an
  address that runs on into live (`shift`, `archive`, `timeshift`, a
  template with no end): Home ends a programme there itself, and a part of
  Start over that ended at now is followed by the next from where it
  stopped while that is over 30 s behind live. A channel naming only its days on a Flussonic address (`/channel/index.m3u8`, `video.m3u8`, `mono.m3u8`) is read as `flussonic`: `index-START-LENGTH.m3u8` on the same host with the same query, a few minutes past the guide's end as on Xtream. Such a channel is `catchup`
  in the lineup: Home pauses it by pausing the picture and going on from
  the archive at that moment, at least 30 s back as an archive lags live,
  and Rewind (key 412) goes back from live the same way, 10 s a press as on the stick, Left and Right
  staying the channel list's; it is not recorded to the USB stick, nor offered On demand. A Flussonic DASH archive plays through `home-iptv-dash.js` with the
  channel's DRM.
- **A stream's own DVR window.** Whatever Timeshift (which is the USB
  recording's alone) is set to, a live HLS or DASH
  stream that the TV's player or Shaka plays with a window of two
  minutes or more (the `<video>`'s `seekable`, or Shaka's `seekRange()`
  where Shaka plays it: under Media Source, Chromium before 62 has no
  `setLiveSeekableRange`, so `seekable` there is only what is buffered) (ordinary live HLS keeps about one), and no recording or catch-up of its own, pauses, and
  Rewind and Fast-forward (412, 417) move 10 s a press in that range in the player as it is;
  the band's dot, dragged with the pointer, or a click on its bar, goes to
  that moment (`seekToPct`, for the USB recording and the archive too), and
  its OK, also sent as a key, is ignored for 1.5 s so it does not pause or
  open the menu; Back
  behind live seeks to its end.
- **Recordings** (`lib/iptv-recordings.js`, `lib/iptv-record-worker.js`).
  `recordings.json` lists what is recorded or set to be; one is started 30 s
  before its programme and runs to 5 minutes past its end, one at a time.
  The worker, a child of the server, opens the file on the stick and starts
  curl or wget with it as standard output, so the stream passes through no
  node process; a dropped download is asked for again into the same file, a
  part is closed at 3.5 GB (FAT32), and the recording ends with 256 MB left
  on the stick. The stream is the channel's MPEG-TS one (`streamUrl` asked
  for `ts`). The server stopping cuts a recording, and what was written
  stays. `/api/iptv/recording` gives Home's player a part's file with byte
  ranges, to requests from the TV itself.
- **Search.** `/api/iptv/find` matches the lineup's channel names in the
  server and the guide's programmes in the worker's `find` job, on the
  interactive lane, a playlist at a time: every word of the query in the
  title or description, folded to lower case without accents
  (`iptv-parse.js` `fold`). It reads the day files of the lineup's channels
  from now on, and back as far as a channel's archive. At most 20 on now,
  25 to come and 15 from the archive; ids and times only, no link.
- **A channel's guide entry** (`lib/iptv-guides.js`) is the one `matchGuide`
  (`iptv-parse.js`) finds by ID, then name, unless the owner chose one. A
  choice holds a hash of the guide's link without its login, and the entry's
  ID and name; by the name it is found again once the guide gives it another
  ID or has another link. The guide job writes `guides.tsv`, the guides'
  channels to choose from (2 MB at most, a share for each guide), and
  `guide.json`, each channel's entry and the choice it was read with: under
  another choice a channel's last programmes are another channel's, and are
  not kept. An Xtream login served by its short EPG, with no extra guide, has
  its whole guide read when the owner opens the list, once a day at most.
  Hiding reads nothing and takes the place of a chosen entry: the programmes are
  left out where they are shown, and a series is recorded still, from the entry
  that matches by itself.
- **The lineup** (`lib/iptv-lineup.js`, pure functions over `selection.json`)
  is sections in order: a group section names a provider group and the keys
  taken out of it, and the select job reads the group's channels afresh each
  time, so it follows the provider; a pick section lists channels by key, in
  the owner's order. Channels are numbered through the sections, a section
  starting at its own number where it has one; a channel in two sections is
  in the first. Favourites (60, Home's row), renames, hidden groups and the
  owner's lists (`lists`: 20 of 300 channels, a channel in any number, shown
  only while the lineup carries it) are kept beside them. The selection's generation moves only when which channels
  are carried does, so a star, rename or new number reaches Home without the
  select job running. At most 6,000 channels, 2,000 from a group, 100
  sections. An edit can name many channels, groups or sections at once (a
  lineup edit's body may be 512 KB, other POSTs 8 KB); one that is refused
  part way leaves the selection as it was. Moving a channel out of a group
  section adds it to the group's taken-out keys. The server keeps the
  selection as it was before each of the last 20 edits, in memory, for Undo.
  **Put back** restores that selection only if the removal is still the last
  edit. After another edit it adds the channel again.
  A failed save leaves both the selection and that history unchanged.
- **A channel on several sources** (`same` in `selection.json`: sets of up to
  eight channels, with `use` for the source chosen). `compute()` numbers the
  lineup as if nothing were combined, then `combineSame()` leaves one entry for
  each set, so no other number moves. The entry is the channel of the source in
  use (its id, and so its links, logos and listings), with the number and name
  of the member whose place it takes: one the owner picked by hand, else the
  TV's own, else the first. `sources` on the entry lists them all, `rec` is the
  one a recording is made from where the entry's own has no stream, and `epg`
  the one whose listings are shown where its own guide has nothing on or to
  come. Edits name any of the ids and reach all of them, a lock included, but
  a guide entry is chosen for one source alone. The
  actions on `POST /api/iptv/lineup` are `combine` (`ids`, or `sets` for many
  in one edit), `separate` and `source`. `GET /api/iptv/same` suggests sets:
  the same name on two sources once quality marks are off, television with
  television, and never where their prefixes name two countries.
  A source marked as one the TV cannot play gives way to another in
  `combineSame()`. One that fails while watched is left to the player: after
  one reconnect (three for a stream that had played, `RETRIES_SPARE` in
  `home-iptv.js`) it plays another source as a copy of the channel
  (`standsFor`), without changing the owner's choice, and leaves the one that
  failed alone for ten minutes.
- **Logos come in batches.** A select job the owner is waiting on fetches 12
  new logos and publishes; later jobs, a minute apart, fetch 300 each (two a
  second), carrying the rest by hard link, until none is left. One the owner
  edits stops a batch rather than waiting for it. A logo that failed is not
  asked for again for a day; 32 MB in all. Non-favourites keep 26 hours of
  guide, 80 programmes and short descriptions, against two days for the row.
- **The watchdog.** `tvwebctl watch` kills a child of the server still
  running node's binary seconds later, taking it for one stuck between fork
  and exec (node 0.12 on webOS 4). The workers run node on purpose, so it
  passes over them, as over the remote's button reader.

Measured on a G3 (webOS 9.2.2, node 16) reading from this Mac's fake provider
and from a real one:

| Job | Time | Worker and curl, peak RSS |
| :-- | :-- | :-- |
| Xtream account, 53,463 live channels in 860 groups | 6.8 s | 38 MB |
| M3U, 100,008 entries (24 MB) | 13 to 15 s | 100 MB |
| XMLTV, 202 MB (9 MB gzipped), 842,667 programmes | 48 s | 47 MB |
| Search over the 100,008 | 0.7 to 0.8 s | 33 MB |

`MemAvailable` stayed above 550 MB, and `/api/home/catalogue` answered in
85 to 140 ms while each ran.

## Platform constraints

- **Node.js v0.12 (2015)**: webOS 4.x ships Node v0.12.2. All code in `tvweb.js` is written in strict ES5 (no `let`/`const`, no arrow functions, no template literals, no `async`/`await`).
- **Node can retain unused heap space.** On a B8 the server's live objects are about 20 MB, but its heap grew to 57 MB and stayed there, 73 MB resident. `tvwebctl` starts node 0.x with `--optimize_for_size --max_semi_space_size=1`, with which it rises from about 30 MB to 67 MB and falls back after each full collection, 47 MB on average, for the same CPU time. Newer Node versions receive `--optimize-for-size --max-semi-space-size=1` when `--v8-options` advertises both flags. The [B8 memory tests](development/tv-research/performance.md#node-memory-reclamation-on-the-b8-oled65b8slc-webos-443) compare these flags with compaction on every full collection.
- **Compacted server builds and on-demand leaf modules.** Release builds compact `tvweb.js` (keeping `TVWEB_VERSION` on line 1), `lib/*.js` and `assets/i18n/*.json`, and attach `glasshouse-server-<version>.tar.gz` with its `.json` manifest alongside the `.ipk` so non-Homebrew-Channel updates receive compacted files too. Stateless leaf modules load on first use: `homescreen` version layouts, `dlna`, `immich`, and IPTV subtitle, DRM, catch-up and relay helpers (`iptv-hls`, `iptv-icy`, `iptv-splice`, `iptv-timeshift-sound`, `iptv-timeshift-text`, `iptv-tsaudio`, `iptv-teletext`, `iptv-dvbsub`, `iptv-drm`, `iptv-catchup`).
- **BusyBox `run-parts` Hook Naming**: The webosbrew startup system invokes user hooks with `run-parts /var/lib/webosbrew/init.d`. BusyBox `run-parts` strictly ignores any filename containing a dot (`.`), so the boot hook must be named `50-tvweb` without `.sh`.
- **Luna Bus Introspection**: Control commands interact with webOS via native `luna-send` calls (`com.webos.audio`, `com.webos.service.tvpower`, `com.webos.applicationManager`, `com.webos.notification`, `com.webos.service.settings`, `com.webos.service.eim`).

---

---

## eMMC health vs wear

Under the **JEDEC eMMC 5.0** specification, `/sys/block/mmcblk0/device/life_time` returns byte estimates for SLC and MLC partition write cycles:
- `0x01` indicates **0% – 10% of rated device write cycles used**.
- This means **>90% of drive life remains** (Healthy).
- `pre_eol_info` returning `01` indicates normal endurance (<80% reserved blocks consumed).

To prevent user confusion, `tvweb.js` translates this into both a human-friendly health state (`>90% (Healthy)`) and a wear estimate (`0-10% used · Normal EOL`).

---

---

## Where the telemetry comes from

webOS 4.x has **no generic Linux thermal interface**. `/sys/class/thermal` exists
but is empty, and there is no `hwmon` at all, so any guide pointing at
`thermal_zone*/temp` returns nothing on this hardware. LG exposes its own tree
instead:

| Path | Meaning |
| :--- | :--- |
| `/proc/lg/pm/temperature` | SoC temperature, **plain °C** (not millidegrees) |
| `/proc/lg/pm/current_load` | CPU load, % |
| `/proc/lg/pm/frequency` | kHz |
| `/proc/lg/pm/status` | per-core load, governor, AVS currents |
| `/sys/block/mmcblk0/device/life_time` | eMMC wear (`0x01` = 0–10% used) |
| `/sys/block/mmcblk0/device/pre_eol_info` | `01` Normal / `02` Warning / `03` Urgent |
| `/mnt/lg/cmn_data/mrcu/mrcu1.info` | Magic Remote model, BDAddr, and firmware, as at pairing. Its `Battery = 52(M) 35(L)` is the remote's battery thresholds, not its charge, so the level comes from the remote (see [Reading the Magic Remote's battery](#reading-the-magic-remotes-battery)) |
| `/proc/lg/hdmi20/port[0-3]/status` | Real-time HDMI receiver PHY mode (FRL 48 Gbps vs TMDS), chroma (RGB 4:4:4), HDCP, cable error counter, ALLM, VRR |
| `/proc/lgtv-driver/hdmi_status/hdmi.p[0-3]` | Realtek SoCs without `/proc/lg/hdmi20`: HDMI receiver lock (`phy_lock_status`), +5V (`link_hdmi_5v`), timing, chroma, color depth, ALLM, HDR metadata, and EDID hex blocks |
| `/proc/lg/pe/hdr_status` | Picture engine live video format, colorimetry standard (`BT.709`, `BT.2020`), and peak nit levels |
| `/var/luna/preferences/environmentCondition` | Hardware configuration (SoC generation `_O22_`, DDR RAM, refresh rate, eye sensor) |

**Do not read `/proc/lg/pm/ts_enable`** — it segfaults the reading process.

The receiver's PHY mode, chroma, and HDCP version are named in
`server/lib/names.js`, which gives both the display string in `hdmi_diag` and
the Prometheus label from the one raw value. The module holds the server's
other tables of raw values and their names as well: the power states and
whether each has the system and the screen on, the inputs, the picture modes,
the sound outputs, logo dimming, the energy saving steps, the Pixel Refresher
and compensation status, and the eMMC pre-end-of-life state. The dashboards'
scripts run in the browser and keep their own translated names.

The `port<n>` receivers (or `/proc/lgtv-driver/hdmi_status/hdmi.p<n>` on Realtek
boards) are not numbered as the inputs are, and each keeps its link whichever
input is on screen. configd holds the board's wiring as
`inputMap.videoInputMapIndexInfo0`, an `assignment` of `hdmi1` to `hdmi4` to a
receiver number, or `none` for an input the board does not have. An input's
signal is read from its own receiver only. Where configd has no map, the base
table is used, HDMI 1 to 4 on receivers 3, 2, 1, and 0, as every board measured
is wired: a C4 and a CX by their table, a B8 with HDMI 2 on receiver 2, and a
C9, which has no map, with HDMI 2 on receiver 2 and HDMI 4 on receiver 0.

The format and HDR metadata of the source on screen come from
`com.webos.service.videooutput/getStatus`, in the `videoInfo` of the connected
sink: `hdrType`, the colorimetry, `pixelEncoding`, and for HDR10 the CTA-861
static metadata in `HDMIHDRInfo`. Its mastering maximum, MaxCLL, and MaxFALL are in cd/m², and its
mastering minimum in units of 0.0001 cd/m²; a MaxCLL or MaxFALL of 0 means the
source gave none.
`hdrType` snake-cases to `dolby_ll`, named `dolby_vision_low_latency`, when the
source does the Dolby Vision mapping (player-led) and sends a BT.2020 signal,
and to `dolby_vision` when the TV maps it from a BT.709 RGB 4:4:4 carrier. The
picture settings' `dynamicRange` is `dolbyHdr` in both. Its `ALLM` suffix, like
`isAllm` in the receiver's status file, is the source asking for low-latency
processing in any format, and is independent of either.
The dashboard's badge beside the resolution shows the HDR type, with "Low
latency" after it on that suffix, and falls back to the picture settings'
dynamic range while the TV reports no format, as in standby.
The names of the dynamic range, the HDR type, the EOTF, the colorimetry, and
the pixel encoding come from `server/lib/names.js`.

The Audio tabs' `/api/audio` snapshot in `lib/audio.js` separates source-facing HDMI
EDID, receiver formats from `arccontroller/getARCState`, local playback
declarations, and live audio-driver readings. The EDID parser checks block
checksums and uses telemetry's input map. `getARCEDIDInfo.eARC` is not treated
as negotiation evidence. `?with=settings` adds LG's sound and HDMI setting rows, so
each dashboard reads one endpoint. Reads run only while an Audio tab is open;
there is no audio-capability background subscription.

The optional DTS override wraps one of two separately installed, pinned
packages: the lg-g5-dts HDMI helper, or the native-app forwarder on the
OLED83G54LW. Glasshouse checks the exact model, firmware and kernel and the
pinned runtime-file hashes before enabling. For lg-g5-dts it also checks the
manifest and boot-hook hash; the native `control.py` checks its own manifest
and boot image. Both retain their own kernel instruction guards.
Disable calls the helper's complete restoration. The UI distinguishes the
enabled preference, running supervisor and active kernel route. A failed or
unknown state is not reported as successful forwarding.
The audio output in the stats is named from the `soundOutput` of
`com.webos.service.audio/master/getVolume`, which uses the sound settings'
keys, or `tv_speaker_bt_surround` for `tv_speaker_bluetooth` when the
Bluetooth mode is `surroundMode`. Only a TV without that service is named
from the `scenario` of `com.webos.audio/getSoundOut`: the scenario is
`tv_speaker_ext` on TV Speaker + Optical, and getSoundOut fails outright on
TV Speaker + Bluetooth with nothing paired.

Whether the volume can be set, only stepped, or not changed at all where the
sound goes comes from the same service's `adjustVolume`,
`externalDeviceControl` and `volumeSyncable`. Those are not always right: an
OLED65G5WUA (webOS 10) on optical showed a level of 10 that no change moved.
So when the TV refuses a volume or mute change with "Current Scenario doesn't
support", the volume counts as not changeable until the sound goes elsewhere.

The stats give the TV's local addresses: IPv4 as `address`, and IPv6 as
`address6`, a unique local address (fc00::/7) on the same interface. A global
IPv6 address changes with the ISP's prefix and a link-local one names only the
link, so neither is given. Where the interface has two unique local addresses,
the EUI-64 one (`ff:fe` in the middle of the interface identifier) is given,
as the other is a temporary address, which rotates.

The TV's DNS name, `hostname`, is a reverse lookup of `address6`, or of
`address` where `address6` has no name: a network with an IPv6 local address
was given one on purpose. Each is looked up in the background and never on a
request: the stats carry the cached answer, and the first after a start or an
address change has none. A name, no name, an error, and no answer within 3
seconds are all cached for an hour, so a network without a reverse zone is not
asked on every scrape. The two addresses are cached apart, each on its own
hour. `dns.reverse` has no timeout of its own, so a later answer is dropped.

webOS 3.9 has no temperature source at all: `/proc/lg/pm/temperature` is absent,
nothing under `/proc/lg` or `/sys` is named for temperature, `/sys/class/thermal` is
empty, there is no `hwmon`, and `systemproperty` rejects every temperature key. The
server reports this as `capabilities.thermal: false` so the dashboard can distinguish
it from the ~80s post-boot window where the file exists but reads 0.

### CPU use: /proc/stat per core, not LG's load line

LG hot-plugs CPU cores (`/proc/lg/pm/mp_enable`), so the aggregate `cpu` line in
`/proc/stat` can go *backwards* between samples: the idle figure has been seen
dropping from 324186 to 228324 across two reads seconds apart. The per-core
lines are used instead, comparing only cores present in both samples whose
counters both advanced.

The `load:` line in `/proc/lg/pm/status` and `current_load` are instant readings
against the cores and clock that are up. On a C2 the line read 34% beside 6%
measured over the same seconds, and Home Assistant, sampling it once a minute
in standby, showed 6-64% for a TV doing little. So `load` is the busy share of
the whole processor since the previous reading (at least 5 s), with offline
cores counted as idle; `cores` is each online core's own share. LG's figures
are used only where `/proc/stat` gives nothing.

## OLED panel counters, and their units

The panel timers do not share a unit, which is the single easiest thing to get
wrong here. Furthermore, webOS 9 and later (e.g. a C2 updated to 9.2) moved several counters
to a dedicated service and changed filesystem file paths:

| Value | Older webOS (B8, 4.x–8.x) | Modern webOS (C2, 9.x / 22+) | Unit |
| :--- | :--- | :--- | :--- |
| **Panel usage time** | `com.webos.service.tv.systemproperty/getSystemProperties` (`panelUsageTime`) | `com.webos.service.panelcontroller/getPanelUsageTime` (`panelUsageTime`) | 10-minute units — divide by 6 for hours |
| **Last compensation** | `lastCompensationTimestamp` (Luna) | `/mnt/lg/cmn_data/pnwash/autoOffRsLastTime` | 10-minute units (Luna) / whole hours (fs) |
| **Off-RS hours (fs)** | `/mnt/lg/cmn_data/pnwash/autoOffRsTime` | `/mnt/lg/cmn_data/pnwash/autoOffRsLastTime` | whole panel **hours** |
| **Refresher hours (fs)**| `/mnt/lg/cmn_data/pnwash/autoPnwashTime` | `/mnt/lg/cmn_data/pnwash/autoJbLastTime` | whole panel **hours** |
| **Off-RS interval** | `/mnt/lg/cmn_data/pnwash/autoOffRsIntervalHomeMode` (`24`) | `/mnt/lg/cmn_data/pnwash/autoOffRsInterval` (`4`) | 10-min units (older) / whole hours (newer) |
| **Refresher cadence** | Constant (2,000h) | `/mnt/lg/cmn_data/pnwash/autoJbInterval` (`2000 ok`) | whole panel **hours** |
| **Off-RS completed cycles** | &mdash; | `/mnt/lg/cmn_data/pnwash/completedOffRsCount` | integer count |
| **JB refresher cycles** | &mdash; | `/mnt/lg/cmn_data/pnwash/completedJbCount` | integer count |
| **Compensation failures** | &mdash; | `/mnt/lg/cmn_data/pnwash/failAlertCount` | integer count |
| **GSR stress events** | &mdash; | `com.webos.service.oledepl/getGlobalStressReduction` (`stressCount`) | integer count |
| **Panel silicon info** | &mdash; | `com.webos.service.panelcontroller/getOledCellInfo` / `getOledTconInfo` | Cell ID & TCON FPGA FW |

On older TVs, the interval file reading `24` means four hours, matching LG's documented
cumulative-viewing cycle — not twenty-four. It is expressed in the same 10-minute units as
the Luna counters it gets compared against, while `autoOffRsTime` alongside it is in
hours. Confirmed on a live TV: `autoOffRsTime` 3426 against a `panelUsageTime`
of 20576 (÷6 = 3429).

On webOS 9+ TVs, `autoOffRsInterval` is expressed directly in whole hours (`4`),
`autoJbInterval` reports `2000 ok`, and `panelcontroller/getPanelUsageTime` provides
the live usage counter in 10-minute units. Confirmed on an LG C2: `autoOffRsLastTime` 4767
against a `panelUsageTime` of 28614 (÷6 = 4769).

## Panel detection

Panel-lifecycle features are gated on panel type, detected once via
`/var/luna/preferences/paneltype_oled`, the model name (`OLED...`, or one of the OLED lines
whose model numbers lack the prefix: Flex and Objet Posé `LX`, Easel `ART9x`), or pnwash
filesystem records. The pnwash check also runs when the model name is known, so an unlisted
OLED without the prefix is still found. `panelUsageTime` is not a signal: LCD TVs report it too,
and `panelcontroller/getOledCellInfo` can return all zeros (`00/00/0/00`). On an LCD/QNED TV they are
omitted from the dashboard and withheld from MQTT discovery, with retained discovery configs
cleared so they do not linger in Home Assistant as orphans. Reporting `0 hours` or a dummy cell would read as a real
measurement.

## Deploying over ssh

Two things bite when moving off telnet, both because an inline `ssh` command
becomes the remote shell's own `argv`:

- **`pkill -f tvweb.js` kills the shell running it.** Its command line contains
  that path, so it matches itself. The bracket trick does not save you either,
  since the path appears again in the start command. Hence `tvwebctl`: inside a
  script file the shell's argv is just the script.
- **`setsid ... &` does not detach.** The child inherits the ssh session's stdin
  and dies when the connection closes — the server starts, publishes discovery,
  then vanishes. `start-stop-daemon -b -m` survives.

Where the TV has systemd, `tvwebctl start`, `restart`, `update` and `rollback`
run again under `systemd-run --scope`, so the server and its watchdog are in a
scope of their own. Otherwise they are in the cgroup of whatever started them,
and an LG service's restart kills its whole cgroup: on a 50NANO756PR
(webOS 6) the Homebrew Channel's start-up, and with it Glasshouse, its SSH and
telnet, ran in `webapp-mgr.service`, which some settings changes restarted
(#1355); on a C2 (webOS 9.2.2) they ran in `ls-hubd.service`. A scope is made
first with `/bin/true`, so where none can be made the action runs where it is,
once. The Homebrew Channel's own SSH and telnet stay where they are.

`rsync` ships with the Homebrew Channel but is broken on-device: it cannot load
`libcrypto.so.1.1`. Use `scp`, which works over the sftp subsystem.

## Upgrading in place

Five things decide how `tvwebctl update` works.

**The HTTP client is probed, not assumed.** Node 0.12's `https` has no CA bundle
worth trusting, so the download goes through curl or wget. The stock
`/usr/bin/curl` reaches GitHub on both TVs tested — 7.53.1 against OpenSSL
1.0.2p on webOS 4.4.3, 7.82.0 against OpenSSL 3.0.9 on webOS 9.2.2 — but that is
not something to assume of other firmware, and a client the owner installed can
be anywhere. Installed clients are tried before the stock one, each against the
real release endpoint until one returns usable JSON. A client that does that has
proved everything that matters. Certificate verification is never disabled: what
comes back runs as root on the next restart. If verification fails, the download
fails immediately and is not passed to subsequent clients, preventing fallbacks
to BusyBox `wget` implementations that bypass TLS certificate checks. BusyBox's
`wget` is not used for https at all: 1.24.1 on webOS 4.4.3 takes a self-signed
certificate, and a broken handshake (curl's 35) would otherwise lead to it. GNU's
is, told by `wget --version`.
A curl that fails verification is tried once more with `--cacert
lib/ca-roots.pem` in place of the TV's own list: ISRG Root X1 and the two
USERTrust roots, which GitHub's hosts chain to. The API and `github.com` chain
to USERTrust, release files on `release-assets.githubusercontent.com` to ISRG
Root X1, which a 65SM8600 on webOS 4.9.5 did not have: its update check worked
and every download failed with error 60
([#1595](https://github.com/rorygallagher2024/glasshouse/issues/1595)). Still
verified, only against roots that ship with Glasshouse; any other host fails the
retry as before.

**The directory is updated in place, not swapped.** `/var/lib/tvweb` holds more
than code — `config.json`, `adblock_hosts`, `adblock_custom.json`, the staged screen saver the boot hook
bind-mounts, `services_stopped` — and a wholesale swap has to carry every one of
them across or silently lose it. Replacing only the files the release ships
cannot lose state it never touches.

**Every file is renamed into place, never written over.** Busybox ash reads a
script as it executes, so overwriting `tvwebctl` corrupts the watchdog loop
already running out of it. A rename leaves that process on the old inode.

**The tarball is inflated by node, not by tar.** `zlib` is certainly present and
busybox's gzip support is not, and an inflate failure is how a truncated download
is caught — cheaper than trusting a content length. The unpacked `tvweb.js` then
has to declare the version that was asked for before anything is replaced.

**A client that cannot answer is not the same as a request that is refused.**
Treating every non-zero exit as "try the next client" reported a 404 from a
repository with no releases as `no HTTP client on this TV could reach GitHub -
install a current curl`, which would send someone off installing software they
already have. Both clients name the status on stderr (`server returned error:
HTTP/1.1 404`, `ERROR 404:`, `returned error: 404`) and both keep an exit code
for it — curl 22, wget 8 — so an HTTP answer of any kind ends the probe: the
transport has proved itself and only the request is wrong. The 403 wording stays
hedged, since a proxy or a captive portal returns that as readily as a spent
rate limit.

The upgrade runs in the server itself, with `tvwebctl update` invoking
`node tvweb.js --update` as a one-shot. One implementation serves the dashboard,
Home Assistant and the shell, and the shell path still works with the dashboard
switched off or the server not running. `--update` exits 3 when there is nothing
newer, which `tvwebctl` reads as "no restart needed" rather than as a failure.

## Fonts

The dashboard bundles [Outfit](https://github.com/Outfitio/Outfit-Fonts) and
[Manrope](https://github.com/sharanda/manrope) as variable fonts, both under the
SIL Open Font License, served by the TV so the page needs no internet access.
Licence texts ship alongside them in `server/assets/fonts/`.

---

## Consent flags are rebuilt from LG's agreement documents at boot

`/var/luna/preferences/eula` is a mirror. `com.webos.settingsservice` holds the
values under the `eulaStatus` key and regenerates the file, and its `eula.md5`
sidecar, at boot - so editing the file directly reverts. Flipping
`thirdPartySharingAllowed` in the file survived inspection, the dashboard and 75
seconds of runtime, then came back byte-identical after a reboot (md5
`85aca988...`, mtime set during boot).

Writing through the service works, but the flag alone does not survive a boot.

`eulaStatus` is derived from a second record: `eulaInfoNetwork`, LG's agreement
documents with an accepted flag on each. At boot the firmware rebuilds every
mapped flag from the accepted documents, so a flag written on its own is
overwritten by whatever its agreement still says. Reported on a C8 (webOS 4.4.0)
in [#61](https://github.com/rorygallagher2024/glasshouse/issues/61).

**webOS 2 has no agreement documents.** It keeps `eulaStatus`, but
`getSystemSettings` for `eulaInfoNetwork` answers "There is no matched result
from DB". On that answer only, the flag is written on its own with the rest of
`eulaStatus` as it was; on a 49UF850V (webOS 2.2.3) all seven flags stayed as
written across a reboot.

**Both firmwares rebuild.** An earlier note here said a B8 on 4.4.3 did not, on
the strength of `cookiesAllowed` surviving a reboot. That flag is absent from
`eulaMappingList`, so the rebuild never touches it - the one flag that was
exempt, generalised to all of them. Measured properly on the same B8:

| Write | After a reboot |
| :--- | :--- |
| `thirdPartySharingAllowed` false, document left accepted | back to `true` |
| the same flag through the panel, withdrawing `S_ADG` | still `false` |

So a write has to move both records. Switching a flag on accepts the documents
it needs; switching it off withdraws those no remaining flag requires, and any
flag resting on one goes off with it. A document needed by a flag that cannot
be switched off is never withdrawn, which is what keeps Terms of Use in place.

Several flags share one document, so they can only be switched off together.
The panel names them before they are clicked.

`eulaInfoNetwork` also carries the document titles - `S_ADG` is the "Viewing
Information Agreement" - and is the only place on the TV that names them. The
file that caches it does not exist on webOS 9, so it is read from the service.

Two quirks. `getSystemSettings` answers for `eulaStatus` only when no `category`
is given - `general`, `option` and the rest return "There is no matched result
from DB". And the setter takes the whole `eulaStatus` object, so changing one
flag is a read-modify-write.

A flag that sticks still only records what the TV stored. It does not prove LG
honours it, and the value may be mirrored against the account server-side.

`returnValue: true` is the service accepting the call, not evidence it stored
anything - writing the file directly looks exactly as successful. Every write
from the panel is read back before it reports success, so a TV where the
setter is a no-op says so rather than showing a toggle that has not moved.

Which flags exist varies: a B8 on 4.4.3 has 21, a C2 on 9.2.2 has 23, including
`marketingOnAllowed`, `shoppingOnAllowed` and `takeOnAllowed`, and no
`allAllowed`. `eulaMappingList` differs too - `additional1Allowed` is in a group
on 4.4.3 and in none on 4.4.0. Nothing about the TV is hardcoded for that
reason: the mapping decides which flags the panel will write, and a TV that
publishes no mapping gets no toggles on undescribed flags at all.

## luna-send prints nothing without a tty

Over a non-interactive ssh command it returns an empty string and exit 0, which
reads as a call that succeeded silently. What matters is its standard input: at
end of file before the reply comes (`ssh -n`, `echo |`) it prints nothing, and
held open it answers (a G3, webOS 9.2.2). Use `ssh -tt`, or
`sleep 5 | luna-send ...`. Calls made by `tvweb.js`
on the TV itself are unaffected - this bites when testing by hand, and it is an
easy way to convince yourself a change worked when nothing ran.

## Shortcut button mapping is owned by LG's servers

Researched and built, then dropped before shipping: it cannot be made to work
from a cold boot. Kept here because the constraints are expensive to rediscover
and none of them are visible from the outside.

**Why it was dropped.** Every route needs the compositor to read a changed key
filter, and the only hook available runs too late. `startup.sh` invokes
`run-parts /var/lib/webosbrew/init.d` from the Homebrew Channel service, well
after `surface-manager` has started and read the stock file - measured on a C2,
the compositor was serving windows at 15s uptime and the hook ran at 35s. A
bind-mount applied then does nothing until the compositor restarts, and
restarting it mid-boot tears down the UI and fires a burst of system
notifications. So the choice is a disruptive restart on every boot, or buttons
that stay stock until something else restarts the compositor. Neither is worth
having.


The remote's streaming buttons (Netflix, Prime Video, Disney+ …) resolve through
`mapping_info` in the settings service, `category: "other"`, which
`/usr/lib/qml/KeyFilters/appLaunch.js` reads at compositor start. Writing it
works and persists, so it looks like the place to remap a button - but
`cb_getHotkeyInfo()` treats LG's cloud response as authoritative: it overwrites
the in-memory table and then writes that back over the settings key. Measured on
a C2 (webOS 9), a `rakutentv` remap read back correctly and then returned to the
stock `ui30` after a compositor restart, the payload shrinking 8319 to 7248
bytes as LG pushed its own list.

Two further details from that file:

* The subscription at `appLaunch.js:615` is registered *without*
  `"subscribe": true`, so even an unclobbered value is read only at compositor
  start. Any mapping change needs a `surface-manager` restart regardless.
* `isActive` on each entry marks the buttons the model and its remote actually
  have, which is the per-model list to offer and needs no hardcoded table. The
  button-to-key-constant pairs come out of `getPowerOnReason()` in the same
  file, so both follow the firmware rather than this repository.

The remap therefore catches the key earlier: `systemUi.js` runs before
`appLaunch.js`, so a `case WebOS.Key_webOS_<Name>:` added to
`handleSystemKeys()` that returns `KeyPolicy.Accepted` launches the chosen app
and the CP-hotkey handler never sees the press. `shortcut-key.sh` bind-mounts a
patched copy, rebuilt each time from a pristine original so cases cannot
compound, and refuses to mount anything `node --check` rejects - a key filter
that does not parse takes the compositor down with it. The mount does not
survive a reboot, so a power cycle is always the way back; the boot hook
re-applies it, before the compositor starts where it can, which saves a restart.

Two traps when working on it: validate the staged copy under a name ending
`.js`, since `node --check` refuses an unknown extension like `.tmp` and the
check then fails every time; and `/var/log/messages` timestamps are UTC while
`date` is local, which makes a fresh button press look an hour stale.

### webOS 4 differs in five ways, all of them load-bearing

Verified on an OLED65B8SLC. The feature works there, but nothing about it can be
assumed from the webOS 9 shape:

| | webOS 9 (C2) | webOS 4 (B8) |
| :--- | :--- | :--- |
| Key filters | `/usr/lib/qml/KeyFilters` | `/usr/lib/qt5/qml/KeyFilters` |
| Button named by | `powerOnReason = "netflix"` | `appId = "netflix"` |
| Button list | `mapping_info`, filtered on `isActive` | absent — settings returns "no matched result from DB" |
| Init | systemd, `systemctl restart --no-block` | upstart, `initctl restart` |
| `node --check` | present | absent (node 0.12) |

The missing `mapping_info` means there is no way to know which buttons the
remote physically has, so the list falls back to every button the firmware can
launch — three on the B8, one of them `ivi`, which a UK remote does not carry.
Assigning a button that is not there simply never fires, so the fallback is
offered with that said plainly rather than withheld.

Without `--check`, the staged file is validated by compiling it instead:
`new Function(src)` raises on a syntax error and never runs the body, which
matters because the body expects QML globals that do not exist in node.

The insertion point is the top of the `switch (key)` in `handleSystemKeys`,
not above a named case. On webOS 4 several stock cases are a fall-through group
— `Qt.Key_Super_L` and `Qt.Key_Menu` fall into `WebOS.Key_webOS_Recent` — and a
case placed inside one would capture the Home and Menu keys with it. The top of
the switch belongs to no group, and a case ending in `return` cannot be fallen
into.

## tvpower reboot does not reboot

`luna://com.webos.service.tvpower/power/reboot` accepts the request, validates
its parameters (omitting `reason` returns `errorCode -7`) and reports success -
but the kernel never restarts. Measured on an OLED65B8SLC running webOS 4.4.3:

| | uptime |
| :--- | :--- |
| before the call | 12810s |
| after (set was off the network ~65s) | 12871s |

It behaves like a standby transition. `/sbin/reboot` performs a real restart:
uptime reset to 60s, with services and the webosbrew boot hook all returning
cleanly. The reboot control therefore uses the kernel path, replying to the
client first because the process is about to go down with the system.

## Why the TV powered on

`com.webos.service.tvpower/power/getPowerOnReason` answers why the TV last
powered on, such as `remoteKey`, `wakeOnWiFi`, `alwaysOn`, or
`rebootByOnRegular`, and `power/getPowerOnTime` answers `uptime`, since boot,
and `ontime`, since the TV last powered on and 0 in standby, as strings of
seconds. Glasshouse reads both at start, logs
`power: on by rebootByOnRegular, up 12 s`, and reads them again after each power
transition, never for a request. `/api/stats` gives them under `powerState` as
`onReason` and `onTime`, null on a TV without the methods, with the times moved
on by the time since the read. Transitions come from the power-state
subscription, which runs whether or not MQTT is on; the MQTT bridge shares it.

Each change of the raw power state is logged, as in
`power: Active -> Active Standby`. A transition to on waits for the reason read
after it and ends `on by remoteKey`; any other is logged before the read.
tvpower has no method for the reason for a power-off, and its line for it is in
`/var/log/messages`, on tmpfs, so after each line the [syslog
forwarder](#forwarding-the-logs-to-syslog) polls at once rather than at its next
5-second tick, which a C4 (webOS 9.2) powering off beat. The kernel log keeps
its 30-second schedule.

The System info view counts the power-ons by reason, in
`/var/lib/tvweb/power-ons.json`. tvpower gives only the last reason, and
Glasshouse reads it again at every start, so a power-on is known by the start
of the TV (`tvStartId` in `lib/util.js`) and the second after boot it came on
(`uptime - ontime`); a reading within 10 seconds of the last in the same start
is the same power-on. A start is known by `/proc/sys/kernel/random/boot_id` and
a random id in `/var/run/tvweb.start`, which is in memory and goes with the
power: a 55NANO756PR (webOS 6.5.3) resumes from a saved image with the same
boot ID every time. The palmbus guard tells starts apart the same way. An `ontime` of 0 is standby and counts nothing. When
there is no file, the counts start from Glasshouse's log (`tvweb.log.1`, then
`tvweb.log`): each transition line ending `on by`, and each start line just
after a boot (up 300 s or less); a start later than that is Glasshouse
restarting. The power-on in progress is then the log's last, and not counted
again. The first counted time is kept as `since`, unless the clock had not yet
been set (before 2024).

## The thermal sensor lags boot

`/proc/lg/pm/temperature` reads a literal `0` for roughly the first 80 seconds
after a restart - valid at 83s uptime on the test set, still `0` at 73s. That
is not a measurement, so it is reported as `null`, kept out of the history ring
buffer, and shown as a dash. Publishing it would put a false 0&deg;C spike into
Home Assistant's history on every reboot.

## Remote control keys and the Home launcher across webOS versions

The D-pad and navigation keys (`up: 103`, `down: 108`, `left: 105`, `right: 106`, `ok: 28`, `back: 412`) operate uniformly through `luna://com.webos.service.networkinput/test/sendKeyCode`, but the Home button has two fundamentally different architectures across webOS generations:

* **Modern webOS (webOS 6+, 2021+)**: The home screen was redesigned as a standalone full-screen application (`com.webos.app.home`). It does not respond to standard remote evdev key codes, but launches reliably via `com.webos.applicationManager/launch` with `{ id: 'com.webos.app.home' }`.
* **Legacy webOS (webOS 3–5, 2016–2020)**: `com.webos.app.home` does not exist as an installed application (returning `{ errorCode: -101, errorText: "not exist" }`). Instead, the Home launcher is an integrated system UI overlay ribbon (`superRibbon` inside Qt `surface-manager`).

### Why sendSpecialKey fails silently on webOS 3–5

Calling `com.webos.service.networkinput/sendSpecialKey` with `{"key": "HOME"}` returns `{ returnValue: true }`, but fails to bring up the Home launcher on screen.

In Qt's `KeyFilters/systemUi.js`, `Qt.Key_Super_L` (Linux keycode 125, `KEY_LEFTMETA`) implements a long-press discriminator:

```javascript
if (key === Qt.Key_Super_L) {
    if (pressed) {
        if (autoRepeat) return KeyPolicy.Accepted;
        global.prepareToGoHome();
        if (!longPressTimer.isRunning(key))
            longPressTimer.set(key, 1000, global.gotoRecents);
    } else {
        if (longPressTimer.isRunning(key)) {
            global.goHome();
            longPressTimer.cancel();
        }
    }
}
```

On key release, `global.goHome()` is called **only if** `longPressTimer.isRunning(key)` is true. `network-input-service`'s internal `UInputWriter::sendKeyPress` sends key press and key release back-to-back with 0ms delay. When both evdev events arrive in the same event tick, Qt processes them before the timer is active, so `goHome()` is never triggered.

### The dual-strategy solution

The server attempts to launch `com.webos.app.home` first. If that succeeds (webOS 6+), it returns immediately. If the launch returns `returnValue: false`, it falls back to direct event injection using `injectKey(125, cb, 100)`.

The 100ms hold duration between key-down and key-up gives Qt's event loop sufficient time to arm `longPressTimer`, ensuring `global.goHome()` fires on release (`LSM NL_HOME_SHOWN`) and toggles the native Home launcher ribbon on webOS 3–5.

### Key presses go ahead of telemetry

Remote keys forwarded over MQTT, the arrows, OK, Back and Home, jump the queue
of luna-send calls. Telemetry makes about a dozen calls per collection, and a
key press arriving during one used to wait behind them. A key now goes ahead of
every call waiting, may run beside the usual two, and keeps the gap between
child starts. Keys run one at a time, since two `sendKeyCode` calls running
together can finish out of order. A key schedules no telemetry read of its own;
an app it opens reaches Home Assistant through the foreground-app subscription.
Each key's wait and run time is logged at debug level.

### Pointer input for API clients

`POST /api/pointer` accepts relative pointer events under the usual API token
and control switch. `move` is an array of up to 120 `{dx, dy}` objects, with an
optional boolean `down` for dragging; `click`, `down` and `up` are booleans, and
`scroll` is one `{dx, dy}` object. All deltas are integers between -10000 and
10000. The whole request is checked before any event is sent. A successful reply
is `{ "ok": true, "count": N }`. `/api/caps` exposes `pointer: true` where the
TV registers LG's network-input service.

`lib/pointer.js` opens the socket returned by
`com.webos.service.networkinput/getPointerInputSocket` on the first event and
reuses it. Modern TVs return a Unix socket, where each LG text command has a
32-bit big-endian length prefix. Older implementations may return a WebSocket
address instead; those commands go one per masked text frame. The socket is
closed on a write error and on server shutdown.

The dashboard uses the same address as a WebSocket, sending the same JSON
objects without waiting for HTTP responses between batches. The upgrade uses
the API token, `allowControl` and same-origin check. POST remains for other
clients and as the browser's fallback. `pointer.enabled` (true by default) gates
both forms; it, `pointer.transport` and `pointer.updatesPerSecond` are set
under **Server → Advanced**. The rate controls the dashboard's batching only;
the server does not throttle API clients. A dashboard WebSocket exists only
while Pointer is open, and the last client closing drops the LG socket too
(POST keeps it open for 5 seconds idle).

### Where the dashboard's keyboard box types

`sendText` with the box's whole content in `full` chooses a route per call
(`chooseTypingRoute` in `controls.js`, the adapters in `typing.js`); without
`full`, as Home Assistant and older dashboards call it, it is always LG's input
method. The routes type only what changed (`text` and `replace`), so `full` is
the dashboard's way of asking for a route; its content is not read. The choice is held for 2 s, and dropped after a failure or an Enter.

1. LG's input method, when LG's keyboard window is up (webOS 6+) or
   `ime/registerRemoteKeyboard` answers `currentWidget.focus` true. That call
   is made with the subscription in the payload and `-n 1`, so `luna-send`
   leaves with the first answer and nothing stays registered. Also the route
   when the foreground app cannot be read.
2. A web app's page: the page on 127.0.0.1:9998 whose address holds the app id,
   `https://www.youtube.com/tv` for `youtube.leanback.v4`, or the only page when
   `getAppInfo` says the app is a web app. The server speaks a minimal
   WebSocket (masked client frames, 16-bit lengths) to the page and sends
   `Input.dispatchKeyEvent` one command at a time, waiting for each answer
   (3 s without one fails). Backspace is `rawKeyDown`/`keyUp` with key code 8,
   a character a `keyDown` with its text, Enter code 13. `devtools.js` closes
   the port to the network only, so loopback keeps working; with Developer Mode
   off nothing listens. A web app is then sent nothing, nor an app whose
   `getAppInfo` `main` is `cobalt` (YouTube, a native app on a C2 with webOS
   9.2.2): it took none of the key presses below. The answer has `method: 'none'`,
   and the dashboard shows its note rather than an error on each key.
3. Key presses on `networkinput/test/sendKeyCode`, for native apps: lowercase
   letters, digits and unshifted symbols, 50 at a time, Enter as OK.

The answer is `{ ok, error, method, sent }`. `sent` is there for routes that go
one key at a time (the page and key presses), and tells the dashboard to empty
its box on a failure, since what the TV received is unknown.

The box cannot read a custom field's content, so it tracks only what it has
sent. Backspace in an empty box is stopped in the page (`kbIgnoreBackspaceInEmptyBox`
in `assets/ui/controls.js`) and sends nothing, as a Backspace on YouTube's empty
search acts as Back. Deleting the last character still goes out, as `replace` 1
with an empty `text`, because the box is not empty when the key goes down. The
dashboard notes "Typing as key presses; lowercase only." when the key-press route
was used.

## Remote keys through the compositor's filter chain

The compositor, `surface-manager`, does not act on remote keys itself. It reads
the configd key `com.webos.surfacemanager.keyFilters`, an ordered list of
`{ file, handler }` pairs, loads each file into a JavaScript shell that holds
the compositor's objects by name (`applicationManager`, `settingsService`,
`volume`, the views) and calls the handlers in order for every key with
`(key, pressed, autoRepeat)`. A handler returns `KeyPolicy.NextPolicy` to let
the next one see the key, `Accepted` to consume it, or `NotAccepted` to pass it
to the app in front. LG's handlers are in `/usr/lib/qt5/qml/KeyFilters/`: a CX
(webOS 5.6) has 14 entries across `systemUi.js` and `appLaunch.js`, a C5
(webOS 10.3) 21 across four files. The Netflix and Prime Video buttons, Guide,
Input, TV, the color keys and Home are all cases in those files, each ending
in `applicationManager.launch` or a view call.

The compositor subscribes to the key. On a change it destroys every loaded
filter, reloads the files from disk and builds the chain again
(`StarfishKeyFilter.qml`, `onKeyFiltersChanged`), so a new list takes effect at
once with nothing restarted. configd keeps a set value across reboots, as it
does for the preload list.

`remotekeys.js` uses that, but writes the chain as little as it can, because
a reload is not free: it runs every LG filter's `init()` again, and with the
TV in Game mode that opens the Game Dashboard (`com.webos.app.quicksettings`,
logged as `NL_GAMEDASHBOARD_ENTERED` with `"entered_by":"HotKey"`) on every
write. So the filter, `remotekeys-filter.js` in `/var/lib/tvweb/`, is the same
file whatever is mapped, and it is put first in the chain once, when the first
key is set. The mappings go in a configd value of Glasshouse's own,
`glasshouse.remoteKeys` (`{ "keys": { "blue": "com.webos.app.hdmi2" } }`, an
empty string for nothing), which the filter subscribes to in `init()` with
`lunaCall.subscribe`, as LG's filters do; a change reaches it within a second,
with no reload. configd keeps the value across reboots, so the mappings work
before the server has started. The Apps tab's copy is kept in
`/var/lib/tvweb/remotekeys.json`.

A key it names is consumed on press and release, the press opening what was
chosen with `applicationManager.launch(id, "{}")` or nothing; every other key
returns `NextPolicy`. A key set to a media control holds `media:` and the
control's name (`media:pause`) in place of an app id, and its press sends the
control's Linux key code through `com.webos.service.networkinput/test/sendKeyCode`,
the same codes as the dashboard's media buttons (play 207, pause 119, stop 128,
rewind 168, fast forward 208, volume up 115, volume down 114, mute 113,
up 103, right 106, down 108, left 105). Volume and arrows repeat on hold.
Those keys go through the chain again, and the
filter names none of them, so they reach LG's filters and the app in front.
`media:playpause` holds no code of its own: it sends pause while the TV's own
player is playing and play for any other player state (paused, buffering, loaded,
stopped), from the `playState` of a `com.webos.media/getForegroundAppInfo`
subscription the filter opens only once a key is set to it, pressed or held. On
webOS 4 `com.webos.media` has no such call, and the filter hears no error, so
`com.webos.service.acb/getForegroundAppInfo` (`playStateNow`) is asked beside it
and the one that answers is followed. acb lists live TV and HDMI inputs as well,
always `playing`: neither counts as a player. Off a player the
state is empty; there the filter sends OK (KEY_ENTER) while an HDMI input
(`com.webos.app.hdmi1` to `hdmi4`, by `global.isForegroundApp`, or acb's
`external input` on webOS 4) is in front, so
the key reaches the device over HDMI-CEC (an Apple TV toggles play/pause on
Select), and play elsewhere, so it never selects a focused item on the home
screen or in a dialog. A dropped subscription (`returnValue` or `subscribed`
false, as when the service restarts) forgets the state and lets the next press
subscribe again, so a player last seen playing cannot send pause for ever.
A key set to an add-on holds `addon:` and the add-on's id (`addon:weather`), or
its id, a colon and one of the actions its `addon.json` declares
(`addon:weather:compact`). Its press launches `com.tvweb.addon.<id>` with
`{ "action": "<id>" }`, or `{}`, as `POST /api/addons/open` does. The server
leaves such a key out of the configd value while the add-on is not installed,
or the catalog has revoked it, so the key goes to LG's filters; it checks this
every 30 s with the other choices that come and go.
On webOS 11 the add-on's app goes into LG's own values: a streaming button's
entry in `mapping_info` has it as `app_id` and `{ "action": "<id>" }` as
`launch_param`, and the buttons the server answers (AI, Alexa, the color and
channel keys) are launched with the same parameters. Guide, Home Hub and Input
hold an app id alone, so they open the add-on without an action, as **?** does.
A key set to `action:powerOff` calls `com.webos.service.tvpower/power/powerOff`
with `reason: "remoteKey"` on release, once per press begun while the TV is on,
including with the panel blank or a screen saver. A press begun in standby
does not arm it, so waking with the key does not immediately switch the TV off
again. It sends no IR command;
an IR press reaching two TVs can still trigger both mappings.

What holding a key does is kept beside its press, in `holds` (`{ "netflix":
"com.webos.app.hdmi1" }`), with `holdCodes`, the Linux code of each such key.
The filter does nothing as one of these goes down. Its `genericTimer` runs the
hold after 600 ms; the release then ends what the hold began, which is when
Screen off and Power off act. Let go sooner, the press and its release are run
together on the way up. A key with no hold takes none of this path, so it acts
as it goes down, as before. LG's own holds are 1 s (Quick Access) to 5 s.

A Magic Remote times some buttons itself. Held, an MR22N's Guide sends List
(`KEY_LIST` in `lginput2`'s log, `Key_webOS_ProgramList`) and its Settings
`KEY_ADVANCE_SETTING` (`Qt.Key_Option`), with nothing of the button's own key,
so the timer above never starts. The filter takes the key each of these sends
(`heldSymbol` in `KEYS`) as the button's hold, unless that key has a press or
hold of its own. Input is given the same with `Qt.Key_Video`, the Home Hub key.

An MR21N sends the two the other way round: List pressed, Guide held. Its entry
in `remotes.json` says so (`swappedHolds`), and while it is the paired remote
the filter does Guide's press for List and its hold for Guide, at once. With the
press set and no hold, it keeps Guide from LG too, as the tab says None. The
Remote tab then leaves out the separate List / Guide key, unless it is set. The
filter is not told which remote a press came from, so a second remote used
beside it follows the paired one. A press that cannot have a hold beside it (a
screenshot, Home Assistant voice, Brightness, Volume) is not swapped, so it
takes the button held. The dashboard's Guide button sends List while the two are
swapped.

A short press of a key LG still has is pressed again for LG's filters, and this
filter lets that press and release through once (`glasshousePassCode`). Codes up
to 511 go through `networkinput/test/sendKeyCode`. It answers "invalid key" for
the streaming buttons' (Netflix is 1037), so for those the filter asks the
server (`POST /api/remotekeys/handback`, from the TV only, and only for a key
with a hold), which writes the key to the remote's own input device. The press
was already reported to Home Assistant, so the copy is not
(`wasHandedBack()`). Without the server a short press of such a key does
nothing, and the hold still works.

LG's files are never written. configd has no way to
delete a value, so **As LG has it** on every key leaves the filter in the
chain, passing every key on, and `tvwebctl restore-keys` takes it out, deletes
the file and leaves `glasshouse.remoteKeys` as an empty map.

With `numberPad` on in `remotekeys.json`, the filter gets four arrows and OK
in place of the five numbers' presses and holds. A settings backup reads and restores
the underlying presses and holds without changing the switch. Manual edits
to those five keys stay locked. The switch checks the five keys
against the assignments confirmed on the dashboard before taking over.

Only keys this TV's own filter files name are offered, found by searching them
for the symbol (`WebOS.Key_webOS_Disneyplus` is in a C5's `appLaunch.js` and
not a CX's), with the four colour keys offered together when any one of them
is named, since webOS 4's filters only match `WebOS.Key_webOS_Yellow` and
`WebOS.Key_webOS_Blue` and pass Red and Green straight to the foreground app.
The compositor's enum knows more names than a given remote sends,
and a case on an unknown symbol would never match. Home and Back are not
offered, since the dashboard's own Home screen changes rely on them; volume,
mute and power are handled by the microcontroller before any filter sees them,
so there is nothing to change. Channel up and down are offered where the filters
name `WebOS.Key_webOS_ChannelUp` and `ChannelDown` (appLaunch.js does on an
OLED48C56LB, webOS 10.3.0), or else where the TV's WebOS module
(`/usr/lib/qt5/qml/WebOS/Global/libwebosglobalplugin.so`) defines those names:
a B8 (webOS 4.4) has them there though its filters name no channel key. A key
that is set is accepted by the filter, so LG's channel change no longer happens
for it. On webOS 11 the filters do not carry
them, offering them through `lib/guidepatch` instead (see below).

The compositor reloads only on a change of the key's value: configd says
nothing to a subscriber when the same list is written again. When an update
changes the filter file, the entry is taken out and put back, two writes, the
only time the chain is written while a key is set.

A file with a syntax error costs only its own entry: the loader catches the
exception and logs it, and LG's filters still load. The filter's own console
and pmLog lines do not reach `/var/log/messages` on a CX, so what it did is
read from sam's launch lines (`NL_APP_LAUNCH_BEGIN` with the compositor as the
caller) and the app in front. On a CX (webOS 5.6) a key set to open an app
brought it to the front within two seconds of the press, a key set to nothing
launched nothing, and a key put back as LG has it left the chain as it was.

A key can also open LG's input switcher, `com.webos.app.quickinputpicker`,
offered as a choice of its own (`kind: "switcher"`) where `getAppInfo` finds
it. Launched with no parameters it shows the list the Input and ? buttons
open on a C5 (webOS 11.2.0), so every way a key opens an app opens it too.

### webOS 11: LG's own values

webOS 11 replaces the Qt compositor with a Weston one, and its key filters with
native libraries (`libappLaunch.so`, `libsystemUI.so`, `libpreProcess.so`)
named by `com.webos.surfacemanager.keyFiltersCpp`. `/usr/lib/qt5/qml/KeyFilters/`
is gone, so there is no JavaScript to put first; the old configd key is still
there, read by nothing. `remotekeys.js` takes this path where the KeyFilters
directory names no keys and configd has `keyFiltersCpp`.

LG's launch library reads what a key does from two values, and takes up a
change to either at once with nothing reloaded:

- **Streaming buttons and Apps**: the settings service's `other.mapping_info`,
  a list of `{ name: { app_id, launch_param, isActive } }` that LG's server
  sends. A button is offered where its entry is switched on. Opening an app
  writes `{ app_id, launch_param: null, isActive: true }`; **Nothing** writes
  LG's entry with `isActive: false`, and LG then shows a toast instead of
  opening an app.
- **Guide and Home Hub**: the configd values `com.webos.keyaction.tvGuide`
  and `com.webos.keyaction.inputHub`, written as `{ action: "launch", id }`,
  or `{ action: "ignore", accept: true }` for **Nothing**. On Live TV and the
  HDMI inputs LG's filter hands Guide to the input, which opens its own guide
  whatever the value says.
- **The ? button**: LG's custom button, `other.customShortPress` and
  `other.customLongPress`, written as `{ id, type: "app", params: {} }`. A type
  LG does not know opens Accessibility, so it has no **Nothing**.

These are LG's values, not Glasshouse's, so what each held before the first
change is kept in `/var/lib/tvweb/remotekeys-lg.json`, with what Glasshouse last
wrote over it, and **As LG has it** writes it back. A value found different from
both is one LG has sent since, and becomes the value to put back.

LG writes its own `mapping_info` back as the TV goes into standby and twice
more as it comes back on, from the copy the microcontroller keeps for
streaming buttons pressed while the TV is off. While a streaming button or the
? button is changed, the server subscribes to `mapping_info` and sets its
values again a second after any change; more than twelve such writes in a
minute are left to the next check, so it never takes turns with LG without
end. Not every write is announced: around one switch off and on LG wrote nine
times, five of them unannounced, the last a minute after the TV came on. So
each change of power state is also followed by checks at once and 3 s, 15 s,
1, 3 and 10 minutes after it, and the server checks at its start and every 30 minutes,
writing nothing while all is in place. After a wake from standby, though, a
list that reads as set is not always the one LG's launch library acts on: on a
C6 (webOS 11, 43.11.77) a Netflix button set to **Nothing** opened Netflix
after some hours off, with `mapping_info` still saying Nothing, until the
button was changed and changed back ([#1671](https://github.com/rorygallagher2024/glasshouse/issues/1671)).
So each check after a wake writes the list twice even where it reads as set:
the buttons Glasshouse holds with `launch_param` changed, then as they should
be. Both are changes, which the library takes up, and a button set to
**Nothing** stays off in both. The microcontroller's copy is not changed, so a streaming
button pressed to switch the TV on opens LG's app.
`tvwebctl restore-keys` writes LG's values back and deletes both files. The
other keys Glasshouse intercepts elsewhere (Input, Search, Info) are
not offered through these settings: their handling on webOS 11 ignores these values, as does that of
Home and **123**. Home Hub, the AI button and the ? button are offered only
there, and left out of the JavaScript filter, whose file is
unchanged.

The AI button reads no value either: `lginput2` hands it straight to LG's
voice assistant, `voiceconductor`, and holds the remote's input devices, so
nothing else can read its presses there. It logs every press, though, as
`NL_BUTTON_CLICK` with `"button_type":"KEY_VOICE"` in `/var/log/messages`. So
while the button is set, Remote keys switches `voiceconductor` off through
`lib/services.js`, as a hidden entry that the list of background services
leaves out and its toggle refuses: the unit is stopped and masked, the boot
hook stops it at each start, and it is stopped again if found running. The
server then follows the system log itself, polling its size every 200 ms and
reading only what was added (from the start where it is smaller or another
file), rather than through a `tail` child, which the watchdog's restart would
leave running. Each press opens what was chosen, once within half a second;
**Nothing** opens nothing. With the service running its voice screen, and its
terms while they are not accepted, opened over the app; with it off, the app
opened within a second of the press and nothing of LG's did.
`remotekeys-lg.json` records that Glasshouse switched the service off, so
**As LG has it** and `tvwebctl restore-keys` switch it back on.

The Alexa button goes from LG's filters to Amazon's adapter,
`amazon.alexa.adapter.plugin`, whether or not `voiceconductor` runs. The hub
starts the adapter on demand, so there is no unit to switch off; it shows
"Amazon Alexa is loading" a second after the press and opens
`amazon.alexa.view`, then Amazon's terms. While the button is set, the view is
blocked with `applicationManager/blockSystemApp` (`forceBlockSystemApp: false`,
as webOS 11 requires; a second block is answered "already blocked") and
released for **As LG has it**. Where the view has a launch point, sam refuses
that block with "exist in listLaunchPoint" (a C3 and a G5, webOS 11.2.0) and
takes it with `forceBlockSystemApp: true`, which takes the launch point away;
the release brings it back shown, so a launch point that was hidden is hidden
again with `updateLaunchPoint`. While the button is set, the press is answered
from the log as the AI button's is. The adapter's toast is not shortened by `closeToast`, so for
4 s from the press toasts are switched off with `notification/disable`, which
makes the service refuse new ones rather than queue them, and back on with
`enable`; any other toast in that time is refused too. `remotekeys-toasts-off`
in `/var/lib/tvweb` marks toasts off, and the server's start switches them back
on from it.

The channel rocker is handled by `/usr/lib/libpreProcess.so`'s first filter,
`handleKeyBlockByApp`, before any other: it takes every key the system profile's
`blockedKeys` lists, which LG's profile generator works out from its own feature
files and which an override file cannot add to (the generator logs `ignore
feature : blockedKeys`). Where the library is a build `lib/guidepatch.js` lists,
setting **Channel up** or **Channel down** writes
`/var/webos-profile/override/glasshouse_keys.json`, `{"tvwebBlocks":[402,403]}`
with the Linux codes of the keys set. The generator copies a value it does not
know into the profile as it is, and `debug/rescan` has the service read it
again; the server waits until `getProfiles` returns it. The library's copy
reads `tvwebBlocks` in place of `blockedKeys` (the name in its `getProfiles`
request and in its reading of the answer, both 11 characters), so it takes the
keys set. Where it takes one it called `createToast` for LG's "This button is
not available" notice at every event; that call goes to 336 bytes of code
written into the zeros after `.eh_frame`, still in the executable segment's
last page (`native/keyfilter-log/channel-keys.s`), which logs the event
through PmLog's `LSM` context as `NL_INPUT_KEYFILTER_USE`, one of the pairs
PmLogDaemon's whitelist sends to `/var/log/messages`:
`{"glasshouse_key":402,"ev":2}`, with `ev` 0 pressed, 1 released and 2
repeated. A held key repeats every 50 ms from half a second, and the code logs
the first repeat and every fourth after it, a line every 200 ms, the pace the
panel was seen to follow, counting them in a word past `.bss` (0x1a2c0), in
the page the loader zeroes after it, which nothing of the library uses. A 3 s
hold writes about 15 lines. The server follows the log as for the AI button,
and answers a press at once and each repeat logged with a step. `lginput2` also logs a press as
`NL_NON_LIST_BUTTON_CLICK`, but a held key only now and then, so that line is
not read. The filter asks for the profile once, as it loads, so a change of the
keys set restarts the compositor, as the other changes to LG's libraries do.

### webOS 11 remote keys in detail

What the [Remote](dashboard/remote.md#webos-11) page sums up, button by button:

* **Guide:** **Glasshouse IPTV guide** is offered on the Guide key alone, on TVs whose key handler Glasshouse knows how to change (an OLED48C31LA on firmware 44.00.92, an OLED65C35LA and an OLED65G33LA on 43.21.71, an OLED65C45LA on 43.21.96 and a C2 on 11.2.0-3704 so far). Setting it changes a few bytes of LG's `libappLaunch.so.1` in a copy mounted over it and restarts the TV's screen once, about 35 s, and again each time the TV starts. Where the TV's build is not known, it is not offered. Without it (or on a build that does not skip the input branch), LG hands the Guide key to the input before Glasshouse's setting is read, so on Live TV and the HDMI inputs it opens the input's own guide whatever the key is set to, while the setting applies on Home and in apps ([#1615](https://github.com/rorygallagher2024/glasshouse/issues/1615)). On the OLED65C35LA with Glasshouse Home's guide set, Guide on an HDMI input opens Glasshouse Home's guide too.
* **Input:** offered on the same TVs, with the same change to LG's library and the same restart of the screen. It can open an app, an HDMI input, Live TV or the input bar, or stay as LG has it; it cannot do nothing, take a media key or an action, or open an app whose id is longer than 30 characters.
* **Screen off:** on Home Hub, AI, Alexa and the streaming buttons whose press the TV's log has been seen to name: Netflix, Prime Video, Disney+, LG Channels, YouTube, Rakuten TV, Globoplay, Stan, Ivi, Okko, LG Shop, Premier and VK Video. A streaming button shows LG's "This function is not supported" notice, and Glasshouse turns the screen off about 0.5 s after the press. LG restores its streaming button assignments when the screen goes off, and Glasshouse applies them again moments later.
* **Screenshot:** on the same buttons as Screen off, the channel keys and the color keys, once screenshots are switched on. The capture starts up to about 0.2 s after the press, as the log is read. A streaming button's "This function is not supported" notice can be in a full screen or graphics capture. On Alexa, notices are off for 4 s after the press, so the one for the screenshot does not show.
* **Brightness up and down, Ambient light:** on the same buttons as Screen off, and the patched channel keys, answered from the system log in the same way. A press is one step; holding the button does not repeat, and two presses less than half a second apart count as one.
* **Channel up and down:** where the key handler can be changed (an OLED48C54LA on firmware 43.21.77 and an OLED65C45LA on 43.21.96 so far), each can do Nothing, Screen off, Brightness up or down, or open an app or an input, and no longer changes the channel anywhere; setting one, or setting it back, restarts the screen once, about 35 s, and the change is made again at each start. A Brightness key then steps while held, about five a second after the first half second. Without a known key handler, on a TV with a readable remote input device, each can only open an app or an input: the press is read from the remote's own input events rather than taken from LG, so Glasshouse must be running, the key may still change the channel too, and nothing on the TV is changed to offer it. On webOS 4 to 10 they were tried on a B8 (webOS 4.4) and an OLED48C56LB (webOS 10.3.0).
* **Color keys:** where Glasshouse can read the remote's input devices, Red, Green, Yellow and Blue can open an app, an HDMI input, Live TV or the input switcher. They need the Glasshouse server running, without MQTT or Home Assistant, and are kept with the other keys and in settings backups. The key still reaches the app on screen, so its own action may run too, and Nothing is not offered.
* **AI:** changing it switches off LG's voice assistant entirely (voice search, the AI assistant and the microphone) until it is As LG has it again. Glasshouse opens the chosen target about 1 s after the press. AI, Alexa and Home Hub can open the input bar too; AI and Alexa are launched by the server, and Home Hub launches `com.tvweb.inputbar` directly through `com.webos.keyaction.inputHub`, so no key filter is involved and it is offered on webOS 11 where the Input key's handler is not known.
* **Alexa:** changing it stops Alexa from opening, and hides every on-screen notice for 4 s to cover Amazon's "Alexa is loading". A TV that will not let Alexa be stopped even when Glasshouse insists no longer offers the button once it has refused, and the button stays as LG has it. See [webOS 11: LG's own values](#webos-11-lgs-own-values).
* **?:** press and hold are set separately, and it cannot be set to Nothing. A streaming button set to Nothing shows LG's "This function is not supported" notice.
* **Ivi, Okko, Kinopoisk and LG Shop** are offered under Streaming buttons when LG enables their assignments; they can open an app or input, do nothing, or be As LG has it.

## The input bar

The [input bar](dashboard/inputs.md#glasshouse-input-bar) is a web app of its own,
`com.tvweb.inputbar` (`assets/inputbar-app/`), whose `appinfo.json` asks for
an overlay window (`"defaultWindowType": "overlay"`, `"transparent": true`)
with no splash (`"noSplashOnLaunch": true`, `"spinnerOnLaunch": false`). The
input stays the app in front and keeps playing under it, while the bar has
the remote's keys. Its page is the app's own rather than one Glasshouse
serves: it reads the inputs from `/api/home/catalogue` and what is on from
`/api/home/now`, loads `assets/devicons.js` for the icons, and switches by
launching the input's app itself through `PalmServiceBridge`, with the
`uniqueId` launch parameter Glasshouse Home's tile sends for a device behind a
receiver, since the server's POSTs refuse its `file://` origin. It keeps the
last bar it drew in `localStorage` and draws that at once, before the server
answers, as the window comes up only with the page's first frame.

`lib/remotekeys.js` offers it as a choice where `lib/inputbar.js` allows it,
and installs its app with `install-app.sh` before saving a key set to it; the
last key leaving it removes the app, and so does `restore()`. The key filter
opens it like any app, except that while it is in front
(`global.isForegroundApp`) a further press goes to it as Right through
`global.sendKeyToFocusWindow`, with Linux's `KEY_RIGHT` (106) as LG's
`appLaunch.js` names it: launching a window already on screen redraws it,
which shows as a flash. A relaunch that does reach the page moves it on too.
With **Press again to close** on (`inputBarPressCloses` in `home.json`, given to
the filter in `glasshouse.remoteKeys`), the filter relaunches the bar with
`"pressCloses": true` instead, and the page closes: as a key, the press could
not be told from the remote's own Right. Each such press has a number, as webOS
4.4.3 hands the page one relaunch twice.

A C1 (webOS 6.5.3) brought up no window for about 1 opening in 16, though the
page was drawn and not hidden. So 0.35 and 0.8 s after it is first drawn the page
calls `activate()` and draws itself again, too little to see.

`lib/inputbar.js` keeps the app loaded, hidden, while a key opens it and the
TV is on: launched with `{ "preload": "full" }` 5 s after the server starts,
5 s after each switch-on, and 0.3 s after it stops running, which it learns
from `applicationManager/running` with `subscribe`. A preloaded page sees
`preload` in its launch parameters, draws nothing and sets no timers until
the press, which reaches it as a relaunch. A refused launch is tried again
with a growing wait, five times at most until the server starts again. The
measurements behind each choice are in
[TV-RESEARCH.md](development/tv-research/home-and-apps.md#overlay-web-apps-and-the-input-bar-webos-653-c1).

The Home Assistant bar's app (`assets/habar-app/`) carries no page of its
own: it loads `assets/habar.html` from the server once, as it starts, and a
preloaded copy outlives a server restart. So `lib/habar.js` names the page
it serves by a hash of its text and of the entity card it loads
(`assets/ha-card.js` and `ha-card.css`, shared with Glasshouse Home), in `/api/ha/bar/state` and in
`/api/ha/bar/page`, which the hidden page reads each minute without Home
Assistant being asked. Where the hash differs from the one the page first
saw, the page loads itself again as preloaded: at once while hidden, else
once it closes, so a bar on screen is never taken away. A watchdog restart
serves the same page, so it reloads nothing.

## Older hardware capabilities (webOS 3.x and LCD models)

Testing against 2016 hardware (such as 43UH610V-ZB and 55UH6030-UC on webOS 3.4.3) highlights several differences between older LCD platforms and modern OLED sets:

* **OLED Protections & Metrics**: 2016 UH-series models use IPS LCD panels. Features such as Pixel Refresher, Screen Shift, Logo Luminance Dimming, GSR stress counts, and panel hours do not exist on LCD hardware. The server inspects the model name at startup, sets `capabilities.oled: false`, and hides the OLED Care tab and associated MQTT discovery entities.
* **SoC Temperature**: webOS 3.x kernels (Linux 3.10) do not expose `/proc/lg/pm/temperature`, `/sys/class/thermal`, or `hwmon`. The server detects the absence of the file, marks `capabilities.thermal: false`, withholds the Home Assistant entity, and hides the Temperature section from the UI and dashboard rather than printing a fake 0&deg;C reading or empty sensor panel.
* **eMMC Flash Wear**: Older eMMC 5.0 controllers and Linux 3.10 lack the `/sys/block/mmcblk0/device/life_time` and `pre_eol_info` sysfs nodes. The server flags `capabilities.emmcWear: false` and prunes the flash wear and health cells from the Storage section. webOS 2's kernel (3.16) shows the card's registers in debugfs instead, so there the server mounts debugfs in `/tmp` for one read at its start and takes bytes 267 to 269, the same values, from an eMMC 5.0 card.
* **Screen Off & Screen Saver**: Luna commands `com.webos.service.tvpower/power/turnOffScreen` and `turnOnScreenSaver` are designed for OLED panel protection without system standby. On LCD sets, the backlight and panel cannot be powered down independently of the main SoC, so these calls fail or are no-ops.
* **Startup Duration**: Older dual/quad-core Cortex-A9 chipsets paired with slower flash memory require significant time to complete boot initialization. The server's boot startup delay was tuned to 5s in v0.37.4, which provides sufficient margin for network interfaces and Luna routing daemons to settle without causing service crashes.

---

## The blocker's second tier takes LG's own platform with it

The blocklist is applied by bind-mounting a generated hosts file over
`/etc/hosts`, which is the only way to change it on a read-only rootfs - the
same technique webosbrew uses for `/etc/shadow` and `/etc/motd`. Verified
working: `getent hosts ad.lgsmartad.com` returns `0.0.0.0`.

Other tools edit `/etc/hosts` too: AmazOff points
`cloudfront.xp-assets.aiv-cdn.net` at its local nginx. The table carries their
lines over each time it is written, other blockers' sinkholes included: Life's
Good Without Spying and LG App Update Blocker write nothing else, and the table
the Homebrew Channel's update block mounts would otherwise switch them off
(#1370). They sit under a `# Kept from /etc/hosts` header, which tells them
apart from the table's own sinkholes when it is written again. Their comment
lines go with them, in their order, since a tool may read its own: Life's Good
Without Spying looks for its marker to know its block is up (#1716). A comment
over lines that are not carried, such as the Homebrew Channel's over its update
lines, is left out, as are the table's own. A comment another tool appends to
the table, as LG App Update Blocker's boot hook does, starts that tool's lines.
Switched off,
the table comes down, and any of them the file underneath lacks are written
into it. Where that file cannot be written, as on a C4 on webOS 10.3.1 where it
is on the read-only squashfs rootfs, the table goes back up blocking nothing,
and stays until the next reboot.

`/etc/hosts` can itself be a shared mount: LG's on a C2 (webOS 9.2) is
`/tmp/hosts` bound there, and on a B4 (webOS 10.3.2) Life's Good Without
Spying binds its own file there. A mount on it then reaches its peers, so the
table also covered `/tmp/hosts` or that tool's file, and the tool, which
copies `/etc/hosts` into its file, failed
([#1571](https://github.com/rorygallagher2024/glasshouse/issues/1571)). So
before and after the table is bound (and on server start if an already-mounted
table is shared), both by the server and by `50-tvweb`, the mount at
`/etc/hosts` is made a slave (`mount --make-slave`): before binding it stops the
table from reaching peers underneath, and after binding it stops the new mount
from inheriting `/var/lib`'s shared group and passing later mounts onto
`adblock_hosts` ([#1712](https://github.com/rorygallagher2024/glasshouse/issues/1712)). A line is the
blocker's own if it is a comment, a localhost line, one of its sinkholes above
that header, or a non-sinkhole line naming a host the table decides on, and
anyone else's otherwise. The last rule is for the Homebrew Channel's update
block, which points LG's update servers at `127.0.0.1` and `::1` and must not
outlive update blocking being switched off. At boot,
`50-tvweb` takes them from that boot's `/etc/hosts` before mounting and drops
the previous boot's, so a tool that is no longer started leaves nothing behind.
The table is written in place rather than replaced, since app jails such as
Amazon's bind-mount it as their own `tmp/hosts` while it is mounted.

Other app jails hold ordinary copies of `/etc/hosts`. `lib/apphosts.js`
replaces existing copies with the current TV table after boot-time mounting,
clock sync, country, tier, custom-list and update-block changes. It watches
the jail root, each jail and its `etc` directory for new copies and resets;
events are coalesced for 25 ms, with a 30 s fallback for missed or unavailable
watches. It includes service jails that are not in the installed-app list.
An `etc` or jail reset always reopens the affected watches: Linux can reuse a
directory's inode while the watch attached before deletion no longer receives
events. Directory identity alone cannot establish that a watch is still live.
Writes use an exclusively created temporary file, handle short writes, set the
original mode independently of the server's umask, and rename the completed
file atomically. Failed writes close the descriptor and remove the temporary
copy. Identical files are not rewritten.
Symlinks are not followed, and a mount point that cannot be renamed is left
to its owner. No read-only bind mount is added: LG must be able to copy the
file during launch. With the main table removed, marked jail copies receive
the TV's ordinary file and watching stops. Failed restorations keep the 30 s
recheck active until cleanup succeeds, including at startup with blocking off.
Unreadable jail, `etc` or hosts metadata keeps cleanup pending; a missing path
has no copy to restore. An unreadable, missing or incomplete TV hosts file
also starts the 30 s recheck, even if the first sync has not opened any watches.
Repair follows filesystem events,
so a lookup before repair can still escape; the fallback can take 30 s.
This does not flush app DNS caches or intercept clients that send DNS queries
without consulting hosts.

The ads tier's domains are ad, tracking and diagnostics hosts that nothing on
the TV needs. The platform tier's are **service infrastructure rather than
advertising**, which is why they are a separate tier:

| Domain | What it actually serves |
| :--- | :--- |
| `ngfts.lge.com`, `aic-ngfts.lge.com`, `eic-ngfts.lge.com` | Content and firmware delivery CDN; the European host also serves Home search posters |
| `cdplauncher.lgtvcommon.com`, `lgchhomeapp.lgtvcommon.com` | The Home launcher's recommendations and usage reports; needed by the Content Store after a factory reset |
| `lgtviot.com`, `api.lgtviot.com`, `push.lgtviot.com`, `sports.lgtviot.com`, `buddy.lgtviot.com` (bare, with LG's regional prefixes and the TV's country) | The ThinQ cloud, API, push, sports and buddy services; blocking them can prevent ThinQ control and notifications |
| `eic-ocp.lgtviot.com` | Reported regional service alias; `ocpservice` names `ocp.lgtviot.com`, but the traffic's purpose has not been established |
| `lgeapi.com` (bare, with LG's regional prefixes and the TV's country) | LG account/API service family; sign-in or store services may depend on it |
| `connect-client.lgthinq.com`, `common.lgthinq.com` (bare and with `aic-`/`eic-`/`kic-`) | ThinQ Connect and common cloud services; the prefix uses a hyphen rather than a separate DNS label |
| `ueiwsp.com`, `www.ueiwsp.com` | Universal Electronics' device identification; the `www` name is reported alongside LAN discovery |
| `avsxappcaptiveportal.com` | Amazon's Alexa checking the TV is online: `libAVSCommon` asks it for `/generate_204` on a timer while Alexa runs, and with it blocked Alexa reads the TV as offline |
| `mtalk.google.com`, `device-provisioning.googleapis.com` | Endpoints listed for [Google Firebase Cloud Messaging](https://firebase.google.com/docs/cloud-messaging/network-configuration); apps using them may lose push notifications |
| `lgtvsdp.com` (and `us.`/`gb.`/`eu.`) | Service platform behind the Content Store on webOS 4 |
| `app.lgwebostv.com`, `lgrecommends.lgappstv.com` (bare and with the TV's country) | Content Store interface and app recommendations; blocking them prevents the store from opening |
| `nextlgsdp.com` (bare, with LG's regional prefixes and the TV's country, plus `us.`/`gb.`/`de.`/`eu.`) | The same on webOS 9 |
| `ibs.nextlgsdp.com`, `ibsstat.nextlgsdp.com` (bare, with LG's regional prefixes and the TV's country) | The SDX `ibis_secure` and `ibis_stat_secure` services; blocked only in Everything, after the clock is valid |
| `tv.wiselg.com` (bare, with LG's regional prefixes and the TV's country) | The same on webOS 11, where it also carries the diagnostics report upload (`rdx/10.0.0/`) and app usage statistics (`ibs`), so neither can be blocked on its own there |
| `ngfts.tv.wiselg.com` | The content CDN on webOS 11 |
| `eic-gfts.tv.wiselg.com` | Reported service alias on a C4; exact function unverified, blocked after clock sync like the other `tv.wiselg.com` names |
| `dev-ruc-ngfts.tv.wiselg.com` | Present in C5 firmware strings on webOS 10.3.1; no traffic captured, blocked only in Everything after clock sync |
| Home's `homeprv`, `nudge`, `rdl`, `recommend`, `service` and `wiseconfig` under `lgtvcommon.com` | Home recommendations and configuration; bare and `aic`/`eic`/`kic` variants, plus exact documented RUC names |
| ThinQ's `iotservice`, `service` and `op-lss` under `lgthinq.com`; OCP and `commonpush` under `lgtviot.com` | IoT, account, push and pairing services; Everything includes the dotted and hyphenated service regions and exact additional aliases |
| `eic.lgchhomeapp.lgtvcommon.com`, `app-lgwebos.pluto.tv`, `sp.pluto.tv`, `tags.tiqcdn.com`, `lg-channelplus-eu-beacons.xumo.com`, `lg-channelplus-eu-mds.xumo.com`, `bss.lgechannel.com`, `lgechannel.com` | LG Channels and its Pluto/Xumo dependencies; blocking may affect related Pluto features |

`com.webos.appInstallService` names the one its own set installs from:
`http://GB.lgtvsdp.com` on a B8, `http://GB.nextlgsdp.com` on a C2,
`http://US.tv.wiselg.com` on a C5 on webOS 11.2. The full tier adds whatever
that file says, so a firmware using none of them is still covered.

Regional service families use the same bounded prefix list as the ads tier:
LG's `aic`, `eic`, `kic` and `eu`, plus the saved TV country. Before the country
is learned, the existing fallback countries are used. ThinQ Connect uses
`aic-`, `eic-` and `kic-` instead. This covers reported names such as
`de.ibs.nextlgsdp.com` and `eic-connect-client.lgthinq.com`; it is still an exact
hosts list, not wildcard DNS blocking. Sources and the limits of the evidence
are in [TV research](development/tv-research/privacy-and-services.md#regional-service-coverage).

The Content Store's `app.lgwebostv.com` and `lgrecommends.lgappstv.com` families
use only the bare host and the TV's country, with the same fallback countries
before it is learned. Their documented variants are country names, so no
`aic`, `eic`, `kic` or `eu` prefixes are generated for them. They belong only
to Everything and do not wait for clock sync.

Additional coverage comes from Life's Good Without Spying's categorized lists:
SmartAd's `ad.lgsmartad.com`, regional `ads`, `videoads` and `cdpbeacon2` under
`lgtvcommon.com`, the Alphonso ad-inserter and overlay configuration, `lgads.tv`,
and APM reporting are on Ads & telemetry. Home, account, ThinQ and LG Channels
dependencies stay on Everything, among them `cdpsvc.lgtvcommon.com` with its
region and country prefixes: it is LG Channels' content API, and blocked, the
app's `/dashboard` and `/gnb` calls fail and it shows NH501
([#1662](https://github.com/rorygallagher2024/glasshouse/issues/1662)). Its
beacons, `cdpbeacon` and `cdpbeacon2`, stay on Ads & telemetry. Existing country/region generation is used
instead of importing every country's names. Classification and unobserved
variants are [documented as upstream evidence](development/tv-research/privacy-and-services.md#additional-categorized-domain-coverage).

The ad hosts take the same macro-regions as prefixes, beside `aic`, `eic`, `kic`,
`eu` and the country: a C1 on webOS 6.5 looked up `eu7.info.lgsmartad.com`,
which no tier blocked ([#1556](https://github.com/rorygallagher2024/glasshouse/issues/1556)).

The clock gate also covers the documented SDP macro-regions `af`, `as`, `la`,
`me`, `na` and `eu7`, and WiseLG's `ruc` host. A saved country gets its `country7`
SDP variant only where documented: `au`, `br`, `cn`, `hk`, `id`, `il`, `jp`, `kr`,
`my`, `sg`, `tw`, `us`, `vn` and `za`. Before a country is known, the supported
members of the existing country fallback list are used. No `de7` or `gb7` is
invented. The separate TV software update block still owns its six update-server
names; these additions do not change that switch.

On webOS 11 the service platform is `tv.wiselg.com`. On an OLED77C5PUA (11.2.0)
sdx's server list (`/mnt/lg/cmn_data/sdp/sdx/server_addr_version.conf`) names
`<country>.tv.wiselg.com` (`US.`) for sign-in, set-up, logging and Home, and
`<region>.tv.wiselg.com` (`AIC.`) for the Content Store, search, app usage
statistics and the diagnostics report upload, which `getRdxServerUrl` gives as
`https://AIC.tv.wiselg.com/rdx/10.0.0/`. The clock comes from the same servers
(`systemTimeSource` `sdp`), so the full tier blocks them, the store host
included, only once the clock has synced, as it does `nextlgsdp.com`. A
factory-reset TV asks for `ngfts.tv.wiselg.com` during setup
([Huttunen](https://fabricati-diem.inform.social/post/deshittification-as-a-service-part2-bypassing-the-app-store-gatekeeper/)),
who reports Netflix being interrupted after a cold boot with the host blocked
outright.

The `lgtvcommon.com`, `lgtviot.com` and `ueiwsp.com` rows, and
`smartad.lge.com` on the ads tier, come from the blocklist in
[Huttunen's Deshittification as a Service](https://fabricati-diem.inform.social/post/deshittification-as-a-service/),
with his descriptions, rather than from captures of the tested TVs.

Blocking them is a defensible choice, but it means **the LG ThinQ app cannot
control the TV, and firmware updates and the app store may stop working** on
that tier. Anyone who turns it on and later
finds the Content Store broken will not connect the two events unless told, so
it is stated at the control in the UI as well as here.

### Cold boot clock synchronization (`nextlgsdp.com`)

webOS sets its clock from the `X-Server-Time` header of LG's SDP servers
(`*.nextlgsdp.com`), not NTP: a C2 runs no NTP daemon and reports
`systemTimeSource` `sdp`. The Everything tier blocks those servers, so a TV that
lost its time in a power cut could not set it again, and anything using HTTPS
fails while the clock is wrong.

After a factory reset, a webOS 11 TV's clock falls back to its firmware build
date in 2024 rather than to 1970, which passes a plain year check but still
fails certificate validation
([Huttunen, Fabricati Diem](https://fabricati-diem.inform.social/post/deshittification-as-a-service/)).

To prevent this while preserving full platform blocking:
* The boot hook removes `nextlgsdp.com` from the saved table before mounting it, since
  that table is the one the previous session left, with the time servers blocked.
* When the **everything** tier is enabled, `nextlgsdp.com` is omitted from the initial
  hosts table if the clock is not yet valid.
* The server polls `com.webos.service.systemservice/time/getSystemTime` every 3 seconds.
  Once `timeValid` (or `timevalid`) is reported with source `sdp`, `nextlgsdp.com` is
  added to `/etc/hosts` and sinkholed.
* If the SDP clock sync has not completed within two minutes (a slow network after a
  power cut, say), a valid time from any source, such as one set by hand, ends the wait
  instead, polled every 30 seconds. `nextlgsdp.com` stays reachable until then: blocking
  it with the clock wrong would leave the TV unable to make HTTPS connections until the
  next boot.
* On a restart (warm boot) or when toggling the blocker while the TV is already running,
  `getSystemTime` reports that the time is already valid. The grace period is skipped
  entirely, and `nextlgsdp.com` is blocked immediately.
* With an [NTP server](#setting-the-clock-from-ntp) configured, the first answer it
  gives sets the time as `sdp`, which ends the wait at once.
* The Ads & telemetry tier's `rdx2.nextlgsdp.com` names, sdx's report upload host, get
  the same wait. They are not the time servers, but they share their domain, and the
  boot hook's removal goes by the domain.
* An owner's hosts list that names `nextlgsdp.com` or a name under it gets the same wait,
  on either tier.

### The owner's hosts list

`POST /api/adblock/custom` takes `{mode, text}` to upload a list, `{mode}` to
change how the kept one is used, and `{clear: true}` to remove it, where `mode`
is `add` or `replace`. It is held to what `/api/control` is (controls allowed,
JSON, same origin) but takes up to 1 MB, where `/api/control` takes 4 KB.
`parseCustomHosts` in `privacy.js` keeps the names a hosts file blackholes, or
a plain list's names, lower-cased and once each, and counts redirects and
anything that is not a host name as skipped. More than 10,000 names is refused:
a hosts file is read line by line on every lookup.

Only the names are saved, in `/var/lib/tvweb/adblock_custom.json`, never the
table built from them. `adBlockList` puts them together with the tier's names
from the running version each time the table is written: `add` takes the
tier's names and then the owner's not already among them, `replace` the
owner's alone. The table is rewritten at every start (`checkBootAdBlock`), so
after an update the new version's names are in it without the file being sent
again. The updater replaces only the files a release ships, so the saved list
survives it, as `adblock_hosts` does. `/api/privacy` gives `adblock.custom`:
`mode`, `count`, `updated`, `shared` (names on both lists), `ownCount` (the
tier's own) and `blocked` (the table's total), for the tier in use, or
`ads` while the blocker is off.

## Entity state must come from the TV, not from the command

Entities derive state from the telemetry payload via a `value_template`, so
they re-assert the truth on every tick whatever changed it - dashboard, remote,
the TV's own menus, or Home Assistant.

The display panel switch originally published only when a command arrived over
MQTT, plus a retained `ON` on every connect. Blanking the panel from the
dashboard left Home Assistant showing it on indefinitely. It is now reconciled
against `powerState` each telemetry publish.

So: prefer `state_topic: telemetryTopic` with a template. An entity on its own
topic must be republished from real state every tick, or it is a guess that
holds until someone notices.

`scripts/check-entities.py` resolves every entity's `value_json` paths against a
live `/api/stats`. A renamed field otherwise leaves an entity at `unknown` with
no error anywhere.

---

## Rotating a log the server is holding open

`/var/lib` is flash and nothing trimmed `tvweb.log`, so a broker the TV could
not reach appended a line every five seconds - the retry interval - for as long
as the outage lasted. Two changes: repeated MQTT connection errors are counted
and reported once rather than logged individually, and the watchdog in
`tvwebctl` trims the file at 256k.

The trim keeps one previous generation and truncates in place rather than
renaming. Renaming does not work here: the server writes to a descriptor it
already holds, so it follows the file under its new name and the fresh one
stays empty. Truncating in place only works if that descriptor was opened
`O_APPEND`, which is why `start_app` redirects with `>>` and not `>`. Without
it the server keeps its own offset and carries on writing past the old end,
leaving a sparse file that still reports the size the trim just reclaimed -
measured at 19MB apparent against 3MB allocated, which would send the watchdog
into rotating it on every pass.

---

## Forwarding the logs to syslog

Glasshouse can send the logs the Tools tab shows to a syslog server: RFC 5424
over UDP, one datagram a line, as Alloy's `loki.source.syslog` (with
`syslog_format = "rfc5424"`), rsyslog, syslog-ng and Vector take it. It is off
until `server` is set in `config.json`, and changed settings take effect at
Glasshouse's next start:

```json
"syslog": {
  "server": "logs.lan",
  "port": 514,
  "hostname": "",
  "sources": ["system", "glasshouse"],
  "redact": true
}
```

`hostname` is the name the TV sends as; left empty, it is the device name.
`sources` takes `system` (`/var/log/messages`), `glasshouse` (`tvweb.log`) and
`kernel`. The kernel's is not on by default, since following it means running
`dmesg` every 30 seconds.

Forwarding follows the files rather than wrapping `console.log`, so lines
Glasshouse never wrote through console go too: libuv's assertions, and the crash
handler's last lines once the watchdog has restarted Glasshouse. Every 5
seconds a timer reads what each file gained since the last poll, with the
Tools tab's cursor reads and parsers, so what leaves the TV is what the tab
shows. A read takes at most 64 KB and the next poll carries on: the loop is
single threaded, and a large synchronous read would hold up every HTTP answer
and the heartbeat. `dmesg -r` is read whole every 30 seconds and sent from
after the last uptime sent. It starts in turn with the luna-send children,
with the same gap between starts: on a CX (webOS 5), luna-send children
aborting in libuv went from 1 to 3 an hour to 13 in 47 minutes once `dmesg`
ran every 5 seconds outside that gate. The ring holds minutes of lines there,
so nothing is lost between reads.

Where a start begins:

* Until the boot's system and kernel logs have been sent, a start sends them
  from their beginning. `/var/log/messages` is on tmpfs and starts over at
  each boot. Once the system log has been read to its end and the kernel's
  read, the start leaves `/var/run/tvweb.syslog-boot-sent`, on tmpfs too, so
  a start that dies first leaves none and the next sends them.
* At any start after that, a watchdog restart included, each is sent from its
  end at the time, so a restart does not send the last 512 KB again.
* Glasshouse's own log is always sent from its end.

Lines wait, unread, until there is a hostname to send as, the clock reads
2026 or later, and the syslog server's address has resolved.

Each message is `<PRI>1 TIMESTAMP HOSTNAME APP-NAME - MSGID - MSG`, with no
structured data and no BOM:

| Field | Value |
| :--- | :--- |
| PRI | facility × 8 + severity. System lines carry both as text in their third field, such as `user.info`. Glasshouse lines are `daemon`, with the severity from their `[INFO]`, `[WARN]`, `[ERR]` or `[DBG]` tag. Kernel lines carry the whole priority in the `<6>` that `dmesg -r` puts first: `kern` for the kernel's own, and its own facility for a line userspace wrote to `/dev/kmsg`. |
| TIMESTAMP | the line's own time. A line dated before 2026, written before the clock synced, is dated by boot time plus its uptime instead. A Glasshouse line without a time of its own takes the time of the line before it, or the time it was read when it is the first of a read. Kernel lines are always dated by their uptime. |
| HOSTNAME | `hostname` from the config, or else the device name the server logs as `device detected`, with spaces as `-`. The system's hostname is not used. |
| APP-NAME | the process the Tools tab shows for the line; `kernel` for every kernel line |
| MSGID | the source: `system`, `glasshouse` or `kernel` |

A datagram is at most 2048 bytes and a longer line is cut.

`redact`, on by default, takes out addresses, credentials, serial numbers and
the postcode the system log carries in `pqcontroller
NL_PICTURE_PERIODIC_REPORT` lines, as the Tools tab's copy and export do.
`"redact": false` sends lines as they are.

The syslog server's address is looked up at start and again after a send
fails, never for each send, and the socket is `udp4` or `udp6` to match the
address the lookup gives. A failed send is dropped and counted, not queued, as
UDP syslog is everywhere. Glasshouse logs one line when forwarding starts and
one at each change of error state. `glasshouse_syslog_messages_total` and
`glasshouse_syslog_errors_total` on the [Prometheus endpoint](PROMETHEUS.md)
count what was sent and what was dropped.

---

## Setting the clock from NTP

The time service, `com.webos.service.systemservice`, takes time from named
sources and registers no `ntp` source. With a server set in `config.json`,
Glasshouse asks it for the time over SNTP (RFC 4330) and hands the answer to
`clock/setTime` as an `sdp` time. The service then sets the clock, its source
and `timeValid` as it does for LG's own sync, and the ad blocker's
[wait for the clock](#cold-boot-clock-synchronization-nextlgsdpcom) ends.
The Server tab's switch under Advanced writes the same setting: `setNtpServer`
saves a server and switches it on, and `setNtpEnabled` switches it on or off
with `ntp.enabled`, keeping the server. Both restart the client at once,
answering after its first sync so the tab shows whether the server answered.

```json
"ntp": {
  "server": "time.lan",
  "port": 123
}
```

The server is asked at start, hourly, and when the TV switches on. Until an
answer is used, and after a failure, it is asked every 30 seconds. An answer
is not used when:

* it is not a server reply;
* the server is not synchronised: stratum 0, above 15, or leap indicator 3;
* it does not echo the request's transmit time, or has none of its own;
* the round trip took longer than a second;
* the time it gives is before 2026.

A time within a second of the clock is left alone, except for the first answer
of each start, which is always handed over.

`clock/setTime` takes whole seconds. Each call carries the monotonic time of
the server's answer, and the service adds the time since then. Glasshouse logs
one line when it starts, one each time it sets the clock, and one at each
change of error state.

The service can accept a time and leave the clock where it was: one TV took
every hourly set and stayed about 6940 s out (#1201). So after each set
`time/getSystemTime` is read back. A clock still 5 s or more from the time
given is reported as not taking it, with the source the TV then reads from,
and is not counted as set; it is tried again at the next hourly sync. With no
answer from the read-back, the set counts as done.

---

## Performance history

`server/lib/perfhistory.js` keeps the Metrics tab's Performance charts. Every
5 seconds from server start it reads `/proc/stat`, `/proc/meminfo`,
`/proc/net/dev` and the SoC temperature and clock, and nothing else: no luna
call and no process. The processor is split into user and nice, system (with
irq, softirq and steal) and iowait, each against every core in
`/sys/devices/system/cpu/present`, so a parked core counts as idle as the
Overview's figure does; per core, a parked one is null. Memory in use is
`MemTotal` less `MemAvailable` (free, cached and buffers on kernels without
it), and cache is cached and buffers less shared memory.

Two rings in memory: an hour of 5-second samples and a day of minutes, each
the average of its samples. Nothing is written to flash, so a restart starts
afresh. It follows the live state's `application` and `power` changes as
events (app, TV off, screen off, TV on), the last 400 within a day, but does
not start the `application` subscription itself: the events come while
something else has (Watch time, Glasshouse Home, the MQTT bridge) or from a
dashboard's polls, which reconcile it.

`GET /api/perf?range=5m|1h|24h` returns the range as columns (`t`, `cpu`,
`user`, `sys`, `io`, `mem`, `cache`, `rx`, `tx`, `temp`, `mhz`), the latest
per-core loads, the events in the range and the one before it.

---

## Storage scan

`server/lib/storagescan.js` serves the Metrics tab's Storage view. It reads
`df -k` and keeps one entry per writable device, named by its best mount
(`/mnt/lg/appstore`, `/mnt/lg/cmn_data`, `/mnt/lg/db8`, a USB drive under
`/tmp/usb`). Read-only images (the root filesystem, fonts, certificates show
as full with nothing free), memory filesystems, loop images and stores under
16 MB are left out. Each is walked with `du -kx`, which stays on that device;
a non-zero exit from one unreadable folder keeps the rest, and only a timeout
(30 s, for a large USB drive) marks the partition as not looked through.

The folders come back as a tree. Each folder below 1/4000 of its partition's
used space (at least 64 KiB) is folded into one block with its parent's own
files, and a folder that holds only one other is merged with it, so
`cryptofs/apps/usr/palm` is one step. Every folder is grouped as `app`
(`cryptofs`, `developer`, Glasshouse's `var/lib/tvweb`, and anything named
after a removable app), `lg` (`preload` and `system` on the app partition)
or `sys`. Folders named after an app from `applicationManager/listApps`
are totalled per app, a folder inside one already counted for that app not
counted again.

`GET /api/storage` returns the last scan, starting a new one in the
background when it is over ten minutes old; the first waits for it.
`POST /api/storage` scans again. Nothing is deleted.

---

## HDMI link detail

`server/lib/hdmilink.js` reads one receiver's status file from LG's HDMI
driver (`/proc/lg/hdmi20/port<n>/status`) for the Inputs tab's Connections view, and
`GET /api/hdmi` adds it to each input as `link`. Size, refresh and pixel clock
come from telemetry's `parseTiming` of the same file, which corrects the
driver's off-by-one heights and, on TMDS, deep colour's inflated totals. The
rate a mode takes is the pixel clock by the bits a pixel takes on the wire
(4:2:2 is always 24, 4:2:0 half of 4:4:4) and the link's coding (18/16 on FRL,
10/8 on TMDS), against the link's rated speed, as HDMI's own tables state
it. The driver's times are milliseconds since boot and become clock times by
`/proc/uptime`. Without a lock, a sleeping source's last mode and counts are
still in the file and are cleared.

The FRL and TMDS character error counters are read every 5 seconds for each
locked receiver, from when the cable was connected (`Cable Connected Time`); a
new connection, or losing the lock, starts again. On the TVs known before a C1
they cover a short interval and start again, so the readings are added up. On a
C1 (webOS 6.5.3, TMDS) they run on from when the cable was connected and stay at
0x7fff once there, so the last reading is the count; a new mode, such as 30 Hz
after 60, clears them, and the count starts again. Counters that fall twice with
`Stable Time Updated` unchanged, and are not full in two readings running, are
the first kind; until then what a counter had before it fell is kept, and the
last reading added to it. A full counter is shown as "or more", without a rate,
and a count from before Glasshouse started without a time. The driver's
`PHY Error Count` climbs on a clean link too and is not used.

`GET /api/usb` (`server/lib/usbpower.js`) is the USB part of the same view: each
socket with its power, whether USB power is for it (`chosen`), whether the TV
is using it and its devices, and any device that is in none of them. It is
read from `/sys/bus/usb/devices` at each request, without serial numbers.

---

## System info

`server/lib/sysinfo.js` reads what the System info view shows beyond
`/api/stats`, once, at the first `GET /api/sysinfo`: nyx's
`/var/run/nyx/device_info.json` (board, storage and memory size, serial
number, Wi-Fi and wired MAC addresses), the Homebrew Channel's
`appinfo.json`, `cpuinfo_max_freq`, the kernel release and Node.js version.
Each is null where the TV does not give it, or gives a placeholder. nyx's
`nduid`, the id LG's servers know the TV by, is not read. The route adds the
power-on counts (see [Why the TV powered on](#why-the-tv-powered-on)). The
view shows a row only for a value it has, as models and webOS releases differ.

## Screen glow

`server/lib/screencolour.js` answers `GET /api/screen-colour` with the colours
on screen, never a picture. It captures the screen with LG's
`executeOneShot` as a 64x36 BMP (`method: DISPLAY`, which includes HDMI and
app video), reads the pixels and deletes the file. The service is
`com.webos.service.capture` on webOS 9 (a C2) and `com.webos.service.tv.capture`
on webOS 4 (a B8); the first to answer is kept. The answer is the average
colour, the brightness from 0 to 1, and an accent for each half: the most
present vivid hue there, in twelve hue bands with each pixel counted by its
saturation and brightness, or the half's average where nothing is vivid. A
near-black screen has no accent. One capture serves every request within
1.5 s.

Which service the TV has is learned from the first capture a dashboard asks
for, never at start-up: even `executeOneShot` with no path makes a C1's
captureservice (webOS 6) acquire `VT_CAPTURE` from the resource manager, taking
it from PicCap, which stays stopped until the screen is turned off and on
(#1754). The bus answers `Service does not exist` for a service that is not
there. With neither, the Server tab's summary has `screenGlowSupported: false`,
the route answers `{ ok: false, unsupported: true }`, and the dashboard hides
the glow's switches and says why on the Server tab. Until then the summary has
`null` and the switches show.

A capture takes about 0.2 s on a C2 and 0.7 s on a B8, mostly the capture
hardware: one every 3 s added under 1% to a B8's CPU. With no signal on an
HDMI input the picture is black, and `method: VIDEO` answers
`REFUSED_PERMISSION_DENIED` until a signal arrives. Protected video captures
black.

`assets/ui/glow.js` reads it while its browser has the glow on, the Server
tab allows it (`screenGlow.allowed`, on unless switched off), the page shows
and the header says the screen is on, and not while the stats'
`signal_format.game_mode` is set. While PicCap is capturing or Hue Sync is
streaming, which the route asks as `/api/stats` does for the Ambient Light tab,
the route answers `{ ok: false, busy }` without a capture, as theirs and ours
would share the capture hardware, and the glow fades until it stops. After
three failed reads in a row, as while the server restarts for an update, it
fades and reads every 30 s rather than every 3 s, and comes back by itself;
it used to give up for the rest of the visit. Each side's hue is raised to a fixed
brightness, at least half saturated, so a dim picture still gives a colour;
the picture's brightness sets how strong it shows. The two colours are
registered custom properties, faded on the root. With the glow on, the body's
background is transparent, so the fixed layer behind the page shows over the
root's. The light is one value, `--glow-paint`, sized in the window's units:
the layer behind the page paints it, and the sidebar paints it as a
background fixed to the window, so it runs across the sidebar's edge, and
into the menu that slides in on a phone, without a seam.

---

## Counting watch time

`server/lib/history.js` counts, while it is switched on, how long the screen
is on with each app or input in front. It follows the live `power` and
`application` subscriptions, and starts the `application` one itself, which the
MQTT bridge otherwise starts only with a broker. Off, or on with the panel off,
is counted as nothing and as `screen_off`, and LG's screen saver as
`screen_saver`, from tvpower's Screen Saver state: the foreground app stays
the one it draws over. Home Assistant's watch-time sensors leave both out.

Each change closes a segment measured on the monotonic clock. The wall clock
places it: it is often wrong for a while after boot, until the broadcast time
or NTP sets it, so a segment that closes before the clock passes 2026 waits in
memory and is placed back from the monotonic time once it does.

Segments are kept as seconds per UTC hour, a file per UTC month in
`/var/lib/tvweb/history`, so storing them needs no time zone. Files are written
every 10 minutes while counting, at once when the screen or the TV goes off, and
on SIGTERM. Those more than 13 months old are deleted.

The dashboard groups the hours into the browser's days. Home Assistant's
"today" uses the TV's offset from UTC, worked out from the `localtime` and
`utc` that `com.webos.service.systemservice/time/getSystemTime` reports
together, read hourly. With no reading it is UTC.

## Screen-time limits

`server/lib/screentime.js` reads today's time per app and input from watch
time, so it needs `history.js` running and the TV's offset from UTC read: the
day starts at the TV's local midnight, to the whole UTC hour, as Home
Assistant's "today" does. It checks every 30 seconds and at each change of
power, screen or app, after `history.js` has counted it. The whole TV's limits
come before an app's. At a limit it shows a toast through
`com.webos.notification/createToast` and acts a minute later only if the same
limit is still due, so turning the screen off or leaving the app in that
minute cancels it. Each warning is shown once per local day.

A toast sent as the screen comes on is not shown while the panel wakes (C4,
webOS 10.3.1), so after the screen comes on the check waits 5 seconds. The TV
reports itself on before its screen does, so a TV switched back on after the
daily limit or bedtime switched it off gets its toast once the screen is on,
the screen off 10 seconds later, and the TV off after 5 minutes, unless the
limit has been changed by then. That the limit switched it off is kept in
`/var/lib/tvweb/screentime.json` until the limit no longer applies or the
settings are changed, as a C5 (webOS 10.3.1) shuts down fully and starts the
server again when switched on.

Turning the screen off over LG's screen saver does not hold, so when it is
showing, Back dismisses it first and the screen goes off 1.5 seconds later.
Either way, a screen back on 3 seconds after is turned off once more. Checks
wait meanwhile, as the screen saver closing reports the screen on.

## Reading the Magic Remote's battery

LG's pairing file has only the remote model's battery thresholds, so
`server/lib/remotebattery.js` reads the level from the remote's Bluetooth
Battery Service. The remote sleeps soon after it is put down, and one asleep
is not woken for this, so the read waits for it to wake, from
`com.webos.service.mrcu/getConnectionStatus` subscribed: the first wake after
the TV switches on, then one at least an hour after the last read, or five
minutes after a failed one. A check every 10 minutes covers a remote kept
awake. The subscription's updates are trusted for whether the remote is a
Bluetooth one: asked once, the same method says it is not. On webOS 4,
`com.webos.service.mrcu/getDeviceInfo` has the charge in `batteryLevel`, so it
is asked first, and no Bluetooth connection is made where it answers with a
number from 0 to 100. On webOS 9, 10 and 11, where `getDeviceInfo` answers
`"-"` or only coarse `"HIGH"`, `"MID"` or `"LOW"` steps (given as 100, 50 and
10 as a fallback when GATT fails, or on older webOS such as an MR19 on a C9),
Glasshouse reads the exact percentage over Bluetooth GATT, which has been
tested across standby cycles on those versions: on a webOS 5 TV the remote lost
its pointer and some buttons after waking once Bluetooth reads began, until a
reboot. When a GATT read fails (or before Bluetooth is confirmed after a
restart) and LG reports a coarse step, the last exact charge for that remote is
kept as long as it still fits that step against the pairing file's Mid and Low
thresholds (defaulting to 52 and 35), and the next attempt is scheduled after
five minutes rather than an hour unless the remote lacks the Battery Service. The
pairing address identifies the remote even when its Bluetooth name differs from
the model in LG's pairing file; without an address, a single paired `LGE MR*`
BLE device is used. lginput2 holds the remote's own connection, and the
Bluetooth service reads the service only over a GATT connection of its own, so
each read there is `gatt/connect`, `gatt/discoverServices`, `gatt/getServices`
to check that the Battery Service (`180f`) and a readable Battery Level
(`2a19`) are present (continuing to the read where the firmware does not list
services), `gatt/readCharacteristicValue` by the `clientId` that connect
returned, then `gatt/disconnect`, which is made whatever failed after
connecting. The last level, timestamp and source are saved in
`remote-battery.json` keyed by the remote's Bluetooth address; a plain level in
the pairing file, should an older TV write one, is used until the remote has
given one.
TV-RESEARCH.md has how this was found.

## Settings backups

`server/lib/backup.js` makes a JSON file of the LG settings `lgsettings.js`
has rows for, in its promotions, sound, devices and hdmi sections, and of an
allowlist of Glasshouse's own settings. A restore reads the TV's rows first and
sets, through `lgsettings.set`, only those this TV has, that differ, whose
value it offers (its choices and ranges are narrowed per TV) and that LG does
not grey out now. The Glasshouse part goes through the same allowlist and
`writeSettings`, and a change restarts the server, as saving settings from the
dashboard does. `POST /api/backup` is held to the same checks as
`POST /api/settings`: controls allowed, JSON, and from the dashboard's own origin.

A backup lists the developer apps, those whose `folderPath` in `listApps` is
under `/media/developer/apps/`, less the Homebrew Channel and Glasshouse's own.
A restore installs none: those the TV lacks and the catalog has go to
`/var/lib/tvweb/restore-apps.json`, which survives the restart a restore may
make, and the Apps tab installs them one at a time as catalog installs with
`auto`, so a preview with a choice in it waits for the person. A file anyone
could edit decides nothing installed or given root on its own.

## The checks

`scripts/` holds five static checks. Four need nothing but the repository and
run in CI alongside `shellcheck`; `check-entities.py` needs a live
`/api/stats`, so it is run by hand against the TV.

| Check | What it catches |
| :--- | :--- |
| `check-es5.py` | An ES6 construct in `tvweb.js`, or a character above `U+00FF` in server JS files (which forces V8 to keep the module source as 2-byte UTF-16). Node 0.12 treats ES6 as a parse error, so the server never starts and logs nothing. |
| `check-ui-ids.py` | An id the dashboard reaches for that no element defines. |
| `check-screensavers.py` | QML newer than the `import QtQuick` line it declares, and each screen saver folder's `saver.json`. |
| `check-drift.py` | A documented entity count the code has moved past, and an asset `deploy.sh` would never install. |
| `check-entities.py` | An entity template naming a field the telemetry no longer has. |

`check-es5.py` blanks strings, comments and regex literals before scanning, and
checks syntax only: an ES6 library call parses and fails at the call, which the
log shows, while a parse error leaves no process to log anything.

---

## In-place updater and binary probing

The in-place updater (`server/lib/updater.js`) downloads the release tarball from GitHub directly onto the TV and unpacks it over `/var/lib/tvweb/` without needing a computer or `deploy.sh`.

On a Homebrew Channel install, server files unpacked over `/var/lib/tvweb/` would be taken back to the app's copy, so the updater installs the release's package instead: it reads `<id>.manifest.json` from the release, downloads the `.ipk` it names to `/media/developer/temp/glasshouse-update`, checks the sha256, installs it with `appInstallService/dev/install` (`installer.installOwnPackage`), and runs the new `payload/install.sh` detached, which moves the server over and restarts it. The package carries no services, so `dev/install` costs it no root, and the server keeps running from `/var/lib/tvweb/` until that script restarts it. `dev/install` closes the app while it is open, and its launch page, opened again at once, finds the old server still answering and runs `install.sh` too. Two runs sharing the stage left modules behind (v0.179.0 on a C5 lost `lib/volumeoverlay.js`), so the script runs one at a time: it holds `/tmp/tvweb-hbc-install.lock`, a directory with its pid, and a second run waits up to 90 s, then finds the new version in place and only makes sure it is up. The lock is in `/tmp` so a reboot clears it, since a pid saved before a power cut can belong to another process after it. A lock whose pid is gone, or that has none after 5 minutes, is taken over. `tvweb.js`, which carries the version, is moved last, and the script fails when a file is left in its stage, so a move cut short leaves the old version and the next run does it again. Release downloads, the package or the tarball, use the same stall limits as other app installs rather than a 30-second total limit: the tarball is over 22 MB, which GitHub has taken more than 50 seconds to send. No rollback copy is kept for package updates. `--force` still takes the tarball path.

### Download Client Probing
The download requires `curl` or `wget` on the TV. LG's stock `/usr/bin/curl` reaches GitHub on tested TVs, but third-party tools or stripped setups might place modern clients in non-standard paths. To ensure reliable downloads across webOS generations, the updater probes executable binaries in prioritized order:

1. `/media/developer/bin` (Homebrew Channel package directory)
2. `/usr/local/bin`
3. `/opt/bin` and `/opt/usr/bin` (Optware / Entware)
4. `/var/lib/webosbrew/bin`
5. `/home/root/bin`
6. `/usr/bin` and `/bin` (stock system binaries)

A custom client path can also be configured in `config.json` via `"update": { "client": "/path/to/curl" }`.

### Safe In-Place Staging & Rollback
1. **Extraction & Validation**: The tarball is decompressed via Node's `zlib.gunzipSync` and unpacked into `/var/lib/tvweb/.update/`. It validates that the downloaded package contains a valid `server/tvweb.js` declaring the expected release version.
2. **Non-Destructive Upgrade**: Files are copied over `/var/lib/tvweb/`. `config.json`, the ad blocker's hosts file (`adblock_hosts`) and the owner's hosts list (`adblock_custom.json`), staged screensavers, and stopped service lists are strictly preserved.
3. **Rollback Backup**: A complete copy of the replaced version is retained in `/var/lib/tvweb/.previous/`. Running `tvwebctl rollback` (or manually copying `.previous/.` back to `/var/lib/tvweb/`) restores the previous version without redeploying.

---

## Reading installed apps

Each `GET /api/apps` shares one successful `listApps` reply across preloading,
Quick Access, remote buttons and app DNS. These need the original app names
and visibility, which can differ from the launch points. The list lasts for
one request. A missing or empty reply lets each section ask again.

## Installing apps from the catalog

`server/lib/repo.js` merges the Homebrew Channel catalog with `listApps`, and `server/lib/installer.js` runs one install job at a time. The catalog is `https://repo.webosbrew.org/api/apps.json` plus any `apps.repos`, paged as `apps/<n>.json`, cached for an hour, and each entry needs an https `ipkUrl` and a 64-digit sha256 or it is dropped. `/api/apps/catalog` answers the Homebrew Channel's in `apps` and every added catalog's together in `others`, each app naming its catalog in `repo`, so an id in both is listed in each; an install names the catalog in `repo`, and the install status reports it, so the dashboard shows the job on that row. The TV app lists `apps` only. `POST /api/apps/install/repos` adds a catalog, after reading it, or removes one, rewriting `apps.repos`; a GitHub repository page given as the address means `raw.githubusercontent.com/<owner>/<repo>/HEAD/repo.json`. Update detection reuses the updater's version compare, which reads four numeric parts.

### The install service

The call is `luna://com.webos.appInstallService/dev/install` with `{id, ipkUrl: <local path>, subscribe: true}`.

**Completion is `statusValue` 30 with `details.packageId`.** The service does not necessarily send `state: "installed"`, so waiting for that alone can hang on a finished install; both are accepted. Failure is `returnValue: false` (text in `errorText`) or `details.errorCode` (text in `details.reason`).

**`luna-send` is spawned directly, not through `luna.Subscription`.** The subscription's close handler reconnects, and a reconnect would issue the install a second time. The child is killed on success, failure, timeout and server exit. The service keeps working after `luna-send` is given up on, so a timeout (120 s) checks `listApps` for the expected version before reporting a failure. Cancelling is possible only before the install starts; killing `luna-send` does not stop one in progress.

**`dev/install` kills the package's services.** The Homebrew Channel would lose root that way, so the installer refuses it and the dashboard's own package; the updater installs the latter itself, as above.

### Root

Elevation runs `/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service <service>` once per service in the package. The argument is a service name, not an app id, and each name must pass the same id rules as the install. The script is absent without the Homebrew Channel, which is how the installer knows to refuse the option.

A reinstall rewrites the `luna-service2-dev` files that elevation changed, so root is gone after every update. `/var/lib/tvweb/elevated.json` records the services that were elevated, and a catalog update of the package is elevated again for those services whether or not the box was ticked. A `url` or `file` package is never elevated again from it.

### Staging and space

The package is staged in `/media/developer/temp/glasshouse-install/`, not `/tmp`, which is RAM-backed. Free space is read from `df -k` on that directory, since node 0.12 has no `statfs`; the parser accepts BusyBox output, one line per filesystem, and GNU output, where a long device name wraps onto its own line. After the download, twice the package size must be free on top of the staged file, for the installer's unpacking and the installed copy. The check is skipped when `df` cannot be read. The size limit is 512 MB.

### Reading the package

The package is hashed as a stream and read as a stream; it is never held in memory or unpacked to disk. The parser is bounded because the file is untrusted until it has been checked:

* The `ar` archive must hold exactly `debian-binary`, `control.tar.gz` and `data.tar.gz`, once each, every member inside the file. Odd-length members are padded to even, and the last may omit the pad.
* Each tarball is gunzipped as a stream and abandoned once it unpacks past its cap: 1 MB for the control tarball, 2 GB for the data tarball. A header checksum is verified on every entry, at most 20,000 entries are read, and `appinfo.json` may be at most 64 KB.
* A GNU long-name entry (`L` for a path, `K` for a link target, which GNU tar writes for anything over 100 characters) gives the next entry its path or target, and that entry is then checked like any other. One with nothing after it, or two of a kind in a row, is refused as damaged. Pax (`x`, `g`, `X`) and base-256 size entries are refused rather than interpreted, as are entry types other than files, directories and links, and any path that is absolute or contains `..`. A tar that has data after its end-of-archive blocks is refused, and so is an `ar` member of the tarballs under 18 bytes, which cannot be gzip.
* A link (symbolic or hard) is accepted only at least one level inside `usr/palm/{applications,services}/<id>/`, with a target that stays in that `<id>` directory, and no later entry may sit at or below a link's path. The path rules look at names, so a link that left its directory would let a later entry land where they never looked.
* Only `usr/palm/applications/<id>/` and `usr/palm/services/<name>/` are read. Of the data, only `appinfo.json` is kept, plus the first 20 bytes of binaries in a service or an app's `bin/`, whose ELF `e_machine` is compared with that of `luna-send` or node. `uname -m` is not used, because some models report aarch64 with a 32-bit armhf userspace.
* Every app and service id must be the package name or begin with it followed by a dot, and none may be under `com.webos.`, `com.palm.` or `com.lge.`, protected, or already present in a system app directory.

### Job file and recovery

The job state (`downloading`, `verifying`, `awaiting-confirm`, `installing`, `elevating`, `installed`, `error`) is written to `/var/lib/tvweb/install-job.json` at every step. At boot the staging directory is always cleared, and a job file in one of the unfinished states is reported as `interrupted`, which tells the owner to check the app list. The job is not resumed, since whether `dev/install` completed is unknown. An unconfirmed preview expires after ten minutes and its staged file is deleted. `isBusy()` (any unfinished state, including `awaiting-confirm`) stops another install from starting; `isWorking()` (`downloading`, `verifying`, `installing`, `elevating`) is what settings saves, network switches, restarts, the updater and `install-app.sh` wait on, so an open preview holds none of them. An app that came from the LG store (under `/media/cryptofs/apps`) is replaced only with a separate confirmation, since store updates stop afterwards.

### Installing from a URL or a file

`POST /api/apps/install/url` takes `{url, sha256?}` and `POST /api/apps/install/upload` takes the package as the request body. Both come after the Host check and the token check, and both are refused with 403 unless `sideloadVia()` in `routes.js` finds a reason: `apps.sideload === true` (`validateSettings` drops the whole `apps` section, so only `POST /api/apps/install/sideload {enabled}`, the Apps tab's switch, or the file sets it) or a request that carries the token. Without either, that POST has `lib/sideload.js` ask on the TV and answers `asking: true`; `lib/keyguard.js` keeps Glasshouse's own key presses, clicks and Enter from answering. `GET /api/apps/install/status` reports `sideload`, `sideloadVia` (`config`, `token` or `null`) and `sideloadAsk` (`waiting`, `allowed`, `refused`, `unanswered` or empty), which the page follows while the TV asks.

A URL goes through `fetch.validateUrl` (http or https, 2048 characters, no whitespace or control characters) and an optional 64-digit sha256, then `installer.start({source: 'url'})`.

An upload is refused before any of it is read unless:

* the type is exactly `application/octet-stream`, since `multipart/form-data` is a simple request that needs no preflight (415);
* `Content-Length` is present and `Transfer-Encoding` is not (411), and the length is a positive integer (400);
* the length is within the 512 MB cap (413), no job or other upload is running (409) and three times the length is free on the staging directory, when `df` can be read (507).

`postGuard` holds the content type and Origin checks that `readJsonBody` shares. `installer.prepareUpload` makes the checks above, clears leftovers from the staging directory and reserves `upload-<random>.ipk` there; a reservation also makes other installs refuse, since a job's cleanup empties the directory, and lapses after 30 minutes without upload data. The route writes the stream with `req.on('data')` and a `fs.createWriteStream`, pausing the request until `drain`. The file is deleted when the connection aborts or closes early, on a write error, and when the byte count differs from `Content-Length`. On Node 0.12, destroying a stream before its file opens leaves the eventual descriptor alive, so an aborted upload also closes it on `open` and removes the file on `close`. A complete upload is handed over as `installer.start({source: 'file', path})`, which accepts only a path directly inside the staging directory.

The preview carries `source` (`catalog`, `url` or `file`) and the package's sha256. For a `url` or `file` source the page asks again before elevating, naming each service that would run as root, and the confirm request must carry the same list as `confirmRoot` or the installer refuses. `willElevate` tells whether a catalog update will be elevated again from `elevated.json`; the on-TV page offers the root switch for catalog packages only.

### Exclusion

While a job is in a running state, `restartSelf` in `tvweb.js` refuses, which covers every restart path including `controls.doRestartSelf` over HTTP and MQTT. The routes that write the config and then restart (settings save, network access, phone setup) check first, so that nothing is written for a restart that will not happen. The updater, its rollback and `install-app.sh` refuse as well, and a new job refuses while the updater is downloading or installing.

---

## Home Screen Tile Hiding & Cold Boot Sequence

**webOS 2** has neither `blockSystemApp` nor a sam that follows a bind-mounted
`appinfo.json`. There `removeLaunchPoint` on `<id>_default` makes sam delete a
removable preinstalled app's tile itself and add it to
`deletedSystemAppList.json`, which holds across reboots, so nothing below is
mounted. Showing it takes it out of that list, which sam reads only when it
starts: the tile comes back at the next restart of the TV, or straight away
with `allowTileHiding` on, which restarts sam. The ids Glasshouse removed are
kept in `/var/lib/tvweb/launch_points_removed`, and showing all brings back
only those, so an app deleted with LG's own menu stays deleted. It is used by
webOS version, with sam's schemas checked as well (`lib/apps.js`,
`launchPointHiding`): webOS 4 and 6 have the same schemas, but sam does not
remove a built-in app's tile there. 0.175.0 to 0.188.2 went by the schemas
alone, so an app those versions hid this way on a later webOS is still shown
again through that list.

Home screen bloatware tile hiding allows built-in or preloaded system apps (which lack uninstallation mechanisms on the Luna bus) to be removed from the launcher view without modifying the read-only rootfs (`/`).

### Non-Destructive Manifest Bind-Mounts
1. **Manifest Overrides**: For each hidden app ID, `server/lib/apps.js` stages a modified `appinfo.json` in `/var/lib/tvweb/appinfo-overrides/<id>.json` with `"visible": false`.
2. **Multi-Base Probing**: Overrides are bind-mounted over every discovered location for the target app manifest (prioritizing `/media/system/apps/usr/palm/applications` for OTA-updated system apps, followed by `/usr/palm/applications` and flash mounts `/mnt/otncabi` / `/mnt/otycabi`).
3. **SAM Refresh**: SAM (Surface Application Manager) reads `appinfo.json` only when it scans. Glasshouse makes SAM reread manifests in place where the TV has a way, and never restarts it there (#366, #1315):
   - **Configd nudge (webOS 7–9)**: where configd holds LG's `profile.blockedAppList` region list, `samrescan.refresh` (and `sam_nudge` in `50-tvweb.sh`) briefly adds an unused id and puts LG's list back, causing SAM to reread every `appinfo.json` in ~2 s with its PID unchanged. configd keeps that value across reboots, so it stays at LG's value as of the nudge.
   - **webOS 10**: not offered (`tileHidingPossible` in `lib/apps.js`). sam ignores the list there, and refuses `blockSystemApp`, the first half of its other reread, for any app with a launch point ("exist in listLaunchPoint", #366, #1498), as every app offered has.
   - **webOS 11**: hides and restores built-in tiles directly through `applicationManager/updateLaunchPoint` (`hidden: true`/`false`), with no bind mounts, no SAM restart and no experimental switch. LG persists that flag across reboots, so uninstalling Glasshouse restores hidden tiles (and keeps failed IDs recorded for retry).
   Each caller checks `getAppInfo` visibility afterwards. If SAM declines or times out on webOS 7 and later, the change is undone (`hideTile` unmounts and removes the override) rather than restarting SAM. Where neither mechanism exists (webOS 3–6), tile hiding restarts SAM as before (`killall -9 LunaExecutable`, `systemctl kill -s 9 sam.service` with the start limits of SAM and the units that require it cleared, `initctl restart sam` on Upstart TVs such as the B8), since it is the only way SAM reads a mounted manifest there. Apart from it, only Glasshouse Home's switch on webOS 7 restarts SAM, where neither mechanism took (#1412).

### Cold Boot vs. Quick Start+ (Standby)
- **Normal Usage (Quick Start+)**: LG webOS defaults to Quick Start+ (Active Standby / Suspend-to-RAM). When the TV is powered off and on with the remote, the Linux kernel, active bind-mounts, and SAM remain running in memory. The overrides remain intact, and hidden tiles never appear.
- **Cold Boot (Full Reboot / Power Loss)**: On a true cold boot, webOS boots from an early checkpoint/snapshot (CRIU), displaying the Home screen (`com.webos.app.home`) before late userland root hooks run. The Home screen briefly shows the stock tiles for a few seconds until `devmode.service` invokes `/var/lib/webosbrew/startup.sh` &rarr; `run-parts /var/lib/webosbrew/init.d/50-tvweb`.
- `50-tvweb` reapplies the bind-mounts from `/var/lib/tvweb/hidden_apps` and asks SAM to reread in place (`sam_nudge` on webOS 7–9) without restarting SAM. If neither succeeds at boot on webOS 7 and later, the hook unmounts the overrides (`umount -l`) rather than restarting SAM. On webOS 3–6 it restarts SAM once, as before, since a cold boot restores SAM from a snapshot that has already read the stock manifests.

---

## Home Screen Layout

The Home tab's **Home screen layout** switches parts of LG's Home screen off by
changing the home app's own layout file, which the app reads only when it
starts. `lib/homescreen.js` lists one module per home app and uses the first
whose `supported()` says yes; a TV with none has no Home screen section.

**webOS 9** (`lib/homescreen-webos9.js`). The QML home app reads
`home_layoutShelfView.xml` from `/mnt/lg/cmn_data/manifest/` before its built-in
copy. A copy of LG's layout without the parts switched off is written there, and
the home app restarted. Killed, the TV restores the app from its CRIU checkpoint
with the old layout, so the checkpoints in `/tmp/checkpoint` and
`/mnt/lg/cmn_data/checkpoint` are deleted first and the TV makes new ones. The
file survives a restart and a power cut; deleting it puts LG's layout back.

**webOS 10** (`lib/homescreen-webos10.js`, experimental). The Flutter home app
reads `home.xml` from its assets folder on the read-only system and nowhere
else, so an overlay mount lays a changed `home.xml` from `/tmp/glasshouse-home`
over that folder, leaving every other file LG's. The parts are the side buttons
(`globalline`, shrunk to 0 by 0 after the banner: taking it out left the screen
black), the Quick Cards (`qcardList`) and the recommended shelf
(`recommendedShelf`); the banner takes the height of the rows taken out, so the
apps row stays at the bottom, and with the side buttons hidden it also takes
their width and the gap above it, reaching the screen's edges. The banner's text and picture are files in the
same folder: the text is looked up by its English in `i18n`, a symlink to LG's
language files under `/mnt/lg/wee/ui_l10n`, so hiding it lays an `i18n` folder
of its own over the symlink, copied from LG's each time it is mounted with the
two strings blank (added where a file lacks them). The picture is
`images/<size>/bg_banner_img.png`, laid in each size folder LG has, linked
rather than copied since `/tmp` is memory: a small black PNG, or the owner's
JPEG under the PNG's name, which the browser crops within 3840 across to each
shape the banner takes with the side buttons, Quick Cards and Recommended
shown or hidden. The home app fits the picture to the banner's height and
centres it, so one crop fills only one shape: one made with all three hidden
(about 2.2:1 on a C4, webOS 10.2.2) showed as a small window between black
with them back (3492 x 900, #833). The shape shown is sent first and shown; the
rest are kept, and a part shown or hidden mounts the one for the new shape. The home app runs as
`flutter-client -i com.webos.app.home`, so it is found by that argument pair in
`/proc/<pid>/cmdline`, checked again just before it is sent SIGTERM, and other
Flutter apps are left alone; a failed restart is reported to the dashboard. The
mount goes with a restart of the TV, so `reapply()` mounts it again when the
server starts, and does nothing while it is still mounted. The choices and a
copy of LG's `home.xml`, which cannot be read while the overlay covers it, are
kept in `/var/lib/tvweb`, with the owner's banner picture
(`home-webos10-banner-<width>x<height>.jpg`, one for each shape). Offered only on 10.x, where `/proc/filesystems` lists
overlay and the layout is one recognised from #612's dumps, and only once
`allowHomeLayout` is set.

**webOS 11** (`lib/homescreen-webos11.js`, experimental). Shares the Flutter
overlay, language-file, banner-upload, reapply and restart machinery in
`lib/homescreen-flutter.js` with `lib/homescreen-webos10.js`, matching webOS
11's two-page `home.xml` (no `globalline` side buttons; page 0 is `mypage` and
page 1 places `herobanner`, `qcardList`, `appList` and `recommendedShelf`
directly). The parts are **My Page** (`mypage`, dropping page 0 and setting
`pageCount="1" defaultPage="0"`), **Quick Cards** (`qcardList`), **Recommended
shelf** (`recommendedShelf`, moving `autoFocus="true"` onto `appList`), and
**Banner text** (same `i18n` overlay). The banner's picture is stored as ASTC
(`images/<size>/bg_banner_img*.astc`); **Black** lays a 32-byte 5×4 solid-black
ASTC block over each variant, and **Your own** lays the cropped JPEG directly
under the `.astc` names (Flutter's image decoder sniffs JPEG magic bytes). State
and LG's copy live in `home-webos11.json`, `home-webos11-lg.xml` and
`home-webos11-banner-<width>x<height>.jpg`. Offered on 11.x where
`/proc/filesystems` lists `overlay`, the two-page layout is recognised, and
`allowHomeLayout` is set.

**Putting it back.** **Put back LG's Home screen**, switching the experimental
feature off, or `tvwebctl restore-home` before uninstalling, deletes the webOS
9 file or takes the webOS 10/11 overlay away, and restarts the home app.

## Glasshouse Home

`lib/home.js` runs a home screen of Glasshouse's own in place of LG's, opt-in
from the dashboard's Home tab on every webOS version, standalone on webOS 2 to 6, on webOS 8 from 8.4 (`sam` there has `blockSystemApp` without `releaseBlockSystemApp`, and no `profile.blockedAppList`, on an OLED77G3PUA, #1493), on webOS 7 and 10 "webOS TV Lite" builds (on webOS 7 the compositor closes a web app launched under `com.webos.app.home` before it loads; on webOS 10.3.0 the view did not open, for a reason not found), and on webOS 7 where `sam` can be made to read its apps again only by restarting it (an OLED55A26LA on 7.3.0: no `profile.blockedAppList` in its binary and no `blockSystemApp`), since after that restart LG's video output service stops applying each input's picture settings until a reboot (#1698). Elsewhere from webOS 7 it is laid over LG's Home. `lib/compat.js` says where it has been reported working; elsewhere the dashboard warns and links to a report. The view is `assets/home.html`,
opened by a small web app whose files are `assets/home-app/index.html` and its
icons.

At a cold start that page, or the one of the input the TV starts on
(`assets/home-input-app`), can be up 15 to 20 s before the server. Both then
draw the apps and inputs from `early/` in their own folder and open them
through `PalmServiceBridge` (`assets/home-early.js`). `lib/home-early.js`
writes that folder from Home's catalogue each time the view loads it, where it
changed. Under LG's Home's id there is no such folder, as a page there cannot
call the TV's services. A page left for an app or input cannot tell the server
(webOS 4 pauses it), so `watchBootOpen` asks WebAppMgr whether Home's page had
loaded before it opens Home again.

`tvweb.js` loads it and `lib/home-picture.js` inside a `try`: where one of
their files cannot be loaded, the server starts without Glasshouse Home and
logs why, rather than not starting at all. On a G5 a missing
`lib/home-recent.js` had kept the dashboard and MQTT down (#865). Without it,
the server runs `lib/home-takeover.js --release`, as the boot hook does when
sam refuses the takeover, since the boot hook may already have put Glasshouse
Home in LG's Home's place with no server to serve it. The Home routes are not served, and uninstalling from the Homebrew Channel
keeps the server, since it cannot tell whether Glasshouse Home holds LG's
Home's place.

Switched on, that app runs under LG's Home's own id. `lib/home-takeover.js`
stages it in `/var/lib/tvweb/home-takeover` with an `appinfo.json` naming
`com.webos.app.home` (type `web`, `visible` false, `appCategory` `["home"]`
as LG's has it), bind-mounts the directory over
`/usr/palm/applications/com.webos.app.home`, and has sam read it again
(`lib/samrescan.js`): with the nudge on webOS 7 and 9, and with a block and release
of the one app on webOS 10 and 11, which ignore the nudge. Neither `lib/home-takeover.js`
nor the boot hook falls back to restarting `sam` (#366, #1315): if `sam` does not take
the reread on takeover, LG's Home is put back and the switch fails cleanly. The one
exception is webOS 7, where `lib/home-takeover.js` restarts `sam` when it took neither
the nudge nor a block and release: an A2 (webOS 7.3.0) took Glasshouse Home only that
way, as every release before 0.145.0 did it (#1412). On webOS 10 the Home
button opens the default app of the `home` category, which sam takes from that
`appCategory`; without it the button does nothing
([research](development/tv-research/home-and-apps.md#glasshouse-home-on-webos-10-g5-webos-1031)).
A server finding it mounted with a manifest sam has not read, as after an
upgrade or an interrupted reread, checks sam's copy and has it read again. If sam
does not report the home category, LG's Home is put back and the switch fails.
Everything on the TV that means Home opens that id: the
Home button (surface-manager, `hotKey`), Back out of the last app (sam's
`last_input_handler`), waking on Home (`bootManager`), so all of them open
Glasshouse Home, with nothing to correct afterwards and no setting changed
([research](development/tv-research/home-and-apps.md#replacing-lgs-home-under-its-id-webos-922-g3)).
The staged files are rewritten at every server start, so a new release reaches
the page without a remount; the view reloads itself when the server's build
changes.

The order matters. sam tells a native app from a web one by the manifest it
last read, and switching it while the old instance runs leaves it unable to
close that instance or start the new one, with the screen black. So the mount
changes and sam reads it first, and only then is the old instance stopped:
LG's process is killed, or the web page is killed through WebAppMgr's
`killApp` (`closeByAppId` only sends it to the background). Where that
instance was in front, sam's `last_input_handler` opens Home again about a
second later, as the new app.

The boot hook (`50-tvweb.sh`) mounts it again about 25 s into a cold start
(31 to 36 s on a G5), before its other mounts, and stops LG's Home where it has
started by then, waiting up to 4 s for it to close, then ending it: sam marks the
app id closed as LG's process goes, and a page opened under it before then is
lost to sam, with the screen black (#2310). The server does the same at its start, for a hook that did
not run. Until then anything that opens Home opens LG's. With LG's
`homeAutoLaunch` on, bootd opens LG's Home about 14 s into every power-on, so
while Glasshouse Home is on the server switches it off, keeping the owner's
value as `lgAutoLaunch` in `home.json` and putting it back on switching off.
bootd then opens the last input instead. Where it was on, the hook launches
Glasshouse Home once mounted, if the power-on reason is one bootd opens Home
for and the app bootd logged as foreground (`/var/log/bootd.log`) is an input
still in front; it then starts the server without its 5 s wait, as the page
shows the Glasshouse mark until the server answers. Switched back on before
it had powered off, the TV wakes from Active Standby without a boot, so the
server normally opens Glasshouse Home 4.5 s after the wake, while the first
input is still in front. A source choice, standby, switch-off or server stop
cancels that launch, including while the power-on reason is being read.
Auto launch is held off only after a successful takeover; a refused takeover
puts its saved value back. Switching off waits for any pending settings work
before restoring it, and an already-off value needs no write or snapshot.
When Glasshouse Home skips a wake, one `home: wake skipped` line records
the decision, the foreground apps, the input and the power state. The
screen saver age is measured at wake, including time spent in standby.
The auto launch setting and power-on reason are null until checked.
With Quick Start+ on, a power-on resumes the TV with the mount in place, and bootd opens
Glasshouse Home only while auto launch is on, so there the owner's value is
put back, unless the TV starts on Glasshouse IPTV (`startOnIptv`), for which it is
held off all the same; Quick Start+ is read at server start and at each switch on or off,
and an unreadable value, as just after a wake, changes nothing. A C4 (webOS
10.3.1) started on its last input with auto launch on, so where nothing is
held the hook and the wake path read LG's value instead, with the same checks. Where the owner chooses **Hide LG's Home while the TV
starts** (`hideLgHomeAtStart` in `home.json`, off by default, since it outlives
Glasshouse), LG's layout files in `/mnt/lg/cmn_data/manifest` hold an empty
layout while Glasshouse Home has the place, which LG's Home reads when it
starts 5 s into boot and draws as a black screen. A home.json without the key
takes it as chosen where an earlier build left that layout. The files
there before, LG's or the Home screen layout feature's, are kept in
`/var/lib/tvweb/home-takeover-lg-layout` and put back, with LG's Home's
checkpoints deleted so it starts fresh on them, before LG's Home gets its
place back by any route or the option is switched off; `lib/homescreen-webos9.js`
refuses to change the layout while the empty one is in place. With the option
off, a layout that cannot be put back stays kept aside and the place is still
taken. The Home key itself is answered
earlier still, by the remote key filter (`lib/remotekeys.js`), which the
compositor loads from configd before any startup hook: while
`glasshouse.remoteKeys` carries `starting`, a Home press is kept from LG's
filters, press and release, and the filter asks sam for LG's Home's type; while
it is not yet `web` it shows `starting` as a toast, and once it is, it opens
Home and leaves later presses to LG's filters for the rest of the boot. A
`genericTimer` set in the filter's `init()` ends the hold 90 s after the filter
loads, so a TV where Glasshouse no longer runs, with `starting` left in
configd, still reaches LG's Home; the compositor's clock cannot be used, as it
jumps from 2023 when the TV sets it.
Every release clears `starting`, including both SSH recovery commands, so a
first Home press after recovery reaches LG's filters too. A failed configd
write is retried even where the local map already has the requested value.

The ways back to LG's Home (its tile, holding Home, read from `/dev/input` by
the remote-button worker, and a view in front without a heartbeat for 10 s, or
20 s before its first) unmount and open LG's Home. The next app in front, or a
short press of Home on LG's Home, mounts it again. The app in front comes from
the live state's `application` group, which Glasshouse Home starts itself
while it is on, as the MQTT bridge starts the groups only with a broker. The app's own page waits on
black for the server; being LG's Home's app, it cannot open LG's Home itself.
`tvwebctl stop`, and the watchdog after a third restart in ten minutes, run
`lib/home-takeover.js --release`, which unmounts without switching Glasshouse
Home off, so the server takes the place again when it runs.
The first-heartbeat watch is armed after taking Home even when the foreground
id stays `com.webos.app.home`. Switching the screen off ends the watch. A
watch that fires more than 5 s later than it was set for has slept through a
suspend, and gives the view the first heartbeat's 20 s rather than calling it
hung. A failed layout restore retains its backup and
reports failure for a later retry.

Earlier builds made a separate app, `com.tvweb.home`, the TV's Home
through `defaultApps.home`, the start-up app settings and the remote key
filter. At start, `cleanLegacy` puts back each of those that still names it
(the start-up app as the old snapshot had it, or Live TV), clears the key
filter's Home, and removes the app once nothing has it open. The old app's
appinfo keeps it running in the background after it is left, so its page is
closed through WebAppMgr's `killApp` first; removal still waits until sam no
longer lists it as running.
The snapshot and old app are kept until settings and key restoration succeed;
snapshot values for an earlier Home or idle app are restored too. Switching
off repeats this cleanup, including from the SSH recovery command.

The layout lives in `home.json`, shared by the Home tab and the view's arrange
mode, and is re-read when the file changes, so `tvwebctl
restore-glasshouse-home` over SSH is seen by a running server.

The apps, inputs, channels and cards the rows are built from are kept as last
read in `home-lists.json`. Just after the server starts, every luna call waits
its turn 150 ms apart (`lib/children.js`), and a view opened then waited 7.9 s
for its first catalogue on a B8 (webOS 4.4.3). The catalogue and Last watched
answer from known lists and refresh them after the reply if expired (30 s;
10 minutes for channels). The channel picker and tile actions wait for an
expired in-memory list to refresh. One read runs per list, and a failed read
keeps it. Waiting for those reads made a catalogue take 0.5 s on a G3
(webOS 9.2.2), ten luna-send children in turn. A changed list bumps
`layoutVersion`. A catalogue reports the version from before it started, so
the next heartbeat still picks up any change made during the read. A tile
that fails to open asks for the catalogue at once, as it may be for an app
removed while Home was away. The catalogue takes
the layout and wallpapers from `viewStatus()`, which makes no luna calls, and
carries `rev`, a hash of everything in it but `layoutVersion`: a view that
already has that rev applies nothing again. Inputs with no signal are marked
on copies of the cached list, so the list does not differ from every read.
The guide on the Channels row is answered from its last read for a minute.
After that, it is answered from the last read, and read again behind it, only
while that read has a programme on for every picked channel; otherwise the
reply waits for a new read, one call per channel in turn. LG can answer with
no programme for a channel for minutes (BBC One for about ten on a G3, webOS
9.2.2), and an answer from memory would leave it blank a minute after LG has
one. The storage manager's media servers are kept sorted, since it lists
them in a new order at each read and a reordered list would reload the view. While Glasshouse Home is on, the boot hook starts the
server without its 5 s wait: on webOS 4 the Home key opens the view (25 s into
a B8's boot) before webosbrew runs the hook (41 s).

A row set to Last opened (`sort` in `home.json`) is ordered by
`home-recent.json`, the time each tile id was last opened. sam's foreground
app gives apps and HDMI inputs, an input as `hdmiN`, which counts for every
device on it; a device's own tile records that device and keeps the input
switch it causes from counting for the others. Live TV's channel is read from
`utp.boot/getLastChannelId` when Live TV leaves the foreground, since changing
channel within it changes nothing in front, and when the catalogue is asked
for while Live TV is still in front: on a G3 the view asks about 0.2 s before
sam names it. The catalogue waits for that read. Otherwise the TV tile and
what was last on take the channel from the last read. Only rows set to Last opened are
recorded, and a row going back to its own order is forgotten.

A return to the view comes as a relaunch, the page shown again, or both, in
either order; it runs once, and a second event within 2 s with no key
pressed between takes only the relaunch's parameters (a guide or channel
asked for), since running it again would close a guide the relaunch had just
opened. A relaunch that came while the page was hidden has the wallpaper and
the live preview follow once it shows. The view has one catalogue request out
at a time, answering every caller; a heartbeat that finds the layout changed,
or a closed channel picker that added channels, waits for a request sent
after it, not one already out. What was last on and the two guides redraw the
rows only when their replies changed, besides once a minute for the progress
bars, and a redraw replaces only the rows whose markup changed: on a G3
(webOS 9.2.2) every row replaced took 130 ms, at each programme change in the
guide.

Where Back stays on Home, it opens the same app switcher as the remote
shortcut. Home and the Input bar share the view in `assets/inputbar-app/switcher.js`.
Home asks with `home=1`, and `channelLast` in `lib/home.js` then adds the IPTV channel
watched last, behind the cards that came to the front since (`cardTimes`). One
watched in Glasshouse IPTV with no other app since is first.
`lib/app-switcher.js` combines recent destinations and running apps with
`com.webos.service.recent/listRecents` or the webOS 4 snapshot directory. Removing a card stops its app on
webOS 9.2 but not on webOS 10.3, so Glasshouse first stops the selected apps:
`closeByAppId` for native apps, WebAppMgr's `killApp` for web apps. It checks
that they have left `running` before removing their cards with `removeRecent`;
a refused or unconfirmed stop keeps the cards for retry. Close all acts only
on the offered list, leaving Home and any newer cards alone
([TV-RESEARCH](development/tv-research/home-and-apps.md#lg-homes-recent-apps-g3-webos-922)).
A card shows the app's snapshot, or its splash where the TV has none since it
restarted. Pictures are served only from the paths the last list named, and an
app is opened or closed only while it is on the list. Snapshot responses use
`private, no-cache` caching, and each card's picture address carries a version
from the file's path, size and modification time, so an unchanged picture is
revalidated (a 304) rather than downloaded and decoded again. Back cancels a pending panel load; returning Home
discards replies from the previous visit. OK acts once on release.

Left of any row's first tile is a search mark in the gutter, and OK there
opens a panel to search films and series. `lib/home-search.js` asks `com.webos.service.nlpmanager/search`, the
service LG's own Search (`com.webos.app.voice`) asks, as a subscription; a
one-off call is refused with `NLP invalid parameter`. It answers from LG's
catalogue in under a second on a G3, one result for each title on each
service, with the service's app id and an item id. Results for apps the TV
does not have are counted, not shown; the same title and kind within a year
on several services is one title, since each service dates it differently.
Opening one asks `com.webos.service.sdx/send` for the item's detail, whose
`exec_id` is the id the app knows the title by, and launches the app with
`replaceParams.deeplinkingParams`, which applicationManager puts into the
app's own `deeplinkingParams` template in its `appinfo.json`
([TV-RESEARCH](development/tv-research/home-and-apps.md#lgs-search-and-deep-links-g3-webos-922)).
For a series, item detail names the latest episode, so
the start is found instead: the `advanced` detail lists the seasons
(`season_list`) and a season's lists its episodes (`tab_episode`). Prime
Video and HBO Max open at the first season's page; other apps, whose season
links do not open (Disney+) or which have only playback links (BBC iPlayer),
play the first episode. Apple TV and Netflix list no seasons and keep LG's
link. An LG item id less its first `|` and LG's service tag (`AMAZON_`) is the
app's own id, used where the detail names none. webOS 4 lists the same
titles with neither a type nor an item id: the type is the category each is
listed under, the item id its `content_set_id|content_id`, its detail comes
through `sdp_secure` where `sdp_onnow` does not answer, and the id is put
into the app's template from `getAppInfo`, as LG's Search there does. Trailers are never listed or
opened: LG marks none, and lists Prime Video's sneak peeks as films and its
trailers as episodes, so a title or episode is taken for one by a promo word
(trailer, teaser, sneak peek, preview, first look) with a running time of 15
minutes or less, or, without one, ending the name or before its colon or
dash; Trailer Park Boys and Trailer War stay. `search` in `home.json`, off by
default, switches search on and off: while off, no rail is shown and both routes refuse before asking
LG. Only a title and app from the last search can be opened. Both calls go to
the host sdx names in its request headers for `sdp_nlp` and `sdp_onnow`
(`GB.nextlgsdp.com` on a G3 in the UK). Each unresolved service host is
retried each minute, even when the other service has answered. `privacy.blockedBy` checks that host
against the names the ad blocker's table holds, not the tier: the SDP clock
wait leaves it reachable on Everything, and an uploaded list can block it on
Ads & telemetry. While it is blocked the layout carries `searchBlocked`
(`{ host, by: 'level' | 'list' }`, not saved), the view hides the rail, both
dashboards grey the switch with a note, and both routes refuse. With a Jellyfin server
saved, `unavailable` returns null instead and `find` asks only the servers. The state is
part of `layoutVersion`, so a view already showing reloads within a
heartbeat when the blocker changes. The view searches 0.4 s after
typing stops. Back on the TV's keyboard closes it without the page seeing the
key; the `keyboardStateChange` event on the document says so, and the titles
take the focus. A return from an app opened in the panel comes as both a
relaunch and the page showing again, and keeps the panel open for 30 minutes
unless the heartbeat's `sleeps`, the times the screen has gone off since the
server started, has changed.

Only the current search may replace the launch list, including while its app
list is still loading; an empty answer clears the previous targets. The view
clears previous titles as soon as the text changes, before the typing delay, and waits for the new reply before
Enter focuses its results. A failed query can be retried with Enter. An app
launch holds further selections until it answers, and its late reply is
discarded if the panel has closed. Each detail read and the final launch recheck
the Search setting and blocker, so a pending lookup stops when either refuses.
Search requests allow 12 seconds for the
server's 10-second limit; launches allow 20 seconds for sequential detail reads.

### Custom launchers

`lib/home-launcher.js` puts another page in the view's place; everything that
gets the view in front of the TV is unchanged. The app in LG's Home's place
(or `com.tvweb.home` on webOS 2 to 6, refreshed on server start once it is not in front) opens
`/assets/home.html` as before, and while a launcher is chosen
and Glasshouse Home is on, the server answers that with a redirect to
`/home/launcher/`. The heartbeat's reply carries `launcher`, a revision that
changes with the choice or a new upload, so the page in front reloads into the
right one within a beat.

Glasshouse Minimal is one of these, built in: `assets/home-minimal.html`, served from
Glasshouse's own files with the same script added, offered on every TV and
never removed. Each other launcher is unpacked to
`/var/lib/tvweb/home-launcher/apps/<id>`, with `launcher.json` naming those
kept and the one chosen. Zips and `.ipk`s are read
in JavaScript, the `.ipk` with the installer's ar and tar readers, as not every
webOS has `unzip`. Paths outside the folder, links and native apps are refused.
The start page is served with `/assets/home-kit.js?v=<release>` added first in
its head: the release in the address because the TV's browser keeps scripts a
day, and a launcher written against a newer kit would meet an older one. The
kit sends the heartbeat (and on webOS 4 closes the page when switched off or
two minutes behind another app, as the view does, unless it was loaded ahead
and has not been shown yet) and defines
`window.Glasshouse`. A web address opens in a frame of `assets/home-web.html`,
which carries the kit, so the site never runs as the Home app.

The Home key with the view already in front launches nothing on webOS 9 (a
C2), so the server launches the view again on a short press there, which
reaches the page as `webOSRelaunch`; the kit's `onHome` passes it on. On
webOS 4 a view that stops answering is closed with WebAppMgr's `killApp`
before it is launched again, since a launch while it runs only brings back the
page it is on.

## Apps kept ready in the background

webOS's preload manager keeps apps loaded so they open quickly, including ones
never opened. On an OLED65CXPUA (webOS 5.6) YouTube, Prime Video, Netflix, Vudu
and the browser held about 660 MB, and an app closed was loaded again in about
15 seconds (#624).

Its list is configd's `com.webos.service.preloadmanager.supportAppList`, one
entry per app with `isEnabled`, read when the preload manager starts. A B8
(webOS 4.4) has 9 entries and a C2 (webOS 9.2) 21, most of them LG's own apps;
several name apps that are not installed. `lib/preload.js` offers the installed
ones LG preloads, leaving out Home, Live TV, the guide, the HDMI inputs, screen
sharing, AirPlay, voice search and the web app container.

Switching one off writes the list back through `setConfigs` with that entry's
`isEnabled` false, which outlives reboots and app launches, and calls the
preload manager's `setPreloadPolicy`, which takes effect at once but is lost
when it restarts. The preload manager is not restarted, and nothing is closed:
an app already loaded stays until it is next closed or the TV restarts (B8).
configd keeps a written list as a user-defined value with no call to remove it,
so the list is written only once something is switched off. Each app's own
setting from before the first change is kept in `/var/lib/tvweb/preload.json`
for switching it back, and at start the apps switched off are put back off if
the list has lost them, as after a firmware update.

On an OLED48C5PUA (webOS 10.3) the stored list alone does not hold. Each time
the TV is switched on from standby the preload manager reports every app as
`isEnabled` true again, while configd still returns false for the apps switched
off, and 4 seconds later it loaded YouTube. A `setPreloadPolicy` sent while the
TV is on lasts through standby and is gone at the next switch-on. So the server
sends `setPreloadPolicy` again for each app switched off, at its start and at
every switch-on. Sent within a second of the TV reporting Active, it left
YouTube unloaded.

A cold boot is a switch-on too, and there the server is late: on a B4 (webOS
10.3.2) with Quick Start+ off, the preload manager loaded Netflix 59 s and the
browser 61 s in, both switched off, while the server started at 52 s and sent
its switches one by one from 58 s (#1374). So the boot hook sends them first,
in the background, all at once as soon as the preload manager answers, before
it starts the server; on a C2 (webOS 9.2.2) that was 6 s after the hook began.
Each call has a 5 s timeout (`luna-send -w`), since the C2's preload manager
never answers `setPreloadPolicy` and `luna-send -n 1` would wait for ever.

The two lists can disagree: on an OLED55B46LA (webOS 11.2.0) configd had
YouTube, Netflix, LG Channels, the browser and Prime Video `isEnabled` false
while `getPreloadPolicy` had them true. So an app in configd's list that the
preload manager has enabled and allowed is offered too. One switched off that
way is listed under `live` in `preload.json`, so that switching it back enables
it in the preload manager and leaves configd's value alone.

`/var/preferences/webos-preload-manager-conf.json` is not used: the preload
manager writes an app back into it about 3 seconds after the app comes to the
foreground, and preloads it regardless when the file is read-only.

---

## Background Services & Debloating Safety

The debloating engine (`server/lib/services.js`) manages background system daemons using transient systemd unit masks (`/run/systemd/transient/<unit>`) and Upstart controls. Any background unit considered for inclusion in `CATALOG` must be verified against webOS boot-time dependency graphs and ActivityManager definitions.

### Forbidden Service: `tvdataexchanger` (Hotel / USB Channel Cloning)

`tvdataexchanger` (`tvdataexchanger.service`) must **never** be added to the debloat catalog or disabled on webOS.

* **Symptom When Disabled**: The TV powers on, UI and audio function normally, but the display video plane remains completely black and muted (`sink: MAIN, muted: true, connected: false`) when launching media apps (YouTube, Netflix, HDMI).
* **Root Cause**:
  1. `/etc/palm/activities/com.webos.service.tvdataexchanger/activity-com.webos.service.tvdataexchanger.json` statically registers an activity with `"foreground": true` and `"continuous": true` that triggers on `luna://com.webos.service.tvpower/power/getPowerState` during `"Prepare Power On"` and `"Prepare Resume"`.
  2. Because the activity is marked `foreground: true`, ActivityManager treats this as an essential foreground transition barrier.
  3. When `tvdataexchanger.service` is masked by systemd, the Luna callback (`luna://com.webos.service.tvdataexchanger/startPowerOnDefault`) fails or hangs.
  4. On webOS 9 and later (e.g. LG G4), this failure stalls the power-on handoff to `com.webos.applicationManager`.
  5. As a result, `videooutputd` never receives a matching `vssForegroundAppId` from `getForegroundApps`. In `videooutputd`, the `MAIN` sink starts muted at boot and only unmutes when the connecting app matches `vssForegroundAppId`. With the foreground state stalled at `unknown`, `videooutputd` holds `muted: true` indefinitely.
* **Why Disabling Offers No Benefit**: On consumer/retail TVs where Hotel Mode is disabled (`enableHotelMode == 0`), `tvdataexchanger`'s power-on handlers (`CHotel::loadAvSettings()` and `CHotel::runAspectRatio()`) abort immediately. It does not touch AV settings or display configurations on consumer sets, uses negligible RAM (~1.8 MB), and consumes 0% CPU after boot.


### Forbidden Service: `alwaysready` (Always Ready Ambient Mode)

`alwaysready` (`alwaysready.service`) was on the list until 0.73.2 and is now retired the same way.

* **Symptom When Disabled**: On an OLED65C4PUA (webOS 10.3.1, firmware 33.31.68), the native Plex app showed video stretched vertically. Switching the service back on and rebooting restored the aspect ratio (#374).
* **Why Disabling Offers No Benefit**: It saves about 3 MB of RAM. The Always Ready screen itself is switched off with the **Always Ready** setting under **System &rarr; Power** (`lifeOnScreenMode`), which leaves the daemon in place.
* **Migration**: `services.init()` drops both retired IDs (`RETIRED`) from `disabled_services.json`, removes their masks under `/run/systemd/transient`, starts them and rewrites the boot hook. The reported Plex fault cleared only after a reboot with the service running.
---

## Screensaver Staging & Boot Persistence

Custom QML screensavers are staged in `/var/lib/tvweb/screensaver` and bind-mounted over `/usr/palm/applications/com.webos.app.screensaver`.

* **Picture frame screen saver** (id `art`, so settings and files keep their `art` names): `lib/art.js` keeps the settings (`/var/lib/tvweb/art.json`), the owner's pictures and the paintings fetched ahead. The QML asks `/api/art/next` for each picture, through the `art` placeholder (`__TVWEB_ART__`, only for Glasshouse's own, as it carries the token), and is handed an address on this server, `/api/art/image`, never the museum's: Qt's network stack on webOS 4 cannot reach most HTTPS sites, so the TV's curl or wget (`lib/fetch.js`) fetches each painting and the file is checked as a JPEG before it is served. The answer also carries the minutes, fit and label settings, so a change applies without restaging. A collection is a query of the Cleveland Museum of Art's API (`cc0=1&has_image=1&type=Painting` and a department) at a random offset; its print image, 3400 pixels on the long side, is decoded at 1920 × 1080 by the `Image`'s `sourceSize`. Two are fetched ahead (`art-cache/queue.json`); the one on screen and the one fading out are kept, and the last 60 are not picked again. A Rijksmuseum collection is a year span: a random year's paintings from `data.rijksmuseum.nl/search/collection?type=painting&imageAvailable=true&creationDate=<year>`, and one object read as Linked Art from `id.rijksmuseum.nl`, whose `subject_of` carries a IIIF address on `iiif.micr.io` where it is marked public domain; it is fetched at `full/!2400,1400`. The title and date are its English names; the painter is `carried_out_by`, or for an attribution the English creator statement. Network folders are `lib/dlna.js`: an SSDP M-SEARCH for `MediaServer:1`, the description at each LOCATION read for the ContentDirectory control address, and `Browse` with `BrowseDirectChildren` for a folder, its DIDL-Lite read for containers and `object.item.imageItem` items with a JPEG `res`. Only private IPv4 and link-local addresses over HTTP are spoken to. A folder is saved with the server's UDN and description address; where the server no longer answers there, or answers with another UDN, it is looked for again by its UDN. A folder's listing is kept for 10 minutes. Pictures fetched may be up to 8192 pixels on a side and 12 MB, decoded at the screen's size; `autoTransform` turns a photo as its EXIF says, so the saver's `Frame.qml` imports QtQuick 2.5. ESA/Webb and ESA/Hubble have no API. Webb's collection is its `pictureofthemonth`, `nebulae` and `galaxies` categories, with titles of diagrams, annotated ("compass") versions, illustrations and telescope pictures left out; Hubble's is its Picture of the Week (`/images/potw/`, 20 a page, sized from each image's page), as its archive categories hold test charts and diagrams. A random page of an archive category (`/images/archive/category/<cat>/page/<n>/`, 50 images in a `var images = [...]` list with their sizes) gives an image of a shape for the screen, its own page gives its credit line (`class="credit"`), shown whole or the image skipped, and `cdn.<site>/archives/images/publicationjpg/<id>.jpg`, 4000 pixels on its long side, is fetched. Wikimedia Commons is searched with `deepcat:"Featured pictures of <topic>" filetype:bitmap` at a random offset (search stops at 10,000), ten at a time with their `imageinfo` and `extmetadata`; a JPEG whose `License` is `pd`, `cc0`, `cc-by-*` or `cc-by-sa-*` is taken, at its 1920-pixel thumbnail (Wikimedia serves set widths). Pictures whose licence asks for credit carry `mustCredit`, and both views keep a small credit line up while the label is not. NASA's own image library was left out: its records mix public domain with third-party processing under its own copyright, with nothing reliable to tell them apart, and ESA's archives carry its telescopes' images under one licence. The Met was tried and left out: its image server answers non-browsers with a bot check. On a B8 the screen saver takes about 0.3% of one core and 41 MB. Previous and Next: the last five shown are kept (`history`, their files with them), and `go(dir)` raises a command sequence that the screen saver and the No Signal screen ask `/api/art/command` for every 1.5 s; a new one asks `/api/art/next?dir=prev|next`. A view asking within 6 s counts as on screen, which the dashboard shows. While the No Signal screen asks, `remotebuttons` is wanted as `art` and KEY_LEFT (105) and KEY_RIGHT (106) step it; a screen saver cannot be stepped from the remote, as tvpower ends it on the key.
* **Screen saver folders**: each screen saver is a folder with a `saver.json`, read by `lib/screensavers.js` from `assets/screensavers` (Glasshouse's own) and `/var/lib/tvweb/screensavers` (added on the TV, which an update leaves alone). The folder's name gives the id; for an added one Glasshouse prefixes the id, not the folder, with `user-`, so it never clashes with one of Glasshouse's. The folders are read again whenever the tab asks for the list or a screen saver is picked. Picking one copies its whole folder into the staged `qml/`, its main file as `main.qml`, filling in only the placeholders its `uses` names. Home Assistant's select is built from the same list when discovery is published. The format is in [SCREENSAVER-DESIGN.md](development/SCREENSAVER-DESIGN.md#screen-saver-folders).
* **Screen savers' own settings**: `lib/saversettings.js` reads `settings` from `saver.json`, in the format launchers and add-ons use (`lib/settingfields.js`, drawn by `assets/ui/settingfields.js`), and keeps the owner's changes per screen saver and option in `/var/lib/tvweb/screensaver-settings.json`. They follow the option's value in `__TVWEB_CHOICE__` rather than having a placeholder and a `uses` of their own, which an older Glasshouse would refuse; a `multiselect`'s are joined with commas, which no option's value can have. Values are checked against the setting's list or limits when saved and again when read, as they are written into QML. Saving one writes the staged main file alone while the saver's other files are as staged. A saver on screen polls `GET /api/screensaver/choice?saver=<id>` (token or a request from the TV) for the string as it is now. A saver's `previewPage` is served from `/saver-preview/<id>/` without a token, under a `sandbox` policy that allows scripts alone, and shown in a sandboxed frame.

* **Homebrew apps' screen savers**: an installed app in `/media/developer/apps/usr/palm/applications` with `assets/screensaver-main.qml` (Custom Screensaver, both Aerial apps) or `assets/screensaver.qml` (Idlegif) is listed as `app-` and its app id, named after the app, its QML checked like an added one's. These apps bind-mount that file over LG's `qml/main.qml` themselves, which does nothing where LG's screen saver is Flutter (webOS 10 and later), and picking anything here unmounts it (#1067). Picked here, only the QML is staged: each loads its other files by their full path in its own folder or `/var/lib/webosbrew`. A marker naming one whose app has gone puts LG's back at the next restage, at start or after an app is removed from the Apps tab.

* **Screen savers that play video**: where LG's screen saver is Flutter (webOS 10 and later), screenmanager ends a screen saver as soon as it sees full-screen video, within a second of an Aerial video starting on a G5 (webOS 11.2), unless the app is in its manual mode. webOS 9 does it too, 0.5 to 0.9 s after Aerial started on a C3 (webOS 9.2.2), so it is handled the same way there. Each staging, which includes the one at the server's start, sends `com.webos.service.screenmanager/setScreenSaverMode` for `com.webos.app.screensaver`: `manual` where a QML file of the screen saver imports `QtMultimedia`, `auto` otherwise and for LG's own. An app's other QML files are read for this, though only its main one is staged: not its `node_modules`, and no further than 1000 entries of its folder, which is the app's to fill (Aerial's 552 are listed in 13 ms on a G5). Every staging rather than once, as Aerial's own page for these TVs sends it at every start, its source saying that screenmanager keeps it in memory until it restarts. screenmanager may not be up when the server starts at boot, so `manual` is asked for up to six times, 10 seconds apart. A G3 (webOS 10.3) ended one tvpower started all the same, 2.4 to 2.6 s after the start, as its first clip reached the decoder, with `manual` set just before. So where LG's screen saver is Flutter, while a screen saver that plays video shows (a web one, or a QML one that plays video), the remote's keys are watched, and if tvpower leaves Screen Saver within 6 s with no key or pointer since it started, the app is launched again directly, as for a refused request: tvpower stays Active under it, so nothing ends it, and a key closes it.

* **Now playing card**: `lib/nowplaying.js` keeps the Screensaver tab's settings (`/var/lib/tvweb/nowplaying.json`: on, the media players, seconds). While it is on with a player picked, staging puts `assets/nowplaying/GlasshouseNowPlaying.qml` beside the saver's `main.qml` and the card as the last child of its root, above the brightness layer (`withNowPlaying` in `lib/screensavers.js`), or `assets/nowplaying/nowplaying-web.js` before a web saver's `</body>`; switching it on or off stages the screen saver again. The card asks `GET /api/nowplaying` every 2.5 s, which reads the players through `lib/haentity` (its socket keeps them current) and calls a song news only when a player's title and artist change between two polls; polls more than 20 s apart start over, so a song already playing as the screen saver starts is learnt, not shown. A new song must stay playing for 2 s (the next poll) before it is news, and is held back again whenever the player reports a new `media_position_updated_at` with `media_position` no further on: a Sonos speaker says `playing` at position 0 while Spotify Connect hands a song over, before anything plays. The answer gives the position counted on to the moment it is sent, not to when the song was announced. The same song from another player within 15 s is not news again (a Sonos group). The cover is fetched once, through Home Assistant's `/api/media_player_proxy/<entity>` with the token, held for that song and served at `/api/nowplaying/cover`; the answer waits up to 4 s for it so the card fades in whole. A player that is paused, plays the TV's own sound (`source: TV`) or has no title shows nothing.
* **Cold Boot vs Quick Start+**: On Quick Start+ suspend-to-RAM, active bind-mounts persist in memory. On a cold boot (such as after the 4-hour OLED Pixel Cleaning cycle or extended standby on webOS 9 and 10), `/var/lib/webosbrew/init.d/50-tvweb` re-applies the bind-mount if `/var/lib/tvweb/screensaver/.tvweb-screensaver` is present.
* **Making sam read the new manifest**: sam reads an `appinfo.json` only when it scans, and where LG's screen saver is Flutter (webOS 10 and later) ours changes the app's `type`, so sam has to read it again or the launch goes to the wrong runner. `ensureScreensaverRunner` in `lib/screensavers.js` and the boot hook try two things in turn: `applicationManager/blockSystemApp` followed by `releaseBlockSystemApp` for the one app (`samrescan.rereadApp`; the block adds `"forceBlockSystemApp": false` where the TV's `applicationManager.blockSystemApp.schema` names it, as webOS 11.2 requires; on a C5 on webOS 10.3.1 sam reported the new type within the second and kept its pid), then the configd nudge below (webOS 9). They never restart sam, the restart behind the black-picture reports in #366, which they used to fall back to, except on webOS 2: its sam can neither reread one app nor be nudged, so there it is restarted (`samrescan.restart` at a switch, `initctl restart sam` in the boot hook), which a 49UF850V (webOS 2.2.3) took each time. Custom screen savers are on by default on webOS 2 as well as webOS 10 and 11. Its Qt is 5.2, and a saver that imports or sets anything newer makes `qml-runner` exit, leaving the picture under the screen saver on screen; there the saver is staged as `qml/glasshouse-saver.qml` under a `main.qml` (`assets/screensaver-fallback-webos2.qml`) that loads it and shows a dim, moving clock where it fails to load. A switch to one of ours that sam has not taken is undone (unmounted, staged files cleared) and answered with an error, and a switch back to LG's is answered as taking effect from the next restart; the boot hook unmounts ours likewise. A running screen saver is relaunched after either, since neither stops it. The release goes out even when the block got no answer, which may still have been a block sam made, and on a TV whose stock screen saver is not QML the boot hook releases it once at every boot, so a run cut short between the two calls cannot leave it blocked. Custom screen savers are on by default on webOS 10 and 11 (#768) and stay held back on webOS 12 and later unless `allowExperimentalScreensavers` is set; the version is read from `/etc/issue`.
* **Music highway's sound**: `lib/audiolevels.js` serves `GET /api/audio/levels` (token or a request from the TV) as `{ok, silent, level, bands[8], beats, hits}`. The first request starts `arecord` on the mixer's "App" capture device, found in `/proc/asound/pcm` (`hw:0,10` on an OLED55A19LA, webOS 6.5.3), at 48 kHz stereo, through `children.launch`; it is killed 3 s after the last request, and a failed start is not retried for 10 s. Every four frames are averaged to 12 kHz mono, and every 256 samples a 512-point FFT gives eight bands from 30 Hz to 6 kHz, each scaled by a peak that sinks over a few seconds. A beat is bass (to 160 Hz) at 1.45 times its average over the last second, at least 250 ms after the last; a hit is spectral flux above 640 Hz at 1.8 times its average, 300 ms apart. Only the last 512 samples are held. The screen saver asks for it with `"audio"` in `uses`, which only Glasshouse's own are given, as the address carries the token, and polls it 15 times a second. With it showing on the OLED55A19LA, the server took 4-6% of one core and `arecord` 7%. webOS 4 lists no capture device to ALSA: there `lib/soundcapture.py` reads the audio driver's own, `/dev/lg/acap0`, a copy of what the decoder in use plays (`docs/development/TV-RESEARCH.md`). It writes 16-bit stereo at the decoder's own rate, measured as the driver does not give it, and names the rate on stderr so that the beat's clock is right. That sound is read before it is heard, by anything from nothing at the start of a stream to over 2 s, so the reader holds each piece and writes it 200 ms before it is heard: 0.7 s after the TV reaches it, from the piece's own play time and the stream's start in the kernel log (to which the reader writes a line of its own now and then to tie the clocks), or 0.21 s after it is read for a tuner's. The answers are what is heard at that moment, and with `?for=radio` also carry `next`: the readings of the coming 200 ms, as `[when, level, beats, bands...]`, which the wireframe radio screen draws each at its time. `?for=wave&since=<n>` is the waveform radio screen's: `cols`, the columns after number `n` of 5 ms each, as two hex digits (how far the sound goes from the middle, against how loud the music is), with `at`, when the first of them is heard. They are worked out from the 12 kHz samples only while it is asked for, and the last three seconds are held. A driver that refuses its calls is not asked again until Glasshouse restarts.
  `music` in the answer comes from `lib/beattrack.js`, fed each frame's log-magnitude rises in three bands (to 150 Hz, to 2.5 kHz, above) and its time on the capture's clock: the earliest bound of when each chunk's last sample was taken, allowed to creep 1 ms a second. Every 0.5 s the last 8 s of onsets, less their trailing half-second mean and spread over three frames, are autocorrelated over 70-180 BPM; a lag scores its own correlation and half that at twice itself, less half that at a third of itself (three eighth notes line up there, a beat in duple metre does not), weighted toward 120 BPM. A new tempo replaces the old after 8 estimates in a row (16 during a breakdown or build), never when it is 4/3, 3/4, 3/2 or 2/3 of it, and a switch starts the sections afresh, as a crossfaded new song. Double or half the tempo replaces it after 4 in a row if nearer 120 BPM, keeping the beat clock's phase and learning beat 1 and the pattern again: a song at 160.7 BPM had run at 79.6. A comb over the last seconds gives the phase, moved half a beat where the lows are 1.3 times stronger there, as an open hat between the kicks can outdo them; the beat clock moves 0.4 of the way to it (a fifth of that in a breakdown or build), 3% of the error per beat goes into the period, and each autocorrelation pulls the period a tenth of the way to its own, the period kept within 4% of the tempo the lock began with and left alone in a breakdown. Each eighth note is scored per band against a sinking peak into an 8-slot pattern; beat 1 is where claps fall either side of it and crashes and rises fall on it, changed after 8 beats in a row. Each bar's bass against the 75th percentile of the last 16 bars outside breakdowns gives the section: two bars in a row under 0.3 a breakdown, over 0.6 again a drop if the breakdown lasted 4 bars (back to the groove if not), a breakdown with rising hats a build, and back to the groove with the bass reference cleared after 24 bars of either. A breakdown, from its first quiet bar, or a drop starts an 8-bar phrase, and `barsToDrop` counts to the 8th or 16th bar after a breakdown began. Over eleven recordings of Spotify (88-161 BPM; techno, electro, drum and bass, pop), beats predicted 2.5 s ahead were within 70 ms of the reference half-beat grid 72-96% of the time, against 37% of beats for the earlier bass threshold; on the first, the breakdown, build and drop were found where they were, the drop 16 bars after the breakdown. The screen saver places each block by how long it has left at a block speed that changes by at most a third of itself a second, so a new section never makes the blocks on their way jump; the beat's surge and the drop's rush move only the road and the camera. When the beat count or tempo jumps in a way the clock does not explain (a move to half the tempo halves the count), the saver plans and pulses by the new count at once: waiting for it to reach the old one left the road empty for about 90 s.
* **Reverting to Stock**: When the user selects "LG default" (`stock`), `screensavers.setScreensaver('stock')` unmounts the live overlay and deletes `.tvweb-screensaver` along with all staged files. Without this cleanup, the boot hook would see the stale marker file on cold boot and re-mount the previously staged screensaver. `screensavers.init()` also auto-heals any orphaned marker files if the live screensaver is currently stock.

---

## PicCap

The server asks PicCap's service only where `/media/developer/apps/usr/palm/applications/org.webosbrew.piccap` exists and webOS is version 3 or later, so a TV without it or running webOS 2 starts no `luna-send` for it (querying PicCap's native service on webOS 2 stalled the Luna bus and tripped a watchdog reboot, #746). For Home Assistant it polls every `piccap.pollIntervalMs` milliseconds (30 seconds by default) while MQTT is connected and the `piccap` entity is not switched off in the entity settings. An old `"piccap": {"enabled": false}` is turned into exactly that at start-up, and the key removed. Telemetry includes boolean `piccap.power` while PicCap answers; the bridge publishes retained `ON` or `OFF` to `<prefix>/state/piccap/power`, and `<prefix>/command/piccap/power` accepts `ON` or `OFF` when `allowControl` is enabled. Discovery carries the `piccap` switch only while a status check has answered, and is republished when that changes. `/api/stats` adds `piccapCapture: {running}` where PicCap answers, for the Ambient Light page and Control quick toggle, which send the `piccap` control; `writable` reflects `allowControl` on both dashboards.

## Hue Sync

Hue Sync is offered where `/media/cryptofs/apps/usr/palm/services/com.lighting.huesync.service` exists, the retail install from LG's store, so a TV without the app starts no `luna-send` for it. For Home Assistant it polls `com.lighting.huesync.service/get` (`{"key":"streaming","data":""}`, the reply carries the state as `value`: `"0"` stopped, `"1"` streaming) every `huesync.pollIntervalMs` milliseconds (30 seconds by default) while MQTT is connected and the `huesync` entity is not switched off in the entity settings. Every call carries the app's ACL id `com.lighting.huesync`, the service's own. Toggling sends `com.lighting.huesync.service/set` with `{"key":"streaming","data":true|false}` and re-reads the state 400 ms later, like PicCap's start/stop; an enable instead waits 3 s after each `set` and is sent again until that re-read reports streaming, up to three attempts, because the app answers the first `set` with `returnValue` true while its own `get` still reads `"0"`, or reads `"1"` once and falls back to `"0"` seconds later. Telemetry includes boolean `huesync.streaming` while Hue Sync answers; the bridge publishes retained `ON` or `OFF` to `<prefix>/state/huesync/power`, and `<prefix>/command/huesync/power` accepts `ON` or `OFF` when `allowControl` is enabled. Discovery carries the `huesync` switch only while a status check has answered, and is republished when that changes. `/api/stats` adds `huesyncStreaming: {streaming}` where Hue Sync answers, for the Ambient Light page and Control quick toggle, which send the `huesync` control.



No Home wallpapers are packaged; the background is black until one is uploaded. The browser prepares personal JPEG/PNG/WebP images as JPEGs within 1920 × 1080 pixels, the `resolution` the Home app declares, which webOS web apps are drawn at. `/api/home/wallpapers/upload?slot=morning|afternoon|evening|night` accepts only `image/jpeg` with a declared size up to 5 MiB, under the usual authentication, control and Origin guards. One upload is buffered at a time, with a 30-second body deadline, frame/scan structure and dimension checks, a disk-space check and atomic replacement. The server does not decode JPEG pixels. `POST /api/home/wallpapers` with `{ "choose": "black" | "landscape" | "abstract" | "own" | "shuffle" }` sets the wallpaper, kept in `home-wallpaper.json`. `slot=shuffle` adds a picture to the shuffled collection rather than replacing one: it is saved as `home-wallpaper-shuffle/<id>.jpg`, the id made on the TV from the time and four random bytes, at most 50 of them (a 51st is refused with 409), and the first chooses `shuffle`. The status lists them oldest first as `pictures`, with `maxPictures`; `GET /api/home/wallpaper?slot=shuffle&id=<id>` serves one, an id checked against `^[0-9a-z]{8,24}$` and never taken as a path, and as a picture's id never changes its address needs no revision. `{ "removePicture": id }` removes one and `{ "removePictures": true }` all. The layout's `wallShuffleMinutes` (1, 5, 10, 15, 30 or 60, sent as `shuffleMinutes`) is how long the view keeps each: it draws the next at random from those not shown since the collection last came round, never the one on screen, and only while it is on screen. A set is downloaded the first time it is chosen, from the `v2` tag of `rorygallagher2024/glasshouse-wallpapers` into `home-wallpaper-sets/<set>/`, one picture at a time under the same lock, keeping each only if it matches the sha256 pinned in `lib/home-wallpapers.js` and passes the same JPEG checks; a failure leaves the choice as it was, and the other set is removed once one is chosen. A new set is a new tag. An upload chooses `own`. At the first start with the choice, four uploads that match the landscape set, as the earlier Add example pictures left them, are moved into it and it is chosen; any other uploads make `own` the choice. The Apps tab hides a system app by setting `visible: false` in its appinfo, and the TV's launch points, which the Apps row is built from, have no tile for such an app (AirPlay's appinfo has it from LG), so it is hidden on both Homes. On a G3 no launch point carries a `visible` field; the Apps row skips any that says `false` all the same. `home-wallpaper-uploads/<slot>.jpg`, outside the updater payload and rollback copy, is that slot's image. File revisions invalidate the browser and TV image URLs after replacement. Uploads are excluded from layout backups.

A failed Home restore persists `restorePending` with the guard stopped; both dashboards keep a retry action until all settings and the Home key are restored. HBC uninstall uses the same owner before removing the app, and skips Home service writes on TVs that never used it. App absence requires the specific `Invalid appId` response, including raw replies accompanying a non-zero luna-send exit. A failed Home layout restore makes the backup result report partial failure.

Hue Sync settings use the same `/get` and `/set` endpoints and app ACL as
streaming. The retail app's observed keys are `brightness` (numeric percent),
`intensity` (numeric 0–3), `sync_mode` (string `0` video / `1` game),
`current_ec` (string ID), `ec_list` (JSON array of `Id`/`Name` objects),
`background_lightning_video`, `background_lightning_games` and `auto_start`.
The spelling `lightning` is the service's own. Values returned as strings are
JSON-decoded once; malformed or unsupported reads are omitted. Settings share
a four-second read cache, coalesce concurrent reads, and invalidate overlapping
pre-write reads. Writes are serialized and confirmed by fresh readback, without
changing the streaming enable retry algorithm. The fuller retail-app trace confirms boolean writes for background light,
automatic start and `auto_start_notification`. A live `/sub` stream carries native
booleans/numbers alongside JSON-encoded strings. An allowlist accepts only sync
settings and internal ready/bridge/busy status; it discards pairing,
device and support identifiers. Per-field revisions prevent an older one-shot
read from overwriting a newer event. Reconnects hydrate full state. A subscription
is retained only for connected/wanted MQTT or an active dashboard and falls back
to polling when unavailable.

Temporary read failures preserve supported fields with `_stale` availability;
explicit unknown-key replies remove a capability. Discovery fingerprints include
supported keys and area choices, not changing setting values. Writes share one
operation slot, check known busy/readiness blockers and confirm fresh readback
with bounded retries. OFF requires fresh confirmation; ON retains its existing
stable-read/retry strategy. MQTT failures log the allowlisted setting name only,
without command values or raw service errors.

Hue Sync ready/bridge/busy status is not published to MQTT or discovered in Home
Assistant; it is used internally for control validation and dashboard write permissions.

The TV app's Hue Sync rows are in `server/assets/dashboard.html`; both the
Homebrew Channel launcher in `hbc/app/` and `assets/dashboard-app/` load that page.
Its Ambient Light menu follows Home and reuses the existing remote adjustment
bar and write queue for brightness, with native-value cycles for selects. Both
dashboards have separate Hue Sync and PicCap categories, in that order, with
Hue Sync Enabled and PicCap Enabled switches. Every supported setting appears
directly. The web Control page has the same toggles below Volume; they share
state and write permissions with Ambient Light. Status callbacks check the apps’
install paths before calling Luna, and unavailable integrations are hidden as
complete categories and shortcuts.

## One-shot screenshots

The server takes PNG captures through
`com.webos.service.capture/executeOneShot`. Methods are `DISPLAY` (video and
graphics), `VIDEO` or `GRAPHIC`; sizes are 3840x2160, 1920x1080 (default),
or 960x540. Glasshouse always passes `width` and `height`; LG's service defaults
to 960x540 when they are omitted. The server writes
`/tmp/capture_<timestamp>.png`, using a UTC ISO timestamp with milliseconds
and colons and dots replaced by hyphens.
Files are lost on restart. Only non-empty regular files appear in the gallery.

Screenshots are off by default. The switch in the TV app or web dashboard
writes `screenshots.enabled`. Switching off removes
screenshot mappings, reapplies the key filter and clears saved images after
pending captures and cleanup finish. If either step fails, the gallery stays
hidden and the dashboard offers to retry.

Cleanup targets `screenshots.maxMiB` in `config.json` (32 MiB by default).
The value must be a positive finite number; missing or invalid values use the
default. Changes take effect after a server restart. Cleanup deletes the oldest
through the same file checks as manual deletion. It runs after successful
captures, at startup and on the existing 20-second heartbeat. It skips writes
in progress and gives unconfirmed files 15 seconds from their last change.
The newest completed capture is kept even if it alone exceeds the budget.
Failures are logged and retried on later passes.

On webOS 4 to 10, remote capture requires the compositor key filter and a key with a known evdev
code. On webOS 11 a button whose press the system log names is answered from the
log, as for Screen off, and the color keys (and the channel keys, where they are
only observed) from the remote's evdev events, without being taken from LG. Assignments hold `capture:<method>:<resolution>` in the existing
mapping. The compositor filter consumes the assigned key. The server captures
once on an evdev key-down from `LGE RCU` or `LGE M-RCU - Builtin [n]`. Paired
controllers report Blue with the same code on `Smart Remote RCU Input`, so the
evdev device name is checked before the worker's general button events. LG's
XKB key table supplements the worker's key-code map. The server remembers the
legacy capture service after a missing-service reply and shows a localized toast.

`GET /api/screenshots` returns switch state and access flags. When the gallery
is available it also returns `maxBytes` (the effective budget in bytes) and
`screenshots` entries with `id`, `size` and `modified`, newest first. Only
non-empty regular `/tmp/capture_*.png` files are included. `GET` or
`HEAD` on
`/api/screenshots/image?id=<basename>` serves a private, uncached PNG using an
opened descriptor, so replacing its path cannot redirect the read. Traversal,
symlinks, directories and empty files are refused; disconnected clients release
the descriptor. The gallery and switch require a local request from the TV or
authentication with a configured dashboard token.

`POST /api/screenshots` takes `{action: "enable", on}`, `{action: "delete", id}`
or `{action: "clear"}`.
Capture requests are refused. Clear lists the saved images once and removes
them through the same checked deletion path, stopping and reporting an error
if a deletion fails. Writes require controls enabled and the usual JSON and
Origin guards; authenticated listing and image reads remain available with
controls disabled.

The Tools gallery (`assets/ui/screenshots.js`) polls every three seconds only
while its section and the browser are visible, pausing during deletion.
Unchanged lists and removals keep the surviving cards and decoded
images, including on manual Refresh, which retries failed previews.
Loaded PNGs keep their blob URLs across refreshes and visibility
changes while the filename, size and modification time match. Removed or changed
images release their URLs; the page otherwise retains them until closed.
Hiding or replacing the gallery aborts pending work; request identities discard
late replies. Image requests send the in-memory token in an Authorization
header. Downloads use local blob URLs and the original filename.

Loaded previews open a basic modal using their existing blob URL, with no new
image request or conversion. Opening clears deletion confirmation and aborts
list refreshes until closing. The close button, outside clicks and Escape
dismiss it; Tab stays on Close and focus returns to the preview. Gallery cleanup
closes the popup before revoking preview URLs.

Gallery deletion and Clear all require two presses within five seconds,
with one confirmation at a time. Hiding the gallery, losing write access or
removing the target from the list clears it. Clear all is disabled when the
gallery is empty. Deletion uses one busy state to prevent overlapping writes.
Delete buttons stay disabled during a write without temporarily dimming.
Changed lists preserve focus on a surviving card's button.
### Color-key shortcuts on webOS 11

`remotekeys.js` offers the four colors when the native key-filter path and the existing remote-button input reader are available. Assignments use the same `remotekeys.json` map, picker and backup part as other keys. `tvweb.js` passes physical button events to `handleColorButton`; `startColorButtons` restores the worker owner before the periodic native-key check. Only Linux codes 398–401 launch a target: the delayed Qt copies from `inputcommon` are ignored. The worker is wanted independently of MQTT while any color is set and released after the last shortcut is cleared or all keys restored. Nothing is offered because observing a press cannot consume its original action. No native library or LG key assignment is changed.
