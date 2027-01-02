# TV research: IPTV, tuner, DRM and video playback

IPTV streams, DASH and Widevine/PlayReady DRM, radio, broadcast tuner channels and guide, live previews, WebRTC camera cards, MPEG-TS pausing and video overlays.

Back to the [TV research index](../TV-RESEARCH.md).

## An input or channel playing in a web page (G3, webOS 9.2.2)

Measured on 29 October 2026 from a test web app and from Glasshouse Home, a
muted `<video>` with one `<source>`:

- `type="service/webos-external" src="ext://hdmi:4"`, the input behind Home
  (3840x2160 at 24 Hz), played in about 150 ms. videooutput's `MAIN` sink
  read `connectedSource: HDMI` with the page's app ID, `displayOutput`
  followed the element's rectangle, and a `DISPLAY` capture included the
  picture, unlike the HDMI app's. `/var/log/cecmessages` showed no Set Stream
  Path, Active Source or other message beyond the TV's periodic ones, and the
  sound output stayed `tv_speaker`.
- HDMI 2, its receiver and PS5 asleep: `loadeddata`, `canplay` and `playing`
  all fired over a black picture, nothing woke and nothing went out over CEC.
  The events do not tell a live picture from none; the receiver's lock in
  `/proc/lg/hdmi20` does.
- Back to HDMI 4 from HDMI 2, its picture returned within about 0.7 s.
- `pause()`, removing the source and `load()` set both sinks back to
  `unknown`.
- `type="service/webos-broadcast" src="tv://"` plays the last channel.
  `src="tv://<channelId>"` tunes that channel and makes it the last channel
  (`com.webos.service.utp.boot/getLastChannelId`).
- `type="service/webos-broadcast-preview" src="tv://<channelId>"` tuned BBC
  ONE in about 120 ms and left the last channel as it was, also after the
  video was released.
- While a channel plays in the page, videooutput's `getStatus` names it on
  the `MAIN` sink with `contentType: dtv`: Sky News read 544x576,
  `scanType: interlaced`, `frameRate: 2500` (hundredths of a hertz; an app's
  video reads 23.976) and `hdrType: none`; BBC ONE HD 1920x1080 interlaced
  at 2500. The format appears a moment after `playing`.
- The test app on screen became Glasshouse Home's last source, as any app
  does.
- Setting the element's `muted` on a channel playing this way reaches the
  tuner: on 10 November 2026 the page called
  `com.webos.service.utp.broadcast/setAudioMute` with `isMuteOn` and
  `muteOwner: com.webos.app.home`, which LG's legacy broadcast service turned
  into `avmutemanager/setAvMute` with `muteType: audioMute` on the `adec`
  port, in both directions, while the channel played on. On an
  `ext://hdmi:N` source, changing `muted` sent nothing over the bus, and an
  input started muted or not showed the same calls: audiod's own brief mute
  while connecting, then the HDMI PCM on `tv_speaker`. That recording was
  made at speaker volume 0. A listening check on the same G3 at volume 10
  confirmed HDMI 4's preview was audible with Preview sound on, silent with
  it off, and audible again when switched back on. By contrast, on a
  `55NANO756PR` (`webOS 6.5.3`, standalone Home, #1359), an HDMI 1 preview
  (`ext://hdmi:1`) still played sound through the TV speakers even with
  `<video muted>` (`Preview sound` off).

How a busy tuner (a recording) or an encrypted channel shows to the page was
not tried.


On a C8 (webOS 4.4.3, #1208) the browser has no `service/webos-broadcast-preview`:
the `service/webos-*` types in `/usr/lib/libcbe.so` are `broadcast`,
`broadcast-cable`, `camera`, `dvr`, `external`, `photo` and `photo-camera`.
`service/webos-broadcast` with `tv://<channelId>` played the channel in 1.5 to
2 s. There is no `com.webos.service.videooutput` either, so a channel playing
in the page reports no signal.

Measured on a C8 (webOS 4.4.3) on 26 December 2026, from the audio driver's
mute state, a tuner's channel playing in a page's `<video>`:

- `muted`, `volume = 0` and `audioTracks[0].enabled = false` change nothing:
  the channel is still heard. There is no `utp.broadcast/setAudioMute` and no
  `avmutemanager/setAvMute`.
- `com.webos.service.tv.avblock/startMute { context: <mediaId>, muteOwner,
  audio: true, video: false }` mutes that stream alone, its picture playing on;
  `stopMute` with the same values undoes it. The TV calls both itself as a
  channel starts, with an owner of its own, and does not undo another's.
- The TV answers `returnValue: true` before the sound is joined to the stream,
  and then loses the mute. Over 8 channel changes, a call 0.05 to 0.10 s after
  the sound of the old channel closed was lost each time (3 of 3), and one
  after 0.20 to 0.82 s held (5 of 5). The sound opens after 1.2 to 2.7 s.
  `playing` fires at about that close. Two `startMute` calls need one
  `stopMute`.
- The mute goes with the stream: a new channel has a new `mediaId`, and the
  old one then answers `Invalid Context`.
- An input (`ext://hdmi:1`) is the same: heard although `muted`, and silenced
  by `startMute` with its `mediaId`, confirmed by ear with an Apple TV.
- A page's own bridge gets `Denied method call`; `luna-send` as root works.

## IPTV streams in a web page (G3, webOS 9.2.2)

Measured on 31 October 2026 on an OLED55G36LA from Glasshouse Home's page,
with an Xtream account that allows one stream (53,463 live channels behind
Cloudflare) and a fake provider on the same network (`scripts/fake-iptv.js`):

- A plain `<video>` with `src` set to the account's `live/<user>/<pass>/<id>.m3u8`
  played it natively: a 302 to a tokenised edge URL, then HLS version 3 with
  10-second MPEG-TS segments, 1280x720. No MSE player was needed. Desktop
  Chrome plays the same streams natively too. The provider sent
  `Access-Control-Allow-Origin: *`, so an MSE player in the page would also
  have been allowed to read them.
- Unlike an HDMI app's picture, the stream's picture is included in a
  `com.webos.service.capture/executeOneShot` `DISPLAY` capture, as an input
  or channel playing in a page is.
- The account's `active_cons` (`player_api.php` with no action) read 1 of 1
  while a channel played, and still 1 of 1 after six channel changes in about
  five seconds, each releasing the video (`pause()`, `src` removed, `load()`)
  before the next channel's URL was set.
- After playing and changing channels, neither `/var/log` (messages,
  `legacy-log`, `dbg-log` and the rest), `/tmp`'s logs nor the journal held
  the provider's host, the user name or the password.
- The provider answered Python's default `User-Agent` with 403 and curl's,
  and `Glasshouse/<version>`, normally.
- Its `get_short_epg` left out the programme on now as it neared its end: at
  19:49 the first listed for one channel started at 20:00, where at 19:07
  it had listed 19:00 to 20:00. It also listed some programmes twice, with and
  without "Live:" in front.
- Another panel answered every `get_short_epg` and `get_simple_data_table` with
  a 500 for days (17 December 2026) while `xmltv.php` on the same login was
  served in full.
- While a stream plays full screen, videooutput's `MAIN` sink reads
  `connectedSource: VDEC` for `com.webos.app.home` with `contentType: movie`
  and the stream's width, and the media state Glasshouse reads (as for an
  app's video) is `playing`, full screen.
- The TV's idle screen saver came on 13 minutes after the last key, after
  the player had been left showing a stream: panel care (eplmanager) refused
  it and Glasshouse's idle screen saver handling (`lib/idlesaver.js`) lifted
  the hold and asked again, which it does only when the media state is not
  `playing`. Whether the stream had stopped by then was not seen.
- `tvwebctl watch` killed the worker process reading a 200 MB guide three
  seconds into it, taking a server child still running node for one stuck
  between fork and exec (`child 14217 stuck before exec` in
  `tvweb.restarts`).
- The same took a programme's recording 6 to 28 s in (a C6, webOS 11,
  30 November 2026): its worker, a node child of the server, was not in the
  watchdog's list, and the server logged `cut (exited-SIGKILL)`. A new node
  worker must be added to `stuck_children` in `tvwebctl`;
  `test-iptv-recordings.js` checks that each is.

- Leaving Home for an input while a channel previewed, the TV's one
  established connection to the stream's edge server was closed within
  3 seconds (only `TIME_WAIT` remained). The panel's `active_cons` took
  about 10 seconds to count a new stream and kept counting it for about a
  minute after it closed.
- The remote's Guide button does not reach a web page: sent as evdev 362
  (`IR_KEY_GUIDE` 370 in `/usr/share/X11/xkb/keycodes/lg`, less xkb's 8)
  with Glasshouse Home in front, webOS opened LG's own broadcast guide.
  With Glasshouse's key filter set to launch `com.webos.app.home` with
  `{ "glasshouse": "guide" }` beside the Home key's own parameters, the
  page got them in `PalmSystem.launchParams` at its `webOSRelaunch`, from
  Home and from HDMI 4 alike. Info
  (evdev 358, `IR_KEY_INFO` 366) reaches the page as keyCode 457, and CH+
  (evdev 402) as 33.
- The previous-channel button universal remotes send (infrared code 26, Linux
  772, `IR_KEY_FLASHBACK` 780, `Key_webOS_ChannelBack`) becomes keyCode 1007 in
  a page. Read from the lookup in the browser of a 55EG910V-ZB (webOS 2.2.3),
  which also gives 457 for Info, 33 and 34 for CH+ and CH−, 458 for Guide and
  1006 for the dash. Pressed on an OLED65G4 (webOS 10.3.1), it worked as 1007
  in Glasshouse IPTV (#2815).
- Left full screen from 19:51, a stream played on with no screen saver at
  20:26, 35 minutes after the last key, the media state reading `playing`
  throughout.

webOS 7 and 10 were not tried.

On 2 November 2026, moving a playing IPTV preview's element from its tile
back beside the clock for full-screen playback left the G3's picture black.
The video still reported `paused: false` and `readyState: 4`, but its time
returned to zero and `com.webos.media/getForegroundAppInfo` no longer listed
its media session. Calling `play()` again did not recover that session.
Keeping the element attached and positioning it over the tile preserved the
same media ID through full screen and Back, with playback time advancing
from 43.127 to 50.151 seconds. IPTV uses that placement; the guide
returns the picture beside the clock without moving its parent.

RTÉ One, RTÉ2 and RTÉ News, as listed by the public Free-TV playlist (on
5 November 2026), never played on a B8 (webOS 4.4.3) or a C2 (webOS 9.2.2):
the preview showed no picture. Their master playlists carry no key, but each
variant's playlist has `#EXT-X-KEY:METHOD=SAMPLE-AES` with
`KEYFORMAT="com.apple.streamingkeydelivery"` (FairPlay, `skd://`), and their
segments' stream types are `0xdb` and `0xcf`, SAMPLE-AES H.264 and AAC.
The same master with its subtitles removed, with English audio only, or one
video variant alone failed the same way, and both TVs' OpenSSL verified
`live.rte.ie`'s certificate (GlobalSign ECC Root CA - R5, in both TVs' store).
Their other Irish channels in the list carried no key.

## DRM for DASH in a web page (webOS 4 and later)

Not yet measured here: as [webos-iptv-player](https://github.com/lennylxx/webos-iptv-player/blob/main/docs/mpeg-dash.md)
documents it, from webOS 4.0 on, and as `assets/home-iptv-dash.js` uses it.

- The TV's own player reads an MPD only when the `<source>` names its
  transport: `video/mp4;mediaOption=<URL-encoded {"mediaTransportType":"MPEG-DASH"}>`.
  `application/dash+xml` alone does not choose it on every TV, and an
  address without `.mpd` never does.
- That player takes no EME `MediaKeys`. PlayReady goes through
  `luna://com.webos.service.drm`: `load` `{ drmType: "playready", appId }`
  returns a `clientId`; `getRightsError` `{ clientId, subscribe: true }`
  reports `errorState` for a `contentId`, the `msgId` of a message sent;
  `sendDrmMessage` `{ clientId, msgType: "application/vnd.ms-playready.initiator+xml",
  drmSystemId: "urn:dvb:casystemid:19219", msg }` takes a `PlayReadyInitiator`
  with `LicenseServerUriOverride/LA_URL` (empty for the content's own) or
  `SetCustomData`; the source's mediaOption then carries
  `option.drm: { type: "playready", clientId }`; `unload` `{ clientId }`
  frees it. The service can give a new `load` the id of a client whose
  `unload` is still in flight, so a load waits for it.
- Widevine and ClearKey need Media Source and EME, through Shaka Player. LG
  lists Widevine and PlayReady for MSE/EME from webOS 4 on, ClearKey not.
  webOS 4 runs Chromium 53, with EME's 2015 draft: Shaka's ES5 build and its
  polyfills, not the `es2021` one.
- Licence request headers, custom PSSH and server certificates cannot be
  given to the DRM service, only the licence server and custom data.
- On webOS 4.10.2 (24 December 2026), a Widevine channel played in
  webos-iptv-player, a packaged app on `file://`, but failed in Glasshouse
  Home, on `http://127.0.0.1:8080`, with Shaka's 1002 (no response) on the
  manifest. Its MPD address answered with a 302 to a CDN and no
  `Access-Control-Allow-Origin`, and a CORS preflight on its licence address
  with 403; the CDN sent `Access-Control-Allow-Origin: *`. A packaged app's
  page is not held to CORS; a page from a server is. Chromium 53 has no
  `AbortController`, so Shaka 5.3 uses XMLHttpRequest there rather than
  fetch. With the MPD address and the licence server sending
  `Access-Control-Allow-Origin` (and the licence server answering the
  preflight), the channel played in Home.

## A radio station in a web page (C3, webOS 11.2.0)

Measured on 7 December 2026 on an OLED48C31LA from Glasshouse Home's page,
with radio stations from a satellite receiver's stream port (Enigma2, MPEG-1
audio layer II at 192 kbit/s, 48 kHz, its PCR on the sound's PID):

- MPEG-TS with a sound track and no video fails at once in the `<video>`
  (`MEDIA_ERR_SRC_NOT_SUPPORTED`, 4).
- The same layer II sound sent alone as `audio/mpeg` plays (`playing`, the
  time moves, the pipeline holds an `ADEC`) and is not heard. The same
  station as MP3 or as AAC (ADTS) sent alone is heard.
- Layer II beside an H.264 picture in MPEG-TS is heard. Black 640x360 frames
  (SPS, PPS and an IDR each, 750 bytes) at 2 a second took 6 s to start, or
  not within 12, and stalled the sound; at 25 a second it plays.
- The receiver sends a station in bursts of 64 KB, about 3 s of it, the
  first 3.5 s after the request. `starfish-media-pipeline` found the type in
  0.9 s on a TV channel and 3.3 s on a station, then spent 0.85 s on a TV
  channel and 9 s on a station in `Getting TS file duration` (both ending in
  `Failed to get file duration!!!`), and asked again, with no User-Agent,
  whenever 3 s passed with nothing. Null packets sent whenever 100 ms pass
  with nothing kept it on one request: stations then started 3.6 to 3.7 s
  after they were asked for.
- Neither null packets at 8 Mbit/s, nor 22 KB of filler NAL units a frame,
  nor the PCR moved a second earlier shortened that 9 s.
- mpegts.js has no layer II (Home's MSE player gave up with `mp3`), and the
  receiver's encoder (its transcoding port) sent nothing for a radio service.
- The TV's web browser plays no MPEG-TS in a `<video>` at all, with video or
  without, so it cannot stand in for Home's page in such tests.

## Sound-only streams are silent in a `<video>` on webOS 3.5 (OLED65C7P-U)

Reported from an OLED65C7P-U (webOS 3.5, firmware 06.10.65) in the **Glasshouse IPTV** app (#3233):

| Stream | `<audio>` | `<video>` |
| :-- | :-- | :-- |
| MP3 over http | Heard | Silent |
| HLS over https, sound only | Heard | Silent |

- The silent `<video>` looks as if it plays: `paused` false, `muted` false, `volume` 1, `readyState` 4, no error, and `currentTime` moving on. LG's media pipeline says `play` and has a sound decoder.
- Channels with a picture are heard in a `<video>` there.
- So nothing in the page can tell that a station is silent. Home goes by the webOS version instead: stations play in an `<audio>` on webOS 3 only.
- Not known: whether webOS 3.0 to 3.4 and 3.9 do the same.

## Brief black when an HD channel changes scan type (C5, webOS 10)

Reported from an OLED55C54LA with UK Freeview HD channels from an HDHomeRun, played by Home's own player (#3124):

- The picture goes black for 0.14 to 0.38 s while the sound carries on. Glasshouse's log shows no dropped data, refill or reconnect at the time.
- The TV's kernel log has `vp_kwrap_setpicformatinfo` changing `scan:0->1` or `scan:1->0`, with the rate changing between 500 and 250, and `v4l2_vp_thread` logging `mute-on win[0]` and `mute-off win[0]` around it: LG's video hardware mutes the picture while it changes between interlaced and progressive.
- One pair of mutes was not next to a change of scan type.
- Not known: whether the same channels do it in LG's own Live TV, and whether the TV's own player does it for the same change.

## Video in an overlay window, and WebCodecs frames (C3, webOS 11.2.0)

Found while putting a Home Assistant camera's HLS stream in the camera card, an overlay web app (`defaultWindowType: overlay`, `transparent: true`), on an OLED65C31LA. The browser is Chrome 132.

- **`<video>` in an overlay covers the screen.** HLS (fMP4, H.265 or H.264) played smoothly in the card, but once it ran everything under the overlay window turned black: Glasshouse Home, and Glasshouse IPTV playing in Home, whose sound went on. All came back when the card closed. The picture is put on the video plane at the element's box, unclipped: `object-fit: cover` and `border-radius` do not reach it, and a 16:9 stream in a 4:3 box spilled out to the sides.
- **WebCodecs decodes H.264, not H.265.** `VideoDecoder.isConfigSupported` answered true for `avc1.4d401f`, `avc1.640028` and `avc1.4d002a`, false for `hvc1`/`hev1` at levels 120 and 150. Software H.264 (`hardwareAcceleration: 'prefer-software'`) is there too.
- **Hardware-decoded frames cannot be read.** With the default or `prefer-hardware`, frames come out as `NV12`, 1920x1080, `colorSpace` matrix `null`, with `copyTo` reporting planes at offset 0 and 2,073,600, stride 1920. A raw `copyTo` of one shows the decoded picture at other places in the buffer: the top of the picture at the end of the luma plane, its bottom at the start, bands of another row width between. `drawImage` and a `copyTo` into WebGL textures both show green and magenta streaks. Annex B samples with no `description`, in place of avcC, make no difference.
- **Software-decoded frames are fine.** `I420`, coded 1920x1088, visible 1920x1080, `bt470bg` full range. Copied out with `copyTo` and drawn through WebGL they show the camera as it is, over Live TV or IPTV with nothing turning black, at about 1.2 cores of `WebAppMgr` for 1080p at 25 frames a second.
- **Home Assistant's HLS** gzips its playlists whether `Accept-Encoding` asked for it or not, and holds `master_playlist.m3u8` until the stream's first segment exists: 8.2 s for a camera with a 2 s keyframe interval. Its parts are about a second (`#EXT-X-PART`, `segment/<msn>.<part>.m4s`).

## Sound tracks of an HLS channel (G2, webOS 11.2.0)

Found on 31 December 2026 on an OLED65G2PSA (webOS 11.2.0, Chrome 132), with a
live 1080p channel whose master playlist lists four `EXT-X-MEDIA` sound tracks:

- `audioTracks` had five: the sound inside the video's own pieces first, then
  the playlist's. Labels were empty, and the playlist's first track, `eng`, was
  listed as `en`. On a channel with Hindi inside the video and first in the
  playlist, it was therefore listed twice, as `hin` and `hi`.
- The tracks differed in kind: English was AC-3 5.1, Hindi and Tamil MP2 stereo,
  so a change of track is a change of decoder. The pieces themselves started
  within 30 ms of the picture's.
- After a change through `audioTracks`, `currentTime` ran on at normal speed
  with 24 s or more buffered: the page is told nothing of how the new sound
  lines up with the picture.
- Given a master playlist with one track alone, the player had that track on
  from its first moment, with the one inside the video second and off, and
  played 1.4 to 2.6 s after the choice.

## WebRTC in the camera card (C2, webOS 9.2.2; B8, webOS 4.4.3)

Found while playing a Ring doorbell's live view in the camera card, on 10 December 2026, with Home Assistant's Ring integration and a Ring Doorbell Pro 2.

- **Ring's live view has no HLS stream.** Its `camera.*_live_view` entity has `supported_features` 2 (stream), yet `camera/stream` with `format: hls` answers "does not support streaming": Home Assistant plays it only over WebRTC (`camera/webrtc/offer`). Its `camera.*` entity without `_live_view` is the last recording, with no stream at all.
- **Home Assistant's WebRTC signalling** over the websocket: `camera/webrtc/get_client_config` gives the ICE servers; `camera/webrtc/offer` (`entity_id`, `offer`, the SDP) is a subscription whose events are `session` (`session_id`), `answer` (`answer`), `candidate` (`candidate`, with `sdpMLineIndex`) and `error`; the client's candidates go with `camera/webrtc/candidate` (`entity_id`, `session_id`, `candidate`). With Ring the answer came about a second after the offer, the connection about 0.3 s after that, and the first frame about half a second later.
- **The C2's browser** (Chrome 108) has `RTCPeerConnection`, receives H.264, VP8, VP9 and AV1, and has `MediaStreamTrackProcessor`, so the track's frames can be read as `VideoFrame`s and drawn through WebGL like the HLS player's, without a `<video>`, which covers the screen in an overlay window (above). The Ring picture (1536x1536) drew with the right colours; the card's web process used about 6 to 50% of a core.
- **The B8's browser** (Chrome 53) has only `webkitRTCPeerConnection`, no `RTCRtpReceiver` and no `MediaStreamTrackProcessor` or `VideoDecoder`, yet **WebRTC `<video>.srcObject` works in pop-up cards without blacking out the screen underneath** (tested 14 December 2026 on OLED65B8SLC, webOS 4.4.3). Unlike `<video src="...m3u8">`, which uses `starfish-media-pipeline` and punches a transparent hole through the overlay (and stalls at `currentTime: 0` when another app holds `starfish`), a WebRTC `MediaStream` is decoded and composited inside Chromium's UI layer with `border-radius` intact and `com.tvweb.iptv` still visible behind the overlay. Ring's `camera.front_door_live_view` played smoothly at 720x720 (`currentTime` advancing in real time). Three Chrome 53 WebRTC quirks apply:
  - `new webkitRTCPeerConnection({})` throws `Malformed RTCConfiguration` unless `iceServers` is an array (`{ iceServers: [] }`).
  - Calling the 3-argument callback overload `pc.createOffer(ok, err, opts)` also returns a `Promise` that resolves with `undefined` before the callback fires; chaining `.then()` on it hands `undefined` to `setLocalDescription` (`Failed to parse SessionDescription`). Use the callback overload alone when `addTransceiver` is absent.
  - Home Assistant's go2rtc WebRTC answers (`["web_rtc", "hls"]`, such as an RTSP restream) segfault `WebAppMgr --type=renderer` in `/usr/lib/libcbe.so(+0x367a232)` (`FaultAddress: 0x8`) once ICE connects, even after queueing `addIceCandidate` behind `setRemoteDescription` and filtering to IPv4 UDP candidates. Ring's WebRTC-only (`["web_rtc"]`) answers do not crash, so Chrome < 69 only uses native WebRTC when `hls` is not offered.
  - Chrome 53 does not support flexbox `gap`; use margins on flex children.
- **A Ring camera's stills stop once its live view starts**: the card's picture went black for about two seconds between the two, until the card held the last still instead.
- **A Generic camera with only a stream URL** (an RTSP feed of the same Ring cameras) gives a still from `camera_proxy` in about 3.7 s, but `camera_proxy_stream` (MJPEG) ends at once with no frames, so its card shows no picture on a TV without video.

An OLED55A16LA (webOS 6, HDR10 at 3840x2160 50 Hz on HDMI 3) blacks out its own picture while the card's `<video>` plays WebRTC, the sound carrying on (#2523). Its log shows `videooutputd` lifting a video mute on the HDMI source's own context (`setMuteOnOff() sink:MAIN ... MuteFlag [1 -> 0]`, mute owner `com.webos.service.videooutput`) as the video stopped, 250 ms before the card closed. `videooutput/getStatus` gives that mute as `muted` on the `MAIN` sink. The B8 has no `com.webos.service.videooutput`, and keeps its picture. Whether other models on webOS 5 to 7 black out is not known; `lib/hacamera.js` looks on each.

## WebRTC frames on webOS 11 (G5, webOS 11.2.0)

Found on 11 December 2026 on an OLED G5 (webOS 11.2.0, Chrome 132), playing a Frigate camera (Home Assistant 2026.12.2, its built-in go2rtc) and a Ring doorbell's live view in the camera card over WebRTC.

- **A WebRTC track's frames read as black.** The connection came up and frames arrived through `MediaStreamTrackProcessor` at the camera's rate, reporting `I420` at the picture's size (720x720), but every byte `copyTo` gave was zero, and the card drew black. The track is decoded in hardware, whose frames cannot be read here, as with WebCodecs' hardware decoding on the C3 (above).
- **Encoded insertable streams work.** With `encodedInsertableStreams: true` in the `RTCPeerConnection` config, `receiver.createEncodedStreams()` hands over the encoded H.264 frames (`type` `key` or `delta`, the RTP timestamp, the payload type in `getMetadata()`), Annex B with no `description` needed. Fed to WebCodecs' `VideoDecoder` with `prefer-software`, they decode to frames that draw with the right colours. Frames not written back to the stream's `writable` never reach the browser's own decoder.
- **Times.** The answer came about 0.3 s after the offer, and go2rtc's first frame is a key frame: the Frigate camera's first frame was drawn about 0.7 s after the card. Ring's live view (`avc1.4d001f`) gave its first frame in about 3.7 s.
- **`camera/capabilities`** gives a camera's `frontend_stream_types`, which are what Home Assistant's dashboard plays: `["hls", "web_rtc"]` for a Frigate camera with go2rtc, `["web_rtc"]` for Ring's live view.

## Channels and the guide (G3, webOS 9.2.2)

- `com.webos.service.apiadapter/tv/getChannelList` (the method behind SSAP's
  `tv/getChannelList`) lists the tuner's channels with `channelId`,
  `channelNumber`, `channelName`, `Radio`, `skipped` and `Invisible`: 182
  terrestrial channels in London. `com.webos.service.iepg/getChannelList`
  answered with none.
- On a 65SM8500PLA (webOS 4.10.1) with satellite channels tuned, the same
  call took 3.6 s and answered with 4.6 MB through `luna-send -f`.
- `com.webos.service.apiadapter/tv/openChannel { channelId }` tunes and
  brings Live TV to the front, from any app. Launching `com.webos.app.livetv`
  with `channelId` or `channelNumber` does not change the channel while Live
  TV is open.
- `com.webos.service.apiadapter/tv/getChannelCurrentProgramInfo { channelId }`
  gives the programme on now for any channel, with `startTime` and `endTime`
  in UTC as `"2026,10,17,13,40,00"` and `localStartTime`/`localEndTime` in the
  TV's zone, once a channel has been tuned since the TV started; before that it
  has no programme. `tv/getChannelProgramInfo` and `iepg/getEventList` returned
  empty programme lists throughout; `getEventList` had been asked with
  `channelId` as a string, and answers when it is a list (next section).
- With the tuner's channels in use, the call can still answer with no
  programme for one of them for minutes: BBC One gave none from about 19:24 to
  19:33 on 26 November 2026 (office G3), on two builds of Glasshouse alike,
  then its programme again; the cause was not found. At a programme change it
  moved on at once: polled every 20 s across 20:00, BBC One and Channel 4 gave
  the next programme in the first poll after it began.
- `com.webos.service.utp.boot/getLastChannelId` names the channel Live TV is
  on, including one reached with the remote's Channel Up within Live TV, which
  changes nothing in sam's foreground. Measured on 18 October 2026.

## The tuner's listings for many channels (B8, C2)

Measured on 22 December 2026 on an OLED65B8SLC (webOS 4.4.3, 146 satellite
channels) and an OLED42C24LA (webOS 9.2.2, five terrestrial ones):

- `com.webos.service.iepg/getEventList { "dataType": 0, "sort": 0,
  "localStartTime": "2026,12,22,12,00,00", "localEndTime": "...",
  "channelId": ["<id>", ...] }` answers with `programList`: `programName`,
  `description`, `startTime` and `endTime` in UTC, `localStartTime`, and
  `signalChannelId`, which is the last three numbers of the channel's
  `channelId` (`2050_6943_2` of `7_141_101_101_2050_6943_2`). `channelId` in
  the answer is empty. A programme already on at the start is included.
- An OLED55G1PJA in Japan (webOS 6.5.3, `Asia/Tokyo`) gives `startTime` and
  `endTime` in its local time instead, equal to `localStartTime` and
  `localEndTime` (#2562). `systemservice/time/getSystemTime` tells it from a TV
  on UTC, whose times are equal too.
- Eight channels for six hours took 0.28 s and 108 KB on the B8; all 146 took
  11.5 s.
- After a restart there are none until a channel has been tuned; they then
  fill over about a minute.
- **Do not call `iepg/getSearchEventList` with guessed parameters.** On the B8 it
  made the listings service restart (`Message status unknown`, then `iEPG
  service is initializing`). It came back by itself.
- `tv/getChannelList` gives each channel's logo as a file in `imgUrl`:
  `/mnt/lg/cmn_data/channel_logo/` on webOS 4, `/tmp/gibbips/logo/` on webOS 9,
  `/tmp/fepg_dir/logo/` on webOS 3.
- An OLED55B7V-Z (webOS 3.9.3) with 178 Freeview channels answers
  `apiadapter/tv/getChannelList`, `iepg/getEventList` (UTC times, an empty
  `channelId`, `signalChannelId` filled) and `systemservice/time/getSystemTime`
  as webOS 4 does. `utp.boot/getLastChannelId` is not there, and
  `tv/getCurrentChannel` without `subscribe` gives -1000 "internal error" with
  Live TV in front; the guide, which subscribes,
  does open on the channel being watched. LG's own broadcast logos there are
  white (#2616).
  On the C2 that folder was empty, so none of the five files named was there.
- LG's guide is `com.webos.app.livemenu` on both; `com.webos.app.tvguide` does
  not exist on the B8.
- A web page can play a tuner channel: `<source type="service/webos-broadcast"
  src="tv://<channelId>">` in the Glasshouse IPTV app on the B8. The page says
  it plays after 30 to 180 ms, and sound started after 1.2 to 1.7 s.
  `service/webos-broadcast-preview` gives a source error there.

## Playing tuner channels in a page, against LG's Live TV (B8, C2)

Measured on 22 December 2026 on an OLED65B8SLC (webOS 4.4.3, satellite) with a
`<video>` holding `service/webos-broadcast` and `tv://<channelId>` in the
Glasshouse IPTV app.

- **Retuning.** The element's `mediaId` is the TV's `broadcastId`, so
  `com.webos.service.utp.broadcast/changeChannel { broadcastId, channelId }`
  retunes it in place, as LG's Live TV does. A new `<source>` for each channel
  works too, and took about 1.5 and 1.7 s to sound in the two changes timed.
- **When it shows.** `playing` fires at once and says nothing about the picture.
  `com.webos.service.tv.display/getCurrentVideo { context: <mediaId>,
  subscribe: true }` gives `width: 0` as the old channel goes and the new size
  as its picture comes. `/proc/lg/amst0/dec0/status` names the sound's `codec`
  once it is decoded.
- **Changing channel**, from the call, the same six channels 3.6 to 4 s apart:

  | | Changes | Sound, median of each round | Picture, median of each round |
  | --- | ---: | ---: | ---: |
  | In the page | 18 | 1.12, 1.12, 1.26 s | 2.26, 2.40, 2.53 s |
  | LG's Live TV, `changeChannel` | 12 | 1.24, 1.26 s | 2.21, 2.32 s |
  | LG's Live TV, `tv/openChannel` | 6 | 1.11 s | 2.37 s |

  They are the same: the tuner and the wait for the channel's next whole frame
  (1.2 to 3.1 s in all) set the time.
- **From the guide to a channel's sound**, four each: 1.51 to 1.96 s by handing
  over to Live TV (median 1.60 s), 1.36 to 1.47 s in the page (median 1.44 s).
- **Memory.** The page took 30 MB with a channel playing. LG's input apps
  (`com.webos.app.inputcommon`, 40 to 61 MB each, five of them) stay loaded
  whichever plays, so playing in the page frees nothing.
- **The finished player** was run on the same TV the same evening: 7 channels
  started 1.0 to 2.7 s after the change, with the picture's size read back. The
  guide's preview was muted, a radio station started in 0.14 s, and channel up
  and down crossed between internet and satellite both ways.
- **Picture settings.** In the page the TV uses those for apps (`input:
  default`), not Live TV's (`input: dtv`).
- **Subtitles.** `com.webos.service.utp.subtitle/getSubtitleList
  { broadcastId }` lists the channel's. On an OLED55C8 (webOS 4.4.3, cable)
  `enableSubtitle { pipelineId }`, with the same `mediaId`, had the TV draw
  them over the page on its graphics plane within 10 s, and `disableSubtitle
  { pipelineId }` took them away. LG's own code picks a language with
  `setSubtitle { broadcastId, subtitleId }` first. The id
  `com.webos.media/getActivePipelines` gives is refused. The element gives one unnamed audio track and no text
  tracks.
- **The subtitles' window.** On a C2 (webOS 9.2.2, aerial) and a G2 (webOS
  10.3.1, aerial) switching them on closed the player 3 to 8 s later (#3145),
  the log showing a card window with no app id at that moment and nothing of a
  crash. LG's broadcast service draws them in a `_WEBOS_WINDOW_TYPE_CARD`
  window of its own and attaches it to `subtitleLayer` (teletext:
  `ttxSubtitleLayer`) in the window group named after the app the channel plays
  in. LG's Live TV and HDMI apps declare such a group in `appinfo.json`
  (`windowGroup`, `owner: true`, the layers at `z` -20 and -19).
- **Their depth.** On an OLED42C24LA (webOS 9.2.2) a native window attached to
  the player app's `subtitleLayer` stands in for the TV's. Over an internet
  stream it is hidden at `z` -20 and -1, and shows at 0 and above. Over a
  `tv://` channel with no signal it shows at -20 too, as there is no picture to
  hide it, which is not a test.
- **The remote.** In front of the page, the window takes every button. The
  window manager gives the remote to the topmost window of a group unless the
  group has been asked for its owner (`focus_owner` of
  `wl_webos_surface_group`). Asked once, it stays with the owner for later
  windows too. `PalmSystem.focusOwner()` asks the same, but does nothing from
  the owner's page, only from one attached to a layer, so the server asks over
  the window manager's socket, `/tmp/xdg/wayland-0` (`lib/layerfocus.js`), in
  about 50 ms. The call numbers are the same on webOS 4.4.3. Tried in the
  Glasshouse IPTV app and in Glasshouse Home in LG's place.
- **Two layers at one depth** in `ownerInfo.layers` stop the web engine: two of
  its threads run at a full core each, and the app never comes to the front,
  until the engine restarts.
- A web app asking for a group that does not exist is closed by the TV.
- **Glasshouse Home in LG's place.** sam reads the group only when it rereads
  the app, so a release that adds it to a mounted Home takes effect once the TV
  restarts or Home is switched off and on (`getAppInfo` shows `windowGroup` or
  not). `samHasManifest` leaves it out on purpose: a TV that does not report it
  would refuse Home.
- **On webOS 4.4.3** (OLED65B8SLC, satellite) BBC News HD's are drawn over the
  page, switched on by the TV's own subtitle settings alone.
- **Channel state.** `utp.broadcast/getChannelState { broadcastId }` answers
  `videoSignalState: "good"` on a channel with a picture.
- **Sound alone.** On a 43NANO793NE (webOS 5.6.2, cable), radio services whose
  channel list says `Radio: false` and whose `getVideoInfo` has width and
  height 0 answer `getChannelState` with `channelScreensaverType: "AUDIO_ONLY"`.
  The first answers are `UNKNOWN`; on a tuned channel it changed about 5 s
  after the switch, and about 11 s after the page opened on a cold launch, so
  the page waits up to 13 s for it before handing the channel to LG's Live TV.
  Once reported, the page enters radio mode instead.

On an OLED42C24LA (webOS 9.2.2) with no aerial, five channels (`12_0_301` to `303`,
`501` and `502`, each `_61696_..._9018`) come over the internet and carry no broadcast picture. The channel list calls
them `Terrestrial` all the same, and marks them `rfIpChannel: true`. LG's Live TV runs the
app the channel starts, a BBC iPlayer sign-in screen, 0.8 to 1.06 s after
`tv/openChannel`. The page stays black: `playing` after 55 to 70 ms,
`videoWidth` 1920, and `utp.broadcast/getCurrentVideoInfo` with `width: 0`.

## IP channels and the channel on now (50NANO816PA, webOS 6.5.3)

Measured on 30 November 2026, with only LG Channels' IP channels (Pluto TV
among them) tuned and no aerial, cable or satellite channels:

- `com.webos.service.apiadapter/tv/getChannelList` answered with no channels,
  also while an IP channel played in Live TV. So did
  `com.webos.service.iepg/getChannelList {}`.
- `com.webos.service.iepg/getChannelList { "channelMode": "IP" }` listed 182
  IP channels with the adapter's fields (`channelId` such as
  `11_3_686_65535_0_0_0`, `channelNumber`, `channelName`, `Radio`, `skipped`,
  `Invisible`), and `imgUrl`, a local logo path, on 181 of them.
- `tv/openChannel { channelId }` with one of those ids tuned it and brought
  Live TV to the front, from Glasshouse Home too.
- `com.webos.service.utp.boot/getLastChannelId` named `3_0_1_0_0_0_0`, an
  empty cable channel 1, while an IP channel played.
- `com.webos.service.apiadapter/tv/getCurrentChannel` named the IP channel
  playing while Live TV was in front, and answered "There is no active
  broadcast" from about 0.5 s after Live TV left. With `subscribe: true` it
  answered at once and again on each channel change within Live TV (686, 910,
  686).
- On an OLED65B8SLC (webOS 4.4.3, satellite; 23 December 2026)
  `com.webos.service.utp.boot` is not on the TV. `tv/getCurrentChannel` named
  the channel while Live TV was in front, and failed with "internal error" by
  the first poll after the guide opened over it, so the channel has to be
  followed with `subscribe: true`. That named a channel reached with the
  remote's Channel Up as well.
- A subscription made in the same moment Live TV came to the front answered
  once with `returnValue: false`, `errorCode: -1000` and "com.webos.service.utp/bind
  returns invalid result(response error)", and then stayed silent through
  channel changes. A new subscription a second later worked.

## What the player is doing (webOS 4.4.3, B8; webOS 9.2.2, C2)

- The B8 answers `com.webos.service.acb/getForegroundAppInfo` with an `acbs`
  pipeline list, each with `playStateNow` and `playerType` (`external input`
  for HDMI). The C2 has no such service ("Service does not exist").
- With `subscribe`, the B8's acb sends each change: a station paused in our
  player read `playing`, `paused`, `playing`. Live TV (`tv`) and an HDMI input
  read `playing` all the time. The B8's `com.webos.media` has no
  `getForegroundAppInfo` ("Unknown method").
- A C1 (webOS 6.4.0) has no acb either. An app playing through Web Audio
  (Afterglow, a music visualiser built as a web app) gets an empty
  `foregroundAppInfo` from `com.webos.media`, so its state can't be read.
  KEY_PLAYPAUSE (164) injected on the remote's device never reached it as a
  key event; KEY_PAUSE and KEY_PLAY arrived as keyCode 19 and 415, and
  paused and resumed it.
- On the C2, `com.webos.media/getForegroundAppInfo` gives
  `foregroundAppInfo: [{ appId, playState, type: "media", mediaId, windowId }]`:
  YouTube read `playing`, then `paused` after the remote's Pause key, and the
  list was empty on HDMI 2. `com.webos.media/pause` with that `mediaId`
  answered `returnValue: false` and did not pause.

## Widevine DRM and ESN with SAM takeover (webOS 5.6.2, CX)

- Restarting `sam.service` (`killall -9 LunaExecutable` and `systemctl kill -s 9 sam.service`) or bind-mounting over `/usr/palm/applications/com.webos.app.home` breaks Widevine DRM and ESN initialization: Widevine and ESN show as "Unknown" in TV Information, and DRM streaming playback fails. Running Glasshouse Home as a standalone app (`com.tvweb.home`) directed by `remotekeys-filter.js` leaves `com.webos.app.home` and sam untouched, keeping Widevine DRM and ESN functional.

## Widevine DRM and ESN with the bind mount (webOS 10.3.2, B4)

Reported on an OLED77B46LA, webOS 10.3.2 (33.31.75), Glasshouse 0.146.2, with Glasshouse Home on (#1421).

- With `/var/lib/tvweb/home-takeover` bind-mounted over `/usr/palm/applications/com.webos.app.home`, `com.webos.service.sm/crypto/checkSeStore` with `{"id":["esn","widevine"]}` reported both keys with `isOk: true`, and TV Information showed an ESN and a Widevine ID rather than "UNKNOWN", which it shows for a key that call does not return.
- With the same mount on 0.143.1, Netflix, Prime Video and the Apple TV app played (#1315).
- sam took the change through `blockSystemApp` and `releaseBlockSystemApp`, never a restart. Where the CX above (webOS 5.6.2) lost both keys with the mount, this TV kept them.

## Tvheadend MPEG-TS startup on an LG CX

On an OLED55CX6LA (webOS SDK 5.6.2, firmware 04.64.00), the native player reported `playing` with its clock still at zero, then emitted `waiting`. Channel 4 delivered data throughout the wait. In one tune the wait lasted about 3.1 seconds before the clock advanced. Glasshouse keeps **Connecting** visible until the clock first moves.

The native video plane also followed the CSS width limit of the preview element. Applying the limit only to the small preview gave the full-screen player a 3840 × 2160 output rectangle on the same panel.

## IPTV after Active Standby (webOS 5.6.2, CX)

Measured on an OLED65CX9LA, Glasshouse 0.143.0, Quick Start+ off. Active Standby, for 8 seconds and for about 3.5 hours, left the server running. The power state went Active Standby to Active, on by `remoteKey`.

- Wake put `com.webos.app.livetv` in front (`bootManager`), and Glasshouse opened `com.webos.app.home` over it 4.5 s later. Both windows are `_WEBOS_WINDOW_TYPE_CARD`. Live TV was hidden as Home was shown. The view answered in 1 s, so it was the page that had stayed up.
- An IPTV channel then received an MPEG-TS URL and gave up after 12 s with no picture and no media error (`why=nopicture`, `tries=0`). Further channels did the same, including after the screen saver. Another app on the TV played, and the same stream played on another device at the same time.
- `killApp` of `com.webos.app.home` and a launch loaded a new page. The next channel started in 1.2 s at 1920×1080. A reboot does the same. Closing the app while it was in front made `last_input_handler` open Live TV.

## Muting and pausing (webOS 5.6.2, CX)

- `com.webos.audio/setMuted` only changes audiod's own status: the TV keeps
  playing and `com.webos.service.apiadapter/audio/getMute` stays false.
  `apiadapter/audio/setMute { mute }` mutes it and shows LG's mute icon.
  Switching on from standby, or a reboot, clears the mute.
- With sound through an ARC soundbar (`external_arc`),
  `com.webos.audio/setVolume` left the volume as it was. Not looked into
  further.
- `com.webos.service.networkinput/controls/pause` paused a playing video in
  YouTube, Netflix, Apple TV and Peacock. Paramount+ only shows its player bar
  on the first one and pauses on the second. On YouTube's browse screen it
  does nothing.
- `applicationManager/pause { id }` sends the app `pause` but leaves it the
  foreground app; YouTube stopped, and a `launch` afterwards left it on a
  black screen for over 25 s. `com.webos.media/pause` fails on an app's own
  pipelines (`is_managed: false`).

## Pausing a locally served MPEG-TS stream (webOS 5.6.2, CX)

Measured on 9 November 2026 on an OLED65CX9LA, with a provider's MPEG-TS
channel recorded by curl to a USB stick and served from the TV to a page in
`com.webos.app.browser`:

- A `<video>` playing a local MPEG-TS stream that is still growing paused
  on the current picture, held it for a minute, and resumed at the same
  position. No HLS playlist or segments were needed.
- The provider answered curl's own User-Agent with HTTP 461 and
  `VLC/3.0.18 LibVLC/3.0.18` with the stream, alongside the one the TV was
  already playing: the 461 was the User-Agent, not a limit on streams.
- curl wrote about 0.9 MB/s; the stick takes about 30 MB/s. The CPU stayed
  idle and about 450 MB of memory was free.
- The stick was mounted at `/tmp/usb/sda/sda1` (tfat), with 114 GB free.
- A process started over SSH died when the session closed unless started
  with `setsid nohup ... </dev/null &`.

In Glasshouse Home on the same TV, the Magic Remote's (MR20) Pause and Play
reached the page and paused and resumed a channel played from the
recording; the page takes 19 as Pause and 415 as Play, and which code each
key sent was not logged. The MR20 has no Stop key.

The worker's first curl died there with ``uv_close: Assertion
`!uv__is_closing(handle)' failed`` when started from the server socket's
listen callback, as in "Children that abort before exec".

A pause longer than a minute, which requests the player makes on resuming,
and webOS 4 and 9 were not tried.

## Network drives for recordings (C2, webOS 9.2.2; B8, webOS 4.4.3)

Tried on 1 January 2027 for #2782 and #3155, with a small test NFS server on a
Mac. No channel was recorded to it.

* Both kernels (5.4.268 on the C2, 4.4.84 on the B8) have NFS versions 2 and 3,
  CIFS and FUSE built in. NFS 4 is switched off on the B8 and not listed on the C2.
* NFS 3 over TCP mounts on both. There is no `mount.nfs`, so the options it
  would fill in are given by hand:
  `mount -i -t nfs -o addr=<ip>,vers=3,proto=tcp,mountproto=tcp,nolock,soft,timeo=20,retrans=2 <ip>:/<export> <folder>`.
* Windows sharing (CIFS): the C2 offers SMB 3.0 and 2.1. The B8 refuses both
  (`Unknown vers= option`), which leaves SMB 1. No share was mounted on either.
* 48 MB written and read once: 17.4 and 11.7 MB/s on the C2, 4.7 and 17.5 MB/s
  on the B8 over Wi-Fi. A channel needs about 1 MB/s.
* The B8 was suspended with the drive mounted and idle. It woke normally and
  wrote to the drive at once.
* Glasshouse's search for a USB stick took the drive as one when it was mounted
  under `/tmp/usb`, with no change to its code.
* With the server frozen, that search stopped the whole Glasshouse server for
  12.0 s on the B8 and 24.7 s on the C2, as `findStick` uses synchronous file
  calls and looks again every 30 s. A network drive needs those calls, and the
  ones in `lib/iptv-recordings.js`, made asynchronous first.
* Starting a recording empties the folder of other timeshift files, so two TVs
  sharing one folder would delete each other's. Each TV needs its own.
