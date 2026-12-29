# TV research

What has been found out about LG's webOS, dead ends included, so that nobody has to find it out twice. How Glasshouse itself works is in [Internals](../IMPLEMENTATION.md).

* **Search it before you investigate something.** It is one long page so that a single search covers it all.
* **Each heading names the TV and webOS version** the finding comes from. Other versions may differ.
* **Add what you find**, even if it led nowhere.

## Node memory reclamation on the B8 (OLED65B8SLC, webOS 4.4.3)

Keep `--optimize_for_size --max_semi_space_size=1` on Node 0.12.2.
During a burst of Apps requests, the JavaScript heap in use fell from
76.9 to 18.5 MiB while resident memory (RSS) stayed near 96 MiB. Node
kept the space for reuse. A high RSS reading alone cannot establish a leak.

With the [shared app list](https://github.com/rorygallagher2024/glasshouse/pull/2425),
each run started a fresh server on the same running TV. Beginning 30 seconds
after startup, a local client made 88 sequential `GET /api/apps` requests,
paused briefly, then made 96 more. It sampled `/api/update` after each
response and waited 50 ms before the next request. Neither run forced
garbage collection.

| Node flags | Mean sampled RSS | Peak RSS | Server CPU time | Median Apps response | 95th percentile |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current | 75.4 MiB | 98.2 MiB | 63.9 s | 566 ms | 716 ms |
| Current plus `--always_compact` | 73.2 MiB | 97.3 MiB | 62.3 s | 553 ms | 722 ms |

Compacting on every full collection saved less than 1 MiB at peak in
this comparison. The small differences do not justify changing the defaults.
These are stress measurements on one TV. For typical use see the
[idle measurements](performance.md#idle-cpu-and-memory).

## Node ecdhCurve limits on webOS TVs (OLED48C11LB, webOS 6.5.3)

The [tv-specs](tv-specs/index.md) table documents the node version per webOS
series. It lists node 12.x for C1 and G1. This C1 runs node v8.12.0 on
webOS 6.5.3, firmware 03.53.45. The observation differs from the table.

The tls layer forces prime256v1 for ECDH when ecdhCurve is unset on node
0.12 and 8.x. Node 0.10 has no ecdhCurve handling and keeps the OpenSSL
1.0.1 default. That default offers P-256 only.

The ecdhCurve option accepts one curve name on node 0.12 and node 8.0 to
8.5. It throws on a colon-separated list on those versions. Node 8.6.0
added list support. Node 0.10 has no tls.createSecureContext. Node 12 and
newer default to auto and already offer P-384 and P-521.

A TLS 1.2 server with an ECDSA P-384 or P-521 certificate refuses a client
that does not offer that curve. A P-256 certificate server refuses a
client that offers only P-384 or P-521. A local server test verified the
two directions.

## Native compressed audio on a G3 (webOS 11)

In DLNA tests on 16 December 2026 both six-channel AC-3 and DTS core files
had eight channels on decoder out0 and two on the encoded out1. The first
port naming the codec was out0 for dec_ddp and out1 for dec_dtsx. Neither
in0 nor getAudioInputProperty supplied a channel count. The TV reported
Pass-Through with eARC on. An Atmos sample retained the Atmos flag at the
ARC node, and a DTS:X sample showed DTS-HD MA there on repeat. These are
TV observations. The receiver's active decoding mode remains unknown.

On 27 December 2026 (OLED65G33LA, webOS 11.2, 43.21.71) an app, Plyn, sent
TrueHD as MAT. getAudioInputProperty still named what the app had declared,
pcm in the capture kept and eac3 in another session. dsp0 was empty. In dsp2
the gluepr port with es=true and from-appsrc=1 had codec=mat, 8 channels at
192 kHz: the carrier's figures, not the source's. For a DD+ Atmos film in the
same app that port had codec=eac3 and atmos=true. The bypass and gain modules
had the same ids in both captures.

**Reading `/proc/aaudio/dsp2/dot_registry` holds up the sound.** On an
OLED55G66LS (webOS 11.2, 43.21.98) with a Sonos Arc on eARC set to Pass Through,
Emby playing E-AC-3 5.1, each read made an audio frame late: 45 to 65 ms after
the one before, instead of 32. Read every 2 s, the delay added up until the TV's
lipsync code skipped sound to catch up (`_lipsync_core ... d:-202(ms)
action:NORMAL[2]->SKIP [3]`), heard as brief cuts. With no reads there were no
late frames for about a minute (#2891). So nothing should read it on a timer
while an app plays.

## DNS-only connectivity checks (webOS 9 and 10)

ConnMan 1.35 on an OLED55C22LB (webOS 10.3.1, executable build ID
`23cc9b42236b20dcb07b3a74f2bc1f56088d30f6`) selects a DNS-only online check
when `TakeDnsIpResolutionAsOnline=true` is set under `[General]` in
`/etc/connman/main.conf`. Disassembly showed separate DNS-only and HTTP paths,
with the setting read at daemon startup. The Luna `checkinternetstatus`
request sets the service's `RunOnlineCheck` property, but in DNS-only mode no
HTTP request is sent. An OLED42C24LA (webOS 9.2.2) has the same setting.

Bind-mounting a copy of `main.conf` with the setting false and restarting
ConnMan brings the HTTP check back, and simulation then confirmed within 5
seconds on the OLED42C24LA. The mount does not survive a reboot, so it would
need a ConnMan restart, and a few seconds offline, at every start. As these
TVs already count themselves online whenever the lookup succeeds, which the
alternatives need anyway, Glasshouse does not offer the check on them.

## AirPlay and the ConnMan probe (OLED65C68LA, webOS 11)

On this TV, ConnMan 1.35 uses `http://lgtvonline.lge.com/` for the IPv4
check in `/etc/connman/main.conf`. With internet access blocked at the router,
AirPlay reported that it needed a network connection after a restart.
A local HTTP 200 response with `X-ConnMan-Status: online` let ConnMan report
online and AirPlay screen mirroring worked over the LAN.

## WOWCAST availability (webOS 10.3.1)

The settings service lists both WOWCAST output values as visible and active
even while the wireless route is unavailable. On DFS Wi-Fi,
`com.webos.service.wowplay/getLatestConnectionInfo` returned
`connectable: false`, the reason `Wi-Fi is connected to 5Ghz DFS`, and a
disconnected registered device. `device.orchestraDevice` indicates whether
that soundbar supports the combined output. LG's Settings app reconnects a
registered soundbar with `p2pConnect`, passing its `address` and the requested
`soundOutput`.

LG's Settings app shows its connecting status for device states `connecting`
and `registering`. The connection service can first report a device object
containing only `p2pRequesting`. A connected device can also have this field
alongside its other details.

On webOS 10.3.1, a reconnect from HDMI ARC to standalone WOWCAST reported
`disconnected`, then `connecting` for 5.5 s, then `connected`. The audio
service kept `external_arc_sound_mode_sync` until it reported `wow_cast`
0.16 s after `connected`.

An LG soundbar playing over `tv_speaker_wow_cast` reported `i_curr_func: 21`
in `FUNC_VIEW_INFO`. Its selectable `ai_func_list` omitted 21.

## TV speakers with Optical (webOS 10.3.1)

LG's sound output description lists `external_optical` for Optical alone and
`tv_external_speaker` for Optical with the TV speakers. Both were visible
and active. It marked `tv_speaker_optical_arc` hidden and inactive.

## AI Sound Pro over HDMI ARC (webOS 10.3.1)

With `soundOutput: external_arc` and `soundModeSync: on`, LG's Settings app
shows AI Sound Pro for `soundMode: aiSound_soundbar`. The sound mode
description marks that value visible and active and hides `aiSoundPlus`.

The stock Sound menu displays **Select Mode(Sound Bar)** on this HDMI ARC
route. Its Settings app reads `com.webos.service.audio/getSoundOutput` and
uses `external_arc_sound_mode_sync` and `wow_cast` as the soundbar-only
routes. The combined WOW Orchestra routes use a different title. For the
tested ARC soundbar, `audio/master/getVolume` reported the same
`external_arc_sound_mode_sync` route.

## LG DS90TR over Wi-Fi with HDMI eARC (webOS 10.3.1)

A DS90TR connected to a TV on firmware 33.31.61 answered the LG Wi-Fi Speaker status requests on TCP port 9741 from a computer on the LAN. It advertised itself as an S90T over Google Cast and identified itself as DS90TR in the local control protocol. Its settings included Night mode, woofer, center, side, height and rear levels, bass, midrange and treble. Its woofer value was 19 with a reported range of −15 to +6. The local protocol counts levels from the minimum, giving +4. The bar also reported a calibration status.

The framing is documented in [python-temescal](https://github.com/google/python-temescal) and the level offsets in [LG Soundbar Plus](https://github.com/diogolccsilva/ha-lg-soundbar/blob/main/custom_components/lg_soundbar_plus/number.py).

## LG SK10Y over Wi-Fi with HDMI ARC (webOS 4.4.3)

An SK10Y connected to an OLED65B8PUA (`05.50.70`) answered the five views on TCP port 9741, with several differences from the DS90TR:

- `PRODUCT_INFO` returned only `i_network_type`, `i_model_no`, and `i_model_type`, omitting `s_model_name` and `s_uuid`. `MAC_INFO_DEV` provided `s_uuid`, `FUNC_VIEW_INFO.s_bt_name` reported `"LG SK10(BD:64)"`, and `SPK_LIST_VIEW_INFO.s_user_name` reported `"Sound Bar"`.
- `SETTING_VIEW_INFO` used `b_night_mode` in place of `b_night_time`, and `b_auto_display` in place of `i_back_light`.
- `EQ_VIEW_INFO` reported `i_bass: 5` and `i_treble: 5` without `_min`/`_max` bounds; setting `i_bass` and `i_treble` accepted `0`–`10` and rejected `11` (`"set data fail"`), corresponding to `-5`–`+5`.
- `FUNC_VIEW_INFO` reported `i_curr_func: 7` (ARC) while `ai_func_list` listed `15` (`OPT / HDMI ARC`).

## Native DTS playback on the G5 (webOS 10.3.1)

OLED83G54LW.BEKYLJP, firmware 33.31.68, read and tested on 26 October 2026.
The AVC-A10H receiver advertised DTS and DTS-HD, with eARC negotiated and
Pass Through selected. Receiver capability did not enable native DTS.

A generated silent DTS/48 kHz/5.1 MKV failed in the stock GStreamer pipeline:
`matroskademux` emitted `audio/x-unknown, codec-id=A_DTS`, and `decodebin`
reported a missing decoder. Temporarily setting `tv.model.edidType` to
`TrueHD+dts`, verifying it and restarting ARC did not change that result.
The original `TrueHD` value was restored and verified. The demuxer could
extract the elementary DTS data; feeding it to `decodebin` with explicit
`audio/x-dts` input caps instead reported `Missing decoder: DTS`.

`dts_audiodec` was unregistered, and the DSP0 processor inventory contained
no DTS decoder. LG's `audiosink` advertised raw audio input and refused a
direct `audio/x-dts` connection. These are native playback boundaries, not
proof that a new compressed bypass implementation is impossible. Plex's
server-side direct-play state and source codec do not establish successful
DTS output from the TV.

The separate standard ALSA sink advertised framed DTS, but the configured
`iec958` and `spdif` devices failed to open with ENOENT. Live ALSA configuration
resolved `pcm.iec958` to an absent `cards.pcm.iec958` profile. A bounded
compressed-DTS probe through `hw:0,0` negotiated no compatible format; its
supported caps were raw PCM. This does not establish a working alternative
native compressed-output route.

The HDMI-only lg-g5-dts helper targets a different kernel binary despite
the same `5.4.268-329.ptl4tv.5` release string. Eight of its nine original
64-byte code guards failed against this TV's captured boot image; live
kernel symbols also placed the DTS support gate at a different address.
The old addresses must not be reused on this firmware.

A separate exact-target native carrier trial on this 83-inch G5 reached an
AVC-A10H as DTS. DTS core frames were wrapped in IEC 61937 bursts, matching
FFmpeg's SPDIF output byte for byte. LG `audiosink index=0 pcm-bypass=true`
accepted the S16LE/stereo/48 kHz carrier. The native renderer port was
`0x100`, including for PCM bypass. Connecting it to output3 and setting
`audio_hal_earc_set_output_format(1, 48000)` produced receiver `SYSDA DTS`.
The original encoder3-to-output3 connection was restored afterwards.

The prototype `dts_audiodec` GStreamer element accepts both `audio/x-dts` and
the stock demuxer's `audio/x-unknown, codec-id=A_DTS`. A 30-second Matroska
pipeline selected it automatically and completed with DTS receiver lock and
normal EOS cleanup. LG creates the native renderer only after output-caps
negotiation, so the forwarder sets PCM bypass and negotiates before acquiring
the route. Its input caps must retain the compressed channel count independently
of the two-channel IEC carrier. A suspended producer exhausted its renewable
20-second lease; the original route returned and resumed forwarding failed
closed. These observations establish the native DTS-core route, not lossless
DTS-HD forwarding or compatibility with every app.

Native app playback uses a different starting graph from an idle TV. The
OLED83G54LW connected renderer_1_out0 to mixer_0_in1, then
mixer_0_out0 to output_3_in0, whereas the idle trial used encoder3 as the
output source. The native helper records and restores that source kind. It
revalidates the exact source/port under the block-manager operation mutex
before replacing output3's input; the mixer-to-output1 connection is retained.
Cleanup preserves a foreign replacement route. Standard mutex imports use
loader relocations; private locked block-manager entry points retain code
guards verified against the running image.

LG supplies GST_PLUGIN_PATH_1_0 and disables registry updates, so an
unversioned plugin path alone did not reach app players. The native package
sets both paths, uses a private registry and binds a checked copy of
gstcool.conf, selecting the forwarder ahead of decproxy as a software element.
Plex then direct-played Casino's DTS-HD MA/DTS:X track without transcoding,
while the Denon reported DTS core. Seeking, a toast and a 24-second pause/resume
retained that route. A real eight-second clip completed with EOS restoration;
a killed native player restored the PCM route, and the next player recovered
from its orphaned module. Those core-mode trials did not qualify lossless extensions or audible quality.

The first DTS-HD trials supplied type 17 packets matching FFmpeg at both
192 kHz stereo and eight-channel HBR rates. LG accepted those raw caps, but
the Denon reported an unidentified bitstream. The captured output stride was
32 bytes for both eight-channel S16LE and four-channel S32LE carriers;
LG's idle MAT path used 16 bytes. Those initial trials did not establish receiver-side lossless forwarding.

In the matched kernel, `aren_start` selects two bypass output channels when
the PCM input has fewer than three channels, and eight otherwise. The same
rule applies to `pcm_multi_ch`. `renderer_set_pcm_bypass_rts_out_channels`
sets the bypass SRCBIN's `out-channels` property. The audiosink caps field
`out-channels` does not override that kernel rule. A packed four-channel
S32LE carrier therefore requires a separate output-channel adjustment before
its byte layout can be assessed on the receiver.

On 27 October 2026, shared-buffer snapshots located an alteration between
the renderer's input and the buffer after bypass SRCBIN/lipsync. LG's
`renderer_set_pcm_format` builds a 32-byte command: eight little-endian u32
values for input rate, channels, bits, endian, unsigned flag, then output
rate, channels and bits. Endian 0 is LE and unsigned 0 is signed. Command
`0x50020020` normally targets renderer+48; a temporary trial targeted the
known bypass SRCBIN at renderer+52 instead. Setting input 192 kHz/eight
channels/16 bits and output 192 kHz/eight channels/32 bits preserved complete
FFmpeg DTS-HD bursts in the high halves of S32 samples, with zero low halves.
This established byte preservation at that buffer, not at the eARC wire.

The eight-channel post-converter ring interleaves 32-byte record headers with
8192-byte payloads. Its header words were `[2,12,10,4,256,0,0,8192]`; treating
those headers as samples falsely suggests inserted data. Physical ring
addresses change between players and must be traced through each live module
graph. SRCBIN property queries returned -1 even with a distinct initial
sentinel, so they did not establish the actual format.

LG's output setup separately calls `aud_clock_update_output` before its eARC
HAL operations. The output3 clock callback on this firmware was
`aud_hal_set_arc_sample_rate`. A temporary trial changed and read back its
rate as 192 kHz, then explicitly restored 48 kHz and the saved flag. Both
the two-channel and eight-channel DTS-HD trials still produced receiver
`Unknown` with no sample rate. The installed DTS-core helper remained
unchanged. Neither the format command nor the clock change alone qualifies
lossless forwarding.

The complete eARC sequence on 27 October 2026 established DTS:X reception.
After the bypass SRCBIN command and output-clock update, the trial mirrored
LG's mute, channel, non-PCM format, unmute and `set_on` operations. A second
channel call after the format change selects the non-PCM branch. Calling
`audio_hal_earc_set_on` with the saved on-state reprogrammes the link even
when it is already on. The Denon then reported `SYSDA DTS:X`, signal 31 and
48 kHz from the unchanged type 17 HBR carrier. Mode 6 and compressed layout A
(layout field 0) worked; layout B was not required. The HAL takes a physical
192 kHz rate, while its channel-status sampling code represents 768 kHz.

Passive snapshots of all four 16 KiB eARC hardware source rings contained
bit-exact carrier words in the high halves of S32 samples, with zero low
halves. Their stereo pairs followed input channels 0/1, 2/3, 4/5 and 6/7.
The DSP's `output-channels=2` property therefore did not establish that six
channels were missing from the multichannel hardware output.

The deployed forwarder also reached DTS:X through `com.webos.media` with a
real Casino DTS-HD MA/DTS:X clip: 297 complete HD frames, zero core-only frames
and 145 startup frames replaced with silence. Native app preroll precedes
LG's delayed format event, so the module keeps the HAL muted while configuring
or recovering the output; the element emits silence until `hd_ready` is set.
The true HAL mute is channel-status word 2 bit 18, distinct from the DSP
output's mute byte. Cleanup restored the mixer route, removed the module and
restored the original output clock. These muted trials establish transport
and receiver identification, not an audible quality assessment or every app's
compatibility.

Plex subsequently direct-played Casino's original MA/DTS:X track without
transcoding and retained receiver DTS:X through seek, a notification and a
24-second pause/resume. Stop restored normal routing. Native media-service
clips also completed with EOS restoration for MA stereo/5.1/7.1, HRA, ES,
plain DTS, DTS:X IMAX, DTS 96/24 and 96 kHz MA. The receiver's protocol uses
generic DTS-HD, DTS and DTS:X labels; these do not independently identify ES
or IMAX-specific receiver processing.

One remuxed DTS 96/24 clip was refused by uMS before forwarding started.
FFmpeg had written Matroska SamplingFrequency 96000, whereas the original
track says 48000. Changing only that field and the Tracks CRC, with identical
compressed-payload and packet hashes, made the native clip play and the
receiver report 96 kHz. The uncorrected clip played through gst-launch. A
separate real 96 kHz MA track with a 96000 container frequency also played
through uMS, so this does not establish a general native 96 kHz limit. The
precise reason uMS refuses the mismatched DTS 96/24 header is unresolved.

On this G5, a whole-category `getSystemSettings` sound query returned digital
output `auto`, while named queries for `soundOutputDigital` returned the
actual `passThrough` value. Both answers were successful and repeated without
a setting write between them. Using the category answer alone falsely blocked
re-enabling the DTS helper. Audio status prefers named output values and
retains the category answer as a fallback; sound rows request only keys found
in the category response, avoiding unsupported keys on older TVs. These are
reading changes, not changes to LG's sound settings.

With the current-settings reading corrected, the live dashboard disabled an
active HD stream and re-enabled the selected HD mode. ARC reconnection needed
a settling interval after the service restart. A forcibly killed native media
pipeline returned output3 to LG's route; its idle orphaned module was removed
when the next player acquired HD output. A subsequent native PCM Matroska clip
reached the receiver as PCM at 48 kHz with no DTS module active.

App switches on 8 November 2026, in HD mode with Plex, Disney+, YouTube,
Netflix and live TV. When Plex resumed a title after another app had played,
the forwarder's first frame arrived while the pipeline still held `fakevdec` in
place of `lxvideodec` and playsink had no audio chain; the `audiosink` appeared
100-300 ms later. Refusing then made Plex transcode to PCM in place of DTS. The
same wait was needed, at 100 ms, on one ordinary start. When another app played
while Plex was in the background, LG connected that app's source to output3
and the module stood down, ending the lease. uMS paused Plex's pipeline and
played the same one again when Plex returned, so its forwarder, which had
failed for good once its lease ended, had to take the route again: doing that
on the same sink, left in bypass, brought DTS-HD back. Plex twice stuck on a
grey screen when reopened with no media pipeline at all; its cause was not
established. Disney+ DD+, YouTube
multichannel PCM, Netflix and live TV each took output3 from a held DTS route
and played normally. The kernel log (`/var/log/legacy-log`) records each
`audio_hal_earc_set_*` call with the calling thread, which separates LG's eARC
set-up from the module's.

## Native DTS playback on the B4 (webOS 10.3.2)

Probed on an `OLED77B46LA` running webOS `10.3.2` (firmware `33.31.75`, Realtek
`rtd2885p`) connected to a Sonos Arc Ultra over eARC (Glasshouse issue #1379).

- **EDID and GStreamer elements**: `tv.model.edidType` reports `TrueHD+dts`.
  GStreamer includes `dcaparse` and `omxdtsdec` / `omxdtsdec1` (`Rank primary + 1
  (257)`), accepting `audio/x-dts`, `audio/x-dtsh`, `audio/x-dtsl`,
  `audio/x-dtse`, `audio/x-dtsx` and `audio/x-raw`, and logs `../git/omx/gstomxaudiodec.c:788:
  invalid property id 20 for "downmix"`.
- **Direct GStreamer pipelines fail outside LG's media stack**: `matroskademux
  ! decodebin` on a silent 6-channel 48 kHz `dts51.mkv` fails with `Missing
  decoder: audio/x-unknown (audio/x-unknown, codec-id=(string)A_DTS, ...)`.
  `dcaparse` stops with `Failed to get media type from upstream`, and feeding
  framed `audio/x-dts,framed=(boolean)true,rate=(int)48000,channels=(int)6` into
  `omxdtsdec` fails with `Could not initialize supporting library.`.
- **Player path and kernel procfs**: Jellyfin direct-playing a 6-channel
  1.5 Mbps DTS MKV outputs DTS to the Sonos Arc Ultra over eARC
  (`starfish-media-pipeline`: `vdec: H264 high 4.1`, `adec: audio/x-dts`;
  `audiooutputd`: `input_source: MEDIA`, `input_codec: dts`,
  `earc_output_codec: 4`, `arc_output_codec: 4`, `sound_output: external_arc`).
  `/proc/rtkaudio` holds only `debuginfo` (no DSP0 inventory).

## Native DTS:X playback and HDMI eARC routing on the C4 (webOS 10.3.1)

Measured on an `OLED77C47LA.DVSQLJP` (board `O22N2_DVB_EU`), firmware
`33.31.68`, webOS `10.3.1`, with GStreamer `1.24.0` and AArch64 kernel
`5.4.268-329.ptl4tv.5` (#1862). The compressed boot image
(`/boot/Image.lz4`) has SHA-256
`34fcd78b52eb134117a00c2f55cc36939e701a85b628e909ac7098ed38ed7ef2`.
The release string matches the G5 above, but binary compatibility has not
been established.

### HDMI forwarding

`tv.model.edidType` reports `TrueHD+dts`. The negotiated link from
`arccontroller/getARCState` is eARC, with eight-channel DTS-HD and DTS-HD MA
receiver descriptors (`5f5401`). All four HDMI inputs declare DTS-HD
(`5f7e07`). A Fire TV Stick running Kodi produces DTS:X reception when
connected directly to the receiver, but not through the TV's stock routing,
even with Pass Through selected.

During the HDMI DTS:X trial, `/proc/lgtv-driver/audio/hdmi` reported
`Codec=DTS_HD`, `SamplingRate=192000`, and the active `adec.p1` reported
`UserCodec=DTS_HD`, `CurCodec=DTS_X_P1`, `SrcCodec=DTS_X_P1`.
ALSA control `Sndout EARC Outputtype` (card 0, numid 92) read
`2,10,0,0,1`. A temporary runtime change:

```sh
amixer -c 0 cset numid=92 2,10,0,0,0
```

changed the routing as follows:

| Observation | Stock | Modified |
| --- | --- | --- |
| ARC OutputCodec | AUTO | Pass-Through |
| eARC Codec_type | 10 | 10 |
| eARC Mix_option | 1 | 0 |
| ConnectedMixerPort | 0x20 | 0x0 |

The stock block graph contained
`renderer_1_out0 -> mixer_0_in1`,
`mixer_0_out1 -> encoder_3_in0` and
`encoder_3_out0 -> output_3_in0`. After the change, the encoder was
disconnected from output3 and the bypass connections appeared:
`renderer_1_out100 -> mixer_0_in100` and
`mixer_0_out100 -> output_3_in0`.

The receiver identified DTS:X after stopping and restarting playback.
Changing content reset the control. Stock HDMI DTS-HD MA selected
`2,10,0,0,0`, and TrueHD Atmos selected `2,6,0,0,0`; both established
the bypass graph without intervention. No independent receiver
identification was recorded for the DTS-HD MA comparison.

The successful DTS:X trial required no kernel patch, additional module,
EDID change or DSP firmware modification. It does not establish a
persistent fix or bit-exact transport. Changing live audio routing may
produce noise; the command is a record of the trial, not a general fix
for other models or codecs. See also
[dts_restore_plus #51](https://github.com/josippapez/dts_restore_plus/issues/51).

### Native Plex playback

The stock media pipeline logged `audio/x-dts`, while `audiooutputd`
reported `input_codec: dts_x_p1`, `earc_output_codec: 10` and
`arc_output_codec: 4`. The same ALSA control read `2,10,0,0,1`.
Clearing its mixing flag during native playback resulted in receiver PCM,
not DTS:X. A stop/restart trial with the modified control was not
established for native playback.

Both HDMI ADEC slots were closed and unstarted. The native block graph
contained `renderer_0_out0 -> mixer_0_in0`,
`mixer_0_out1 -> encoder_3_in0` and
`encoder_3_out0 -> output_3_in0`. DSP1's `encoderbin` instance
`032f0001` reported `codec=(str)dts_ma`.

DSP0's `decoderbin` instance `023e0009` had two output connections
through shared buffers to separate `appsink` instances in processor_15.
The renderer received data through `appsrc` instances in processor_14.
The userspace handoff and second decoder output's payload format were
not established. Some appsrc property reads blocked and were interrupted.

### Stock elementary-stream bypass interfaces

Unlike the G5 above, the C4 registers LG's stock `dts_audiodec`
(`GstLgAudioDecDts`, rank 128, `libgstlgaudiodec.so`).
It accepts `audio/x-dts`, `audio/x-private1-dts`, `audio/x-dtsx`,
`audio/x-dtsh`, `audio/x-dtse` and `audio/x-dtsl`; its source caps
are raw interleaved integer audio (1–8 channels, 1–384000 Hz).
It exposes a readable/writable boolean `es-bypass` ("ES Bypass Decoder
& Renderer", default false). The stock `/etc/gst/gstcool.conf`
separately specifies `dts_audiodec=290`.

The stock `audiosink` (`GstLgAudioRender`, rank 128) accepts raw
interleaved audio (1–10 channels), exposes `pcm-bypass` and
`pcm-multi-ch` (both default false), and an `es-bypass-done` signal.
`decproxy` implements `GstChildProxy`, accepts the same DTS-family
input caps and includes `audio/x-raw` and `audio/x-media` in its
source caps.

String inspection of `libgstlgaudiodec.so` found
`lgadec_set_es_bypass`, `lgadec_get_es_bypass`, `PROP_ES_BYPASS`,
`bitstream_passthrough` and the diagnostic
`Set ES Bypass (TRUE=bypass, FALSE=decoding)`.
`libgstlgaudiosink.so` contains `es-bypass-done` and `es_bypass_done`.
`libelement-audio-decoder.so.1.0.0` contains the C++ symbol
`Element::DecoderAudio::drvSetTPDecoderOutputMode(int)`.

DSP0 and DSP3 contain `dec_dtsx` and `reform_dtsx`; DSP1 contains
`enc_dtsx_p1`, DSP2 contains `dtsxren`, and processor_7 contains
`dtsxsrc`. The inventory does not establish that these components
are instantiated during a given playback session.

Relevant live kernel symbols include `decoder_create_bypass`,
`decoder_set_dtsx_bitstream_passthrough`,
`renderer_create_bypass_pipeline`, `renderer_get_uid_es_bypass_head`,
`renderer_get_uid_bypass_tail`, `renderer_get_uid_pcm_bypass_head`,
`renderer_get_pcm_bypass`, `renderer_set_pcm_bypass_rts_out_channels`,
`notifier_set_dtsx_bitstream_passthrough` and
`notifier_get_dtsx_bitstream_passthrough`.

These observations establish the presence of stock ES bypass interfaces,
not their runtime value or activation conditions in Plex, their exact
call chain, or successful native DTS:X forwarding. Whether this route
can replace the G5's custom PCM carrier remains open.

A live kprobe experiment on multiple DTS:X-related kernel functions
caused the TV to freeze and reboot. The responsible probe was not
isolated; root access survived and no persistent kernel or firmware
modifications were made. `audiooutputd` maps `libasound.so.2.0.0`,
but the writer of the eARC mixing control has not been identified.

## C9 HAWK2 audio EDID (webOS 4.10.2)

OLED65C9PUA, firmware 05.50.00, reported in #1078 on 28 October 2026.

- The C9 reports `tv.model.hdmiSwitchType: HAWK2` and `tv.model.edidType:
  TrueHD`. Source-facing EDIDs are returned by
  `com.webos.service.tv.systemproperty/getEdidData` with `inputType: 0` and
  logical `portNumber: 1..4`. On the measured mapping, HDMI 1 is receiver 3.
  The lower HDMI20 driver buffer does not hold this switch's source EDID.
- Its sound-settings response names the selected input in `dimension.input`
  (`hdmi1`), not `dimension.audioInput`. Its legacy audio and ARC queries can
  be unavailable. The `TrueHD` family name does not mean no DTS: the
  checksummed native EDID includes core DTS (`3d1ec0`) and DTS-HD (`5f7e01`).
- Receiver 3's status file gives the source's Audio InfoFrame channel count,
  allocation and sample frequency. Zero means unspecified, not stereo or
  48 kHz. The fields can remain through a pause, so they are source metadata,
  not proof of playback.
- The media-resource file declares DTS, DTSH and DTSE with six-channel limits,
  which does not show DTS-HD Master Audio decoding or DTS:X rendering.
- A Panasonic UB820 on HDMI 1 decoded DTS-HD Master Audio 5.1 to stereo PCM
  for a Sonos on eARC. With HDMI 1's EDID changed to declare six-channel PCM
  and a 5.1 speaker allocation, it sent PCM 5.1 instead. Writing the EDID is
  elforeign's separate helper, not part of Glasshouse.

## Audio declarations and the negotiated link (G3, webOS 9.2.2)

OLED55G36LA, firmware 23.25.55, kernel `5.4.268-320`, read on 25 October 2026:
`tv.model.edidType` is `TrueHD+dts`, `dts_audiodec` accepts DTS/DTS-HD/DTS:X
input caps, and DSP0 contains `dec_dtsx`. These are native declarations and
decoder evidence, not a receiver-side pass-through trial.

`arccontroller/getARCState` reported `arcActivation: ARC`, `audioDeviceType:
arc`, and a two-channel PCM receiver descriptor for the HDMI 2 STEREO 70s.
At the same time, `getARCEDIDInfo` reported `eARC: true` and DTS/HD/MAT SADs.
Its eARC flag and source-facing descriptors therefore do not identify the
negotiated link or the receiver's accepted formats. With TV speakers selected,
ARC state reported no active link and empty receiver descriptors.

The current HDMI input's `/proc/lg/hdmi20/portN/edid` provides a checksummed
CTA declaration even with ARC off. LG's public-input-to-receiver map must be
applied before selecting that file. The media-resource file lists local
playback codecs; it is a separate declaration from HDMI forwarding.

With no audio playing, the HDMI driver still reported `AudioData=1` and
`Codec=PCM`, with zero sampling rate and an unstarted ADEC. Those values are
not a live PCM signal. Native sound-output and Pass Through controls were
exercised and their original settings restored. The PCM-only receiver did
not provide a DTS reception test.

## A stale whole-category sound read (G5, webOS 10.3.1)

Reported in #1007 from an OLED83G54LW, firmware 33.31.68. `getSystemSettings`
for the whole `sound` category returned `soundOutputDigital: auto`, while a
query naming `soundOutputDigital` returned `passThrough`, as LG's menu showed.
Both answers were successful, and repeated with no setting written between
them. webOS 4.4 answers nothing to a named query that includes a key it lacks
(#954), so only keys the whole read returned are named.

## AV sync bypass on DSP delay (B8, webOS 4.4.3; C2, webOS 9.2.2)

On an OLED65B8SLC (webOS 4.4.3) playing 44.1 kHz stereo PCM on HDMI 2 with
Headphone / AUX selected (`avSync: off`, `avSyncBypassInput: off`), setting
`avSyncBypass` to `on` alone dropped `/proc/lg/amst0/status` `Headphone Delay`
from `35` to `0` ms and `/proc/lg/amst0/ren0/status` `delay` from `10` to `0` ms
(`45` ms to `0` ms total), while `Speaker Delay` stayed at `30` ms (`40` ms to
`30` ms). Restoring `avSyncBypass` to `off` returned `Headphone Delay` to `35` ms
and `ren0` `delay` to `10` ms. On an OLED42C24LA (webOS 9.2.2), `avSyncBypass`
likewise has `dimension: []` and toggles `on`/`off`.

`/proc/lg/amst0/status` on the B8 lists `Speaker`, `Headphone` and `Spdif` as
headings, each followed by `Connect Device`, `Volume`, `Mute`, `Delay` and
`Adjust Delay` lines; "Headphone Delay" above is the `Delay` line under
`Headphone`. Re-read on 6 December 2026 on HDMI 2 with Headphone / AUX and
44.1 kHz stereo PCM, it read `25` there with `ren0` `delay` `0`. Setting
`avSync` to `on` changed nothing; `avSyncSpeaker` `5` raised it to `125` ms,
and back to `25` at `0`. `Adjust Delay` stayed `0` throughout. `dec0` reported
`downmix: 1` and `channels: 2` for this stereo stream.

Extended `sound` category settings on the same B8 (44 keys) and C2 (75 keys)
both expose `supportATMOS`, `smartSoundMode`, `magicSpaceSound`, `volumeControl`,
`digitalAudioPriority`, `lgSoundSync`, `avSync`, `avSyncSpeaker` (`0..15` on B8
under dimension `input`, `0..60` on C2 under `audioInput`), and `avSyncSpdif`.
B8 uses `soundOptimizer` (`normal`, `stand`, `wall_mount`) and keeps `tvPowerSound`
`visible: false`; C2 adds `tvSetupConfiguration`, `soundModeSync`,
`deviceCntOfBtGeneral`, `tvPowerSound` (`visible: true`), `avSyncBtSurround`,
and `avSyncWisa`. Both store `dobyDigitalPlus` without the second `l`, and both
launch LG's speaker test via `com.webos.applicationManager/launch` on
`com.webos.app.customersupport` with `{ target: 'soundTest' }`.

Factory defaults for `audioBalance` and the `avSync*` delay keys read back from
`getSystemSettings` as strings (`"0"`), but LG's own Settings app writes them as
JSON numbers on both webOS 4.4.3 (B8) and webOS 9.2.2 (C2). On the C2,
`com.webos.service.audio` forwards `audioBalance` and `avSync*` changes verbatim
to `com.webos.service.audiooutput/quality/setSettings`, where `libumi.so.1.0.0`
(`umiTVAmplifier::setAmpAudioBalance` and `umiTVDelay::updateUserDelayValues`)
extracts them with `pbnjson::JValue::asNumber<int>()`. Writing a JSON string
logs `PBNJSON ... Trying to access 3 as a number` in `audiooutputd` and applies
`0` to the I2C amplifier (`aal_amp::AALAmplifier::setAmpBalance`) and delay
driver instead of the requested value; writing a JSON number produces no pbnjson
error and applies cleanly.

## Homebrew Channel screen saver apps

Read from their sources on 28 October 2026 (#1067). Custom Screensaver
(webosbrew), Aerial Screensaver (aabytt), Aerial webOS screensaver (rchalaaa)
and Idlegif each ship one QML file and bind-mount it over
`/usr/palm/applications/com.webos.app.screensaver/qml/main.qml`, from their
app or an `init.d` hook. On webOS 10.3.2 that file does not exist, as LG's
screen saver is Flutter, so Custom Screensaver's script stops with "Target file
does not exist". Each QML loads everything else by its full path: its app
folder under `/media/developer/apps`, or `/var/lib/webosbrew/idlegif` for
Idlegif's GIFs. Custom Screensaver's DVD logo is inside the QML. They use
QtQuick 2.4, with QtMultimedia, `WebOSServices` and `iLib` for the Aerial
ones. aabytt's also takes over `com.webos.app.videoads` on webOS 11.

On a B4 (webOS 10.3.2) with Aerial Screensaver 3.0.4, its boot hook runs
before Glasshouse's and bind-mounts its whole `assets` folder over
`com.webos.app.screensaver`, in the same shared peer group (`shared:40`) as
the `/media/developer` and `/mnt/lg/appstore` mounts of the developer apps.
A mount made on top of it propagates to that group, so it also lands over
Aerial's own
`/media/developer/apps/usr/palm/applications/org.aabytt.webos.custom-screensaver-aerial/assets`
and hides the QML there (#1378). Taking Aerial's mount off first, and then
mounting, leaves its folder as it was.

On a G5 (OLED65G56LS, webOS 11.2.0) with Aerial Screensaver 3.0.4's
`screensaver-main.qml` as the screen saver, tvpower went from `Screen Saver`
back to `Active` 1.0 to 1.4 s after the screen saver's window showed, as its
first video (3840x2160 HEVC) started. The same QML started with `qml-runner`
by hand, outside tvpower's screen saver state, went on playing. After

    luna-send -n 1 luna://com.webos.service.screenmanager/setScreenSaverMode \
      '{"appId":"com.webos.app.screensaver","mode":"manual"}'

the screen saver stayed up with its video playing, 15 minutes when left.
screenmanager's strings give `mode` as `auto` or `manual`, and have "full
screen playing" and "appId(%s) is manual mode" beside them. Aerial's web page
for these TVs sends `manual` at every start, and its source says why:
screenmanager ends the screen saver when it sees full-screen video, except for
an app in manual mode, and keeps the mode in memory until it restarts. Its QML
does not send it. Whether the mode outlasts a reboot was not seen: Glasshouse
sent it again 43 s after each of two boots, and the screen saver stayed up
after both.

## HDMI CEC devices (G3, webOS 9.2.2)

`com.webos.service.eim/getAllInputStatus` returns CEC devices in each HDMI
input's `subList`, with `id: SIMPLINK`. HDMI 2 on an OLED55G36LA reported
`STEREO 70s` at depth 1 and `PlayStation 5` at depth 2. Entries include
`osdName`, `cecpDevType`, `vendorId`, `physicalAddress` and `uniqueId`.
Non-SIMPLINK entries can describe universal-remote configuration instead.

On the same TV, unplugged HDMI 1 and HDMI 3 returned `connected: true`, but
`hdmiPlugIn: false`, `hdmiSignalExist: false`, `lastUniqueId: -1` and empty
sublists. Where present, `hdmiPlugIn` takes precedence over `connected` for
plug detection. The device list does not report per-device power state.

On a C2 (webOS 9.2.2), `connected` follows the cable: a cable with nothing on
its other end read `connected: true`, `hdmiPlugIn: false`, ports with no cable
`false` for both, and a PC switched off at the wall `hdmiPlugIn: true`. A B4
(webOS 10.3.2) reported `connected: true` on all four ports, two with no cable
(#1382), as the G3 does. So `connected` tells a cable apart only on a TV where
some port reports it `false`; the Metrics tab shows such a port as Cable only.

### A receiver with two CEC roles (C1, webOS 6.5.3)

In [#929](https://github.com/rorygallagher2024/glasshouse/issues/929), the
OLED65C1PUB listed a Sony STR-AN1000 twice at depth 1 on HDMI 2. The entries
had the same name and physical address (8192, or 2.0.0.0), with logical
addresses 3 for the tuner and 5 for the audio system.

### Selecting and waking a source through a receiver (G3, webOS 9.2.2)

LG's installed `InputPicker/Controllers/ConnectionsInterfaces/Interfaces.qml`
passes a device's EIM `uniqueId` as HDMI launch parameters
`{id: "uniqueId", value: "8"}`. `inputcommon`'s `DeepLinkHandler.qml` passes
them to `ExternalDeviceControlInterfaces/SimplinkController.qml`, which calls
`com.webos.service.eim/cec/setCECUniqueId`. Without the parameters, that
controller uses the input's `lastUniqueId`, or its first SIMPLINK device.
On HDMI 2 with no remembered source, this selected the STEREO 70s receiver
(ID 5), leaving the PS5 (ID 8, physical address 2.4.0.0) asleep.

`lastUniqueId` follows each selection at once: on 27 October 2026, launching
HDMI 2 with the PS5's ID set it to 8, with the receiver's ID to 5, and a
later plain HDMI 2 launch left it at 5. It is the TV's own record of which
device on a port was last chosen. Whether the PS5 waking itself (One Touch
Play) updates it was not tested.

On 20 October 2026, with the PS5 confirmed in rest mode, switching through
HDMI 4 and Home then launching HDMI 2 with its device ID woke it. CEC history
showed `Set Stream Path` to 2.4.0.0 and the PS5 replying `Report Power Status`
with `On` (`80:90:00`). The patched Glasshouse Home tile also woke it from
standby; LG's service sent the CEC Power key itself. No separate power key
is needed in Glasshouse. A DISPLAY capture showed the receiver's logo even
while the PS5 reported On, so that picture alone does not establish console
power state.

## LG's recent-input preview (G3, webOS 9.2.2)

Read from the installed QML on 29 October 2026. With Glasshouse mounted over
LG's Home, the original app remained readable at
`/var/palm/jail/com.webos.service.voice.performer/usr/palm/applications/com.webos.app.home`;
no unmount was needed.

**Recent Input embeds the input app through App View.** In Home's `qml/`,
`UserInterfaceLayer/Containers/Sub/DeviceInfoTileComponent.qml` enables live
preview only when `lastInput` equals `physicalLastInputApp` and both settings
have arrived. For HDMI, its guest parameters are
`{id: "deeplinkAppViewExt", sender: "home"}`, without a CEC device ID.
`Interfaces/AppViewInterfaces/AppServices.js` maps its calls to
`com.webos.service.multiviewcontroller`. `AppViewInterfaces.qml` subscribes
to `getAppViewStatus`, then calls `createAppView` with:

```json
{
  "hostAppId": "com.webos.app.home",
  "guestAppId": "com.webos.app.hdmi4",
  "guestAppParams": {"id": "deeplinkAppViewExt", "sender": "home"},
  "mode": "pip",
  "usageType": "appview",
  "guestAppLayout": {"x": 35, "y": 636, "width": 338, "height": 190}
}
```

The rectangle above is the service wrapper's default; the call uses the
tile's current absolute rectangle. The subscription reports completion as
`appViewStatus.eventStatus`: `appViewCreateCompleted` or
`appViewChangeCompleted`. Showing and hiding use `setAppViewStatus` with
`hostAppId`, `guestAppId` and `event: "focusInGuestApp"` or
`"focusOutGuestApp"`; focus-in also carries `guestAppLayout`. Home destroys
the view with `destroyAppView {}` on exit or power-off and handles
`appViewDestroyCompleted`. A recent HDMI input has a 1000 ms focus delay
followed by a 400 ms show delay. Other preview paths also wait for the
subscription's `appPipelineStatus` to report a connected pipeline.

**The HDMI app uses the external-input service.** `com.webos.app.hdmi4`
runs `com.webos.app.inputcommon`. Its `Handlers/DeepLinkHandler.qml`
recognises `appViewRole: "appViewGuest"`; `DisplayInterfaces.qml` opens
`com.webos.service.utp.extinputs/open` with
`{inputSourceType, options: {appId, windowId}}` and starts the port through
`switchExternalInput {pipelineId, portId}`. The inspected Home path uses
neither an `ext://` source nor `mediaOption`. This establishes LG's caller
path, not that App View works unchanged with Glasshouse or avoids CEC,
picture-mode and audio side effects; those need a live trial.

**Live TV uses the same App View with channel parameters.** The Recent Input
tile gives `guestAppId: "com.webos.app.livetv"` and
`guestAppParams: {id: "channelChange", channelId: lastChannelId, sender: "home"}`.
That app also runs `inputcommon`. Its `ChannelChangeInterfaces.qml` calls
`com.webos.service.utp.broadcast/changeChannel` with
`{broadcastId, channelId, connection_timeout: 500}` and adds `update: false`
while `isAppViewLaunching` is true. The explicit-channel path also supplies
`ignorable`, false by default. `checkEndAppView` commits an explicitly chosen
channel through `com.webos.service.utp.channel/setLastChannelId` when returning
from preview to normal viewing.

**Updating channel history is separate from tuning.** The installed
`/etc/palm/schemas/utp/utp.changeChannel.schema` defines `update`, default
true, as whether to update the last channel. `utp.open.schema` also accepts
`options.updateLastChannelId`, default true; false prevents that
`broadcastId` from updating the last channel. These are channel-history
controls, not evidence of a spare tuner or independent CI+ decoding.

`ChannelChangeInterfaces.qml` classifies `BROADCAST_ERROR_1006` and
`CHANNEL_ERROR_1011` as digital-TV recording conflicts, and
`BROADCAST_ERROR_1007` and `CHANNEL_ERROR_1012` as analogue-TV recording
conflicts. Its recording handlers can ask to stop recording before changing
channel. `utp.play.schema` separately defines `resolveConflicts`, default
false; true resolves recording conflicts and plays an available channel.
Tuner-busy and CI+ behaviour, including the events received by a web-page
preview, was not exercised during this source inspection.

**AlwaysReadyPreview and Hero are separate players.**
`Interfaces/AlwaysReadyInterfaces/AlwaysReadyInterfaces.qml` reads
`com.webos.app.lifeonscreen/assets/builtin_theme.json`, taking each mood-wall
theme's `themePlayInfo[0].previewPath` for its Qt Multimedia player. Hero's
player takes the advert's `assetData.contentData`. Neither is the Recent
Input preview.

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

## Video in an overlay window, and WebCodecs frames (C3, webOS 11.2.0)

Found while putting a Home Assistant camera's HLS stream in the camera card, an overlay web app (`defaultWindowType: overlay`, `transparent: true`), on an OLED65C31LA. The browser is Chrome 132.

- **`<video>` in an overlay covers the screen.** HLS (fMP4, H.265 or H.264) played smoothly in the card, but once it ran everything under the overlay window turned black: Glasshouse Home, and Glasshouse IPTV playing in Home, whose sound went on. All came back when the card closed. The picture is put on the video plane at the element's box, unclipped: `object-fit: cover` and `border-radius` do not reach it, and a 16:9 stream in a 4:3 box spilled out to the sides.
- **WebCodecs decodes H.264, not H.265.** `VideoDecoder.isConfigSupported` answered true for `avc1.4d401f`, `avc1.640028` and `avc1.4d002a`, false for `hvc1`/`hev1` at levels 120 and 150. Software H.264 (`hardwareAcceleration: 'prefer-software'`) is there too.
- **Hardware-decoded frames cannot be read.** With the default or `prefer-hardware`, frames come out as `NV12`, 1920x1080, `colorSpace` matrix `null`, with `copyTo` reporting planes at offset 0 and 2,073,600, stride 1920. A raw `copyTo` of one shows the decoded picture at other places in the buffer: the top of the picture at the end of the luma plane, its bottom at the start, bands of another row width between. `drawImage` and a `copyTo` into WebGL textures both show green and magenta streaks. Annex B samples with no `description`, in place of avcC, make no difference.
- **Software-decoded frames are fine.** `I420`, coded 1920x1088, visible 1920x1080, `bt470bg` full range. Copied out with `copyTo` and drawn through WebGL they show the camera as it is, over Live TV or IPTV with nothing turning black, at about 1.2 cores of `WebAppMgr` for 1080p at 25 frames a second.
- **Home Assistant's HLS** gzips its playlists whether `Accept-Encoding` asked for it or not, and holds `master_playlist.m3u8` until the stream's first segment exists: 8.2 s for a camera with a 2 s keyframe interval. Its parts are about a second (`#EXT-X-PART`, `segment/<msn>.<part>.m4s`).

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

## Broadcast HDR and preview metadata (G3, webOS 9.2.2)

Read on 29 October 2026 from the office OLED55G36LA, during an existing
Glasshouse Home preview run. These probes did not open a pipeline or tune.

LG's Live TV badge reads `com.webos.service.utp.broadcast/getVideoInfo`
with the app's `broadcastId`. In inputcommon's
`Interfaces/ChannelBannerInterfaces/`, `responseGetVideoInfo` takes
`response.videoInfo.video`; `ChannelDetailBannerController.qml` reads
`HDRType || hdrType`. It displays `HLG` as HLG HDR, `HDR10` as HDR, `Prime`
as Advanced HDR by Technicolor, and `DOLBY` or `DolbyVision` as Dolby Vision.
`IsBT2020` controls a separate colour-space badge.

The no-ID method also works while the page owns the preview:

```sh
sleep 4 | luna-send -n 1 -f \
  luna://com.webos.service.utp.broadcast/getCurrentVideoInfo '{}'
```

During a BBC ONE Lon HD preview it returned `appId: com.webos.app.home`,
`videoInfo.content: dtv` and `videoInfo.video` with `width: 1920`,
`height: 1080`, `frameRate: 25`, `hdrType: none`, `IsBT2020: false`.
`videoInfo.context` matched videooutput's MAIN sink `context`. Unlike
videooutput's broadcast rate of `2500`, this method reports hertz.
`getCurrentVideoInfo` selects the active broadcast internally, as confirmed
in `utp-dvb`'s `cb_getCurrentVideoInfo`; it does not select by a supplied
app ID. A transition can return `No resource` or zero dimensions. Match
the app and content, and wait for non-zero dimensions before using it.
The observed `getChannelState` replies contained `videoSignalState` and
`channelScreensaverType`, without an HDR field.

The ID from `com.webos.media/getActivePipelines` (`type: tv`) is not a UTP
`broadcastId`: passing it to `getVideoInfo` returned error `-106`.
`ls-monitor -j -f com.webos.service.utp.broadcast` showed the page's
`open` reply returning a UTP UUID, for example
`000008df-9f29-5b3d-97e2-063de2a3770b`. UTP translates it to a different
legacy-broadcast ID, which is also the decoder context. The service's
private introspection lists no broadcast-ID enumeration method. The no-ID
video read avoids needing either ID for the picture format.

Do not repeat `ls-monitor` on this G3. Claude-HDMI-preview reported a
15:02 entry in `/tmp/faultmanager/kernel` on 29 October 2026:
`fd leak is happened on "process = ls-hubd(1750) ... max = 1024"`,
coinciding with these monitor probes. `ps -ef` at 15:11 showed no monitor
remaining. The [C5 monitor fault](#ls-monitor-restarts-the-tv-webos-1031-c5)
was already known; the G3's leak mechanism was not independently measured.

During the same SDR previews, `/proc/lg/pe/hdr_status` contained
`VPQ_PQ_MODE_INFO` with `[0]{hdrStatus:sdr(sdr),colorimetry:bt709,...}`
for HD and `bt601` for SD. The picture settings read still returned
`dimension: {input: default, dynamicRange: sdr}`. The engine status describes
the current display processing; settings with an explicit `dtv` dimension
read a stored picture preset. Neither is a per-channel HDR declaration.
Named `dtv` reads returned `filmMaker` for `sdr`, `hdrStandard` for `hdr`
and `dolbyHdrCinemaBright` for `dolbyHdr`, without an HDR broadcast playing.
Another read on 29 October 2026 returned `technicolorHdrTechnicolor` for
`dynamicRange: technicolorHdr`. A broadcast reporting `Prime` needs that
settings range rather than `sdr`; this is a stored preset read, not a
Technicolor broadcast reception test.

The API adapter's `tv/getChannelList` returned 183 terrestrial services,
including data and radio, with no HDR/UHD field. Their DVB `serviceType`
counts were `1: 96`, `2: 24`, `12: 37`, `22: 13`, `25: 13`. The HD entries
were AVC (`25`, hexadecimal `0x19`); none declared HEVC (`0x1f` or
`0x20`; [DVB service-type definitions](https://www.etsi.org/deliver/etsi_en/300400_300499/300468/01.18.00_20/en_300468v011800a.pdf),
table 89). `iepg/getChannelList` additionally returned 354 IP services, all
type 0, also without an HDR field. No catalogue entry had UHD, HDR or 4K
in its name. A BBC ONE HD current-channel response reported
`isHEVCChannel: false`. These results provide no known HDR broadcast
test source; the IP catalogue does not establish its streams' live formats.

For DVB signalling, VUI `transfer_characteristics: 16` identifies PQ.
HLG10 can instead use VUI value `14` with
`alternative_transfer_characteristics` SEI
`preferred_transfer_characteristics: 18`. See DVB TS 101 154,
[clauses 5.14.4.4.2.1 and 5.14.4.4.3.2](https://dvb.org/wp-content/uploads/2021/02/A001r18_Use-of-Video-and-Audio-Coding-in-Broadcast-and-Broadband-Applications_Draft_TS_101-154-v271_Nov-2021.pdf).
Checking only `videoInfo.vui.transferCharacteristics === 18` would miss
that signalling. Prefer LG's effective `hdrType`; BT.2020 or UHD alone
does not establish HDR. Positive HLG/HDR10 broadcast detection in the page
was not tested because no such source was identified.

## The picture of an input behind Home (G3, webOS 9.2.2)

With a web app on screen, an HDMI input's receiver stays locked to its
source. `/proc/lg/hdmi20/port0/status` (HDMI 4) kept `PHY Lock[1]`, `Sig:
[3840]x[2160]@[23]Hz`, `Video Format[Y444]`, `DeepColorMode[10BIT]` and
`cvi_vfreq[2400]`; Sig's rate rounds down, `cvi_vfreq` is in hundredths of a
hertz. The same directory's `pkt` lists the last packet of each kind as bytes.
Its DRM entry (Dynamic Range and Mastering InfoFrame, header `0x87`) had EOTF
`0x02` (PQ) in the byte after the checksum; an input with nothing connected
reads all zeros. Switching to HDMI 4, videooutput's `getStatus` reported
`hdrType: HDR10`, `EOTFtype: 2` and 24 Hz, matching both. When the same
source later went back to SDR, the DRM entry was all zeros again, the status
read `Video Format[R444]` and `DeepColorMode[ 8BIT]` (padded), and
videooutput reported `hdrType: none`. Whether `Dolby HDR Info` turns to 1 for
a Dolby Vision source over HDMI was not seen.

An app's video is gone once it stops, but while it plays videooutput's
`getStatus` names it on the `MAIN` sink with `connectedSource: VDEC`: Netflix
gave 3840x2160, `frameRate: 23.9760246`, `hdrType: DolbyVision`, and the
settings service read `dimension: {input: 'default', dynamicRange:
'dolbyHdr'}`, mode `dolbyHdrCinemaBright`. A subscription to `getStatus`
answers at once with the current state. YouTube's home page plays a preview
(854x480, 25 Hz) on the same sink.

`settings/getSystemSettings` keeps a picture mode for each input and dynamic
range, and reads another input's only when both are given:
`dimension: {input: 'hdmi2'}` answers `no result from DB`, `{input: 'hdmi2',
dynamicRange: 'sdr'}` answers. Inputs are `hdmi1` to `hdmi4`, `dtv`, `ip` and
`default`; the four HDMI inputs had four different HDR modes. An app on screen
(YouTube) reads as input `default`. `backlight` is kept for each input and
picture mode, `dimension: {input, pictureMode}`, and adding `dynamicRange` to
that answers `no result from DB`.

`setSystemSettings` takes the same `dimension: {input, pictureMode}` for
`backlight` and `contrast`, which is kept the same way, and writes them for an
input that is not on screen: on a B4 (webOS 10.3.2) with HDMI 4 on screen,
`default` in Filmmaker Mode went from 9 to 30 and HDMI 4 kept its own. For the
picture on screen the TV takes such a write as one without a dimension, in 64
to 131 ms each through `luna-send`. The energy saving steps `auto` and `min` leave the
stored `backlight` as it is, and writable.

`luna://com.webos.service.capture/executeOneShot` with `method: DISPLAY`
writes a PNG of the screen, web apps included, at the size asked for.

## LG's picture settings (G3, webOS 9.2.2)

`getSystemSettings {category: 'picture'}` without a dimension answers the
picture on screen, with `dimension: {pictureMode, dynamicRange, input}`, and
`setSystemSettings` without one writes there; LG's Settings app
(`com.palm.app.settings`, `main.js`) does the same. With Home on screen the
input is `default`. `getSystemSettingDesc` describes a number as
`values.range: {min, max, interval}` (webOS 4's rows used `values.min` and
`max`), a choice as `values.arrayExt`, each value with `visible` and `active`,
and the key itself with `ui.visible` and `ui.active`. A list of keys some of
which have no description answers `returnValue: false` with the others in
`results`.

LG's app hides a setting whose `ui.visible` is false and greys one whose
`ui.active` is false, and the G3's own menu matched the flags: in Cinema and
Filmmaker, with Home on screen, Gamma, Colour Temperature and Colour Gamut
were inactive in both. Dynamic Tone Mapping, Expression Enhancer, Local
Dimming and Precision Detail were not visible.

Each write from LG's app also sets `pictureSettingModified`, a map of picture
mode to true, for the mode on screen when it is not already true; LG's menu
then shows the mode as "Cinema (User Settings)" and offers Reset.

`blackLevel` (Video Range: `low` Limited, `high` Full, `auto`) is a string on
an HDMI input and, for `default`, an object with a value per colour system
(`ntsc`, `pal` and others). A C2 (webOS 9.2.2) and a B8 (4.4.3) keep the
object on HDMI too, `unknown` among its keys. LG's Settings app on both shows
and changes the entry named by `colorSystem` in `getSystemSettings
{category:'dimensionInfo'}`, which was `unknown` on HDMI on both: it copies
the object, sets that entry and writes the whole object back.
`getSystemSettingFactoryValue` answers the default in the same form (all
`auto` on the C2's HDMI 3; `unknown: 'low'` on the B8's HDMI 2, where `auto`
is not visible). `colorTemperature` is -50 (Warm 50) to 50 (Cool
50) and `tint` -50 (R50) to 50 (G50). `skinColor`, `skyColor` and
`grassColor` are stored as text, -5 to 5.

A picture mode never adjusted answers its numbers as text (`contrast: '95'`
in Standard); one adjusted from LG's menu, as numbers. Keys the TV keeps but
does not describe, such as `edgeEnhancer`, `hSharpness` and `xvycc`, are not
in its menu, and a write to `edgeEnhancer` answered `ERROR!! sending a request
to DB`.

On this European G3, setting `energySaving` to any step but `auto`, from
outside LG's menu, put LG's "may increase energy consumption of this TV"
prompt on screen. The new value held while the prompt waited (a minute and
more), OK kept it, and Cancel set `auto`. No other picture setting raised it.

Aspect ratio, Just Scan and TruMotion are kept for each app, an HDMI input
included (`com.webos.app.hdmi4`). LG's app reads them with the foreground app:
`{category: 'aspectRatio', app_id, keys: ['arcPerApp', 'justScan']}` and
`{category: 'picture', app_id, keys: ['truMotionMode']}`, and writes them with
`current_app: true`. Asked without `app_id`, `aspectRatio` answered only
`arcMenuBySystem` and `truMotionMode` was an `errorKey`. On HDMI 4 the TV
offered aspect ratios 16:9, Original, 4:3, Vertical Zoom and 4-Way Zoom, and
TruMotion Off, Cinematic Movement, Natural, Smooth Movement and User
Selection. `picture.aspectRatio` reads `16x9` with Home on screen while LG's
menu shows Original, greyed; it is not what the menu uses.

On a C2 (webOS 9.2.2), `dynamicColor` offers `off`, `low`, `medium`, `high`
and `user`, and LG's menu calls it Colour adjustment, under Fine Tune. The
`colorManagement{Saturation,Hue,Luminance}{Colour}` keys, -30 to 30, are kept
for each input and mode, and LG's menu shows them, for the colour picked in
`colorManagementColorSystem`, only under User Selection. In Game mode the TV
describes them as visible and active and keeps written values, yet green at
+30 on all three changed nothing on screen with User Selection on; in ISF
Expert the same adjustment did. A B8 (webOS 4.4.3) offers `dynamicColor` only
`off` to `high`.

### Picture mode Reset and LG's defaults (C2, webOS 9.2.2; B8, webOS 4.4.3)

LG's Settings app (`com.palm.app.settings/main.js`, read on an OLED42C24LA
and an OLED65B8SLC) resets a picture mode the same way on both:

1. `com.webos.settingsservice/resetSystemSettings` with `{ "category":
   "picture", "dimension": { "input", "_3dStatus", "pictureMode" } }` and no
   `keys`, the dimension taken from its own `getSystemSettings` read. The C2
   reports no `_3dStatus` (asked for it as a key, it lands in `errorKey`); the
   B8 reports `"2d"`.
2. `setSystemSettings` with `pictureSettingModified` for that mode set to
   false, and, where the mode has an ISF calibration (`isfMode` for it not
   `none`), `isfMode` for it set to `none`. On the C2 the Reset item is
   disabled for an ISF mode until the calibrator's PIN has been given.

The White Balance and Colour Management Resets call the same method with
`keys` (`keyListForCopyWb`, `keyListForCopyCms`) and no dimension; Sound's
Reset uses `category: "sound"` with `audioBalance`, `userEqualizerValues` and
`soundModeModified`. A separate "Apply to all inputs" writes
`applyToAllInput: "picture"`.

`getSystemSettingFactoryValue` with `{ "category": "picture", "keys": [...] }`
answers LG's defaults for the picture on screen, with the same `dimension` as a
read (less `dynamicRange`), and changes nothing. Keys with no default (such as
`pictureMode`, `filmMakerMode`, `edgeEnhancer`, `arcPerApp`, `justScan`) come
back in `errorKey`, with `returnValue: false` and the others still in
`settings`. Numbers come back as text, as a mode never adjusted reads them.
On the C2 in Eco on Live TV, never adjusted, every default matched the
current value; on the B8 in Expert (Dark Room) on HDMI 2, marked adjusted,
`sharpness` read 0 against a default of `"10"`.

Both TVs list `getSystemSettingFactoryValue`, `resetSystemSettings`,
`resetSystemSettingDesc` and `resetAll` among the strings of
`/usr/sbin/SettingsService`.

### Writing many picture settings at once (C2, webOS 9.2.2; B8, webOS 4.4.3)

One `setSystemSettings` for the `picture` category takes sliders, choices,
white balance point lists and colour management together, for the mode on
screen, and a second one put every key back as it was. Writing back the three
keys that differed took 28 ms on the C2 and 56 ms on the B8. After
`pictureMode` is written, `getSystemSettings` reports the new mode in its
`dimension` within 136 ms on the C2 and 41 ms on the B8.

A key neither TV knows is named in `errorKey` with `returnValue: false`, and
the others are written (`completed` lists them). A value the B8 does not offer
(`whiteBalanceMethod: '10'`) refuses the whole write: `errorKey` names it,
`errorText` is `There is No matched extended item: whiteBalanceMethod`, and no
key changes.

### Multipoint white balance (C2, webOS 9.2.2; B8, webOS 4.4.3)

`whiteBalanceMethod` picks what LG's White Balance menu edits. The C2
describes `2`, `10` and `22` as visible and `10code`, `22code` as not; the B8
`2` and `20`, with `20code` not visible. Both TVs read `2` and LG's factory
value is `2`.

Each colour's points are lists in the `picture` category, kept for the input
and picture mode like the rest. 22 and 20 points use `whiteBalanceRed`,
`whiteBalanceGreen`, `whiteBalanceBlue` and `adjustingLuminance` (22 entries
on the C2, 20 on the B8); the C2's 10 points use the same names with `10pt`
on the end, which the B8 does not have. Each entry is -50 to 50. The factory
values are lists of zeros of the same length.

The signal level of each entry comes from the description of
`whiteBalanceIre` (`whiteBalanceIre10pt` for 10 points): on the C2 a list,
2.5, 5, 7.5, then 10 to 100 in steps of 5, the entry being the level's place
in it; on the B8 a range, 5 to 100 in steps of 5, the entry being level / 5 -
1. `whiteBalanceIre` itself is only the point LG's menu has selected.

To change a point, LG's app copies the list, sets the one entry and writes
the whole list with `pictureSettingModified`. With 2 points it shows
`whiteBalancePoint` (`high` gain, `low` offset) and the gain and offset keys
instead of the lists. A reporter with an OLED65C1PTB (webOS 6) measured that
a 22-point red change moved grey at the matching level, and that a two-point
gain change still moved every level with 22 points selected (issue #1938).

On the B8 a list written this way changes the picture straight away: red at
+50 on all 20 points with Apple TV on HDMI 2 visibly reddened it, and 0 put it
back, with LG's `setWbAdjustMode` (`com.webos.service.tv.display`) on or off
and `whiteBalanceIre` at 50 or 100. `setSystemSettings` takes
`whiteBalanceIre` only as a number; `"50"` is refused as out of range, though
the TV first reported `"100"`. The TV's own screen capture does not show white
balance (it is taken before it), so the change was checked by eye.

The code value methods (`10code`, `22code`) are the ones LG's menu offers in
HDR (an OLED65C1PTB, webOS 6, issue #1968). LG's Settings app on the C2
edits the same lists for them as for `10` and `22`, and names each point by a
10-bit code value instead of a signal level: `getSystemSettingValues` with
`category: 'picture'` and `key: 'whiteBalanceCodeValue'`
(`whiteBalanceCodeValue10pt` for 10 points) answers a list for each mastering
level, `540nit`, `1000nit` and `4000nit`, read from
`/mnt/lg/cmn_data/hdrCodeValue.json` and `hdrCodeValue10pt.json`, and the app
uses the one named by `masterLuminanceLevel` in the `other` category (the
C2 reads `540nit`). Entry i of a colour's list is the point at entry i of
that list; LG's menu only shows them in reverse. The C2's 22 points at 540 nit
run 15, 48, 135, ... 669, 1023, and its 10 run 321, 420, ... 652, 1023, so
they differ from model to model and are read from the TV. In HDR (an HDR10
video in YouTube, HDR Standard) the C2 turns this round: it describes `2`,
`10code` and `22code` as visible and `10` and `22` as not, and luminance is
not offered for the points. A point written there as above landed in the
list and marked the mode adjusted, as in SDR.

LG's White Balance Reset (both TVs) is `resetSystemSettings` with
`category: picture` and `keys` set to the TV's `keyListForCopyWb`, with no
dimension, and it leaves `pictureSettingModified` alone. That list is the
method, `whiteBalancePoint`, the gain and offset keys, `whiteBalanceCodeValue`,
`whiteBalanceIre`, `whiteBalanceLuminance` and the four point lists; the C2
adds the `10pt` keys and `colorTemperature`.

### Driver files that must not be read (B8, webOS 4.4.3)

On an OLED65B8SLC, reading `/proc/lg/de/win0/status` while the picture mode
or dynamic range changed logged `DE_IO_GetLowDelay` -> `DE_KIPC_GetData`
`Wrong msgCnt` errors on `mcu[0]`, left `tvservice` blocked on
`sema(kadp-de-mtx)` (`__futex_lock ... blocked!!`) and blanked the picture
until a reboot. `/proc/lg/be/frc/status` returned a different `fw_ver` on each
read. Similar `DE_KIPC_SetData` and `DE_KIPC_GetData` errors appeared in an
OLED42C24LA's `dmesg` (webOS 9.2.2) while such files were read. Glasshouse
reads none of `/proc/lg/{be,de,pe}/*`; the HDMI status files
(`/proc/lg/hdmi20/port*/status`, `/proc/lgtv-driver/hdmi_status/hdmi.p*`)
showed no such errors.

## The TV's 12 or 24 hour clock (webOS 4.4, 7.6, 9.2)

`com.webos.service.systemservice/getPreferences` with `keys: ["timeFormat"]`
reads `timeFormat` (`"HH12"` or `"HH24"`) from `/var/luna/preferences/systemprefs.db`.
On an OLED65B8SLC (webOS 4.4.3) and an OLED42C24LA (webOS 9.2.2) set to the UK
(`en-GB`, `Europe/London`), `/etc/palm/defaultPreferences.txt` seeds
`systemprefs.db` with `"timeFormat": "HH12"`, and LG's Settings app
(`com.palm.app.settings`) has no switch for it (its own menus read
`localeInfo.clock: "locale"`). `systemservice/getPreferenceValues` with
`key: "timeFormat"` lists `["HH12", "HH24"]` on both TVs, and
`systemservice/setPreferences` with `timeFormat: "HH12"` or `"HH24"` updates
`TimePrefsHandler` in `/usr/sbin/LunaSysService` and persists the choice in
`systemprefs.db`. The clocks Glasshouse draws follow it, and a TV that answers
without `timeFormat` is taken as 24-hour.

## The screen saver app's QML locale (C6, webOS 11.1)

QML screen savers run inside LG's `com.webos.app.screensaver`, whose QML
locale stays `en_US` whatever the TV's menu language: on an OLED77C64LA
(webOS 11.1.0) set to Swedish, `Qt.formatDate(now, "dddd d MMMM")` gave
"Sunday 22 November". The menu language is read from
`com.webos.settingsservice/getSystemSettings` with `keys: ["localeInfo"]`, as
`settings.localeInfo.locales.UI` (`sv-SE`): on that TV, adding
`category: "option"` gave an answer without `localeInfo`, and the dates stayed
English until the key was asked for without a category.

## Rounded focus rings (B8, webOS 4.4.3)

On the OLED65B8SLC, a CSS `outline` draws square corners around a rounded
Home Assistant tile. Use a zero-blur `box-shadow` with a spread radius for
the focus ring, as Glasshouse Home does for shaped app icons.

## Home after a menu language change (OLED55C21LA, webOS 11.2)

On the [C2 in #2182](https://github.com/rorygallagher2024/glasshouse/issues/2182), closing and reopening LG's Home left the same Glasshouse Home page running. Home can use the menu locale already read for the clock even when the browser keeps its startup language.

## Home input titles (G3, webOS 9.2.2)

HDMI launch points added by Glasshouse are bookmarks with `systemApp: false`.
LG's `HomeAppListComponent/View/AppTile.qml` hides a focused tile's title
unless `titleVisible` is set; otherwise it defaults to `systemApp`.
`applicationManager/updateLaunchPoint` accepts `titleVisible: true`, although
the on-TV schema does not list it. A read-back preserved the field and the
physical Home screen displayed the title immediately, without a Home restart
or QML modification. Updating the title can therefore show the port and EIM's
CEC names on LG's own Home screen. Long titles use LG's scrolling text.

## Home after the boot hook's sam restart (webOS 6.5.3)

On a 55NANO756PR (webOS 6.5.3, firmware 03.53.46) with Quick Start+ and Open
Home at power-on off, the boot hook's sam restart, which makes sam read
Glasshouse Home, was followed by `SAM NL_APP_LAUNCH_BEGIN
{"app_id":"com.webos.app.home","caller_app_id":"last_input_handler","mode":"last_input"}`
at 43 s, over HDMI 1, which bootd had put in front at 20.5 s. LG's own Home
stays hidden when launched that way; Glasshouse Home's page opened as a card
window over the input. A 48C11LB (6.5.3) showed the same (#1231).

## The app named in front at a wake (OLED55B7V-Z, webOS 3.5)

- Switched off from Quick Start+ with Glasshouse Home (`com.tvweb.home`) in front, the B7 still named it in front when the wake began: the wake was decided 1 ms in, before `Suspend -> Active`, with `com.tvweb.home` as both the first and the current foreground. The TV then put back the last input, HDMI 1, so Home was not opened (#2138).
- Switched off with HDMI 1 in front, the wake named HDMI 1 and Glasshouse Home opened over it 4.5 s later. The screen saver mattered only because it runs while Home is in front.
- Where Home is an app of its own (webOS 2 to 4), a wake that starts with Home named in front now waits for the input the TV puts back, and opens Home over it.

## LG's Home at a wake from Quick Start+ (webOS 6.4.0)

On a 50NANO776PA (webOS 6.4.0, firmware 03.40.82) with Quick Start+ and Open
Home at power-on on, bootd put either LG's Home or the last input in front at
a wake by the remote. In eight wakes tried on 1 December it opened LG's Home three
times (with HDMI 1 last, switched off on an app, on Glasshouse Home or on HDMI
1 itself), HDMI 3 four times (where a Chromecast answers over HDMI-CEC as
"Google OTT", whatever was in front at the switch-off), and HDMI 1 once
(switched off on an app). What decides it was not found. Opening LG's Home,
`SAM NL_APP_LAUNCH_BEGIN
{"app_id":"com.webos.app.home","caller_id":"com.webos.bootManager"}` and
`NL_HOME_SHOWN {"launch_type":"bootingHome"}` came 0.3 s before tvpowerd's
`Suspend -> Active`, and surface-manager showed LG's Home 1.3 s after that.

`applicationManager/getForegroundAppInfo` named no new app when LG's Home came
to the front, and kept naming the app or input from before the switch-off.
`applicationManager/getAppLifeEvents` sent `"event": "foreground"` for
`com.webos.app.home` with `"windowType": "_WEBOS_WINDOW_TYPE_HOME"`. Of 18
wakes between 16 November and 1 December, Glasshouse Home opened after two,
both switched off on an input; after the rest LG's Home stayed until Home was
pressed (#1592).

## Taking over Home (G3, webOS 9.2.2)

- The Home button opens `com.webos.app.home` whatever `general.defaultApps`
  names: surface-manager launches it with `mode: "hotKey"`. Back out of an app
  opens it through SAM's `last_input_handler`, `mode: "last_input"`. Unlike
  webOS 10.3 (above), a replacement Home has to bring itself back after LG's
  appears: LG's showed for 0.17 s after Back and 0.31 s after Home before
  Glasshouse Home replaced it.
- `defaultApps.home` was gone after each full restart, other entries kept.
  `defaultApps.idleApp` naming another app does not change where Back out of
  the last app goes: still `com.webos.app.home` through `last_input_handler`.
- A compositor key filter ahead of LG's that accepts `Qt.Key_Super_L` (the
  Home key) and launches an app replaces LG's Home entirely: surface-manager
  launches that app in `hotKey` mode, and LG's Home never shows. The filter
  is loaded from configd at boot, before any Glasshouse process runs.
- An app declaring `"appCategory": ["home"]` installs through the developer
  install service and is accepted as `defaultApps.home`.
- The TV starts on the app `physicalLastInputApp` and `lastInputApp` name, and
  a web app is accepted there. After a cold start the web app is opened through
  `com.webos.app.inputcommon`, and SAM lists the input app's process as the web
  app's. `closeByAppId` then answers true without closing it, and an install
  over it waits in `appInstallService/status` state `"app closing"` with the
  app locked (`launch` answers "app is locked") until the TV restarts. Opened
  any other way, the same app closes and reinstalls normally.
- From suspend, the TV comes back on whatever was in front.
- The Home button is evdev code 773 (`IR_KEY_HOME`, 781, in
  `/usr/share/X11/xkb/keycodes/lg`, less xkb's 8), as on a B4 with webOS 10.3.
  A web app never sees it; held, it reaches `/dev/input` as down and, later, up.
- A web app gets OK (13) down and up, and Back (461).
- A web app's page has a `devicePixelRatio` of 2 at 1920x1080. That does not
  make it 4K on screen: on an OLED42C24LA (webOS 9.2.2), which reports the same,
  the graphics framebuffer is 1920x1080 (`/sys/class/graphics/fb0/modes`), and
  in a 3840x2160 `GRAPHIC` capture of a page with fine stripes every pixel was
  doubled. A G4 on webOS 11 is reported to give a ratio of 1 (#2697).
- `PalmServiceBridge` in the app's own page, `file://` or `http://localhost`,
  can launch `com.webos.app.home`, but called about 23 s after a cold start
  it opened nothing.
- `luna-send` run over SSH with stdin at end of file exits 0 and prints
  nothing; with stdin held open (`sleep 5 | luna-send ...`), or from node's
  `execFile`, it answers.


### Cold start with Glasshouse Home as the start-up app (webOS 9.2.2, G3)

Measured on 17 October 2026 by rebooting over SSH with `lastInputApp` naming `com.tvweb.home`, capturing the screen with `com.webos.service.capture/executeOneShot` (method `DISPLAY`) about once a second:

- SSH answers about 36 s after the reboot, and the Glasshouse server about 45 s after it.
- From about 36 s the application manager names `com.tvweb.home` as the foreground app, but the screen shows the input or channel the TV was last on (Live TV, or HDMI 4), and the app's page never loads the view: no heartbeat arrives, while the same page opened later loads it within a second.
- `applicationManager/launch` of `com.tvweb.home` from the server after that (about 52 s) draws it.
- The TV's own `defaultApps.home` is unset after each of these reboots.
- Home pressed (over SSAP) at about 37 s brought LG's Home to the front: drawn in one run, black for about 6 s in another. The compositor key filter that sends Home to `com.tvweb.home` from the server's start onwards had not done so.
- `/var/log` holds CRIU dump and restore logs for `com.webos.app.home` and `com.webos.app.inputcommon`, so those two are restored from snapshots at boot; whether that is why the started app is not drawn is not established.

### What the boot hooks wait for (50QNED87T6B, webOS 10.2.2)

Measured from bootd's log and each process's start time in `/proc/<pid>/stat`:

- bootd signals `core-boot-done` at 16.1 s and Live TV is in front at 18 s, but the Homebrew Channel's service, which its `core-boot-done` activity starts, was started only at 27.5 s, and its `startup.sh` at about 29 s. It sleeps 2 s, then runs `init.d` with `run-parts`, one hook after the other.
- `20-tvweb-services` took 7.2 s, almost all of it `systemctl daemon-reload`. With another hook that sleeps 5 s before its own work, `50-tvweb` started at about 50 s and Glasshouse Home was in front at 53.5 s.
- With both hooks doing their work in the background, `50-tvweb` started at 32 s, Glasshouse Home was in place at 35 s, and bootd had it in front at 43.7 s.

### A daemon-reload closes every web app (55QNED82B, webOS 11; C2, webOS 9.2.2)

LG's `lsm-ready.path` (`PathExists=/tmp/lsm-ready`) starts `lsm-ready.target`, which wants `lsm-ready.service`: a oneshot with `RemainAfterExit=yes` and `ConditionPathExists=/tmp/boot-done` that stops and starts `webapp-mgr.service`, `booster.service` and `maliit-server.service`, closing every web app. systemd checks the path unit again at each `daemon-reload`, and `/tmp/lsm-ready` exists from about 15 s, so each reload starts the service again unless it is already active.

- On a 55QNED82B (#2080), after a remote power-on it had been skipped at boot (no boot-done yet), so every reload after boot-done ran it. That closed the dashboard on each service switch, and about 60 s into a boot when the boot hook's reload finished after boot-done.
- On an OLED42C24LA it had run at about 31 s into its last boot and stayed active, so reloads did nothing. After `systemctl stop lsm-ready.service` (no ExecStop, so only its state changes), a reload ran it and WebAppMgr's pid changed.
- A runtime drop-in with `ConditionPathExists=!/run/tvweb-daemon-reload` skipped it when the flag was there as the start job ran: 20 ms after `daemon-reload` returned, so a flag removed as soon as the reload returned was too late. Written before a reload, the drop-in is loaded by that same reload.

## Replacing LG's Home under its id (webOS 9.2.2, G3)

Measured on 17 October 2026 on an OLED55G36LA with a web app's directory
bind-mounted over `/usr/palm/applications/com.webos.app.home`, its
`appinfo.json` naming `com.webos.app.home` with `type: "web"`.

- **sam takes the type change.** After a `profile.blockedAppList` nudge,
  `getAppInfo` reported the app as `web` with `systemApp: true` and
  `defaultWindowType: "card"`, read on the first poll. Unmounting and nudging
  again brought back `native`.
- **Everything that opens Home opens it.** The Home button (surface-manager,
  `mode: "hotKey"`) drew it 0.08 s after the press, Back out of the last app
  and closing the app in front (sam's `last_input_handler`, `mode:
  "last_input"`) 0.06 s after the launch, and waking from standby
  (`bootManager`) on Home. LG's Home never drew. LG's own Home is a card
  window too (`NL_VSC` `_WEBOS_WINDOW_TYPE_CARD`), and WebAppMgr has no home
  window type. The compositor launches it with `{"activateType": "home",
  "launchType": "homeKey"}`.
- **Nothing calls LG's Home as a service.** No `luna://com.webos.app.home`
  appears under `/usr/lib/qt5/qml` or `/usr/palm/applications`; the
  compositor's key filters name the id only to launch it. Toasts sent with
  `sourceId` `com.webos.app.home` still showed.
- **The type must not change under a running instance.** With the web page
  still running, sam rereading LG's native manifest left `running` listing a
  `native` app with the web page's process: `closeByAppId` answered
  "Message status unknown", the next `launch` hung for 8 s, and the screen
  went black until Live TV was launched. `closeByAppId` on the web app only
  sends it to the background; WebAppMgr's `killApp { appId }` ends it, and
  sam then drops it.
- **The working order** is: mount or unmount, nudge, then stop the old
  instance (kill LG's process, or `killApp` the page). Where that instance was
  in front, `last_input_handler` launched Home again 1.0 to 1.2 s later, as
  the new app. Each direction took 2.1 to 2.2 s, nearly all of it the nudge's
  wait. Killed in the background, LG's Home was not started again (so
  switching from Glasshouse Home to Glasshouse Bar while Home is in front
  first brings back the previous card app/input so `last_input_handler` leaves
  LG's Home closed).
- **LG's Home started fresh** took about 3 s to draw: its window was visible
  1.2 s after the switch and it logged `NL_HOME_SHOWN` 1.9 s after that.
  Restored from its snapshot it drew in 0.2 to 0.3 s.
- **Cold start.** LG's Home starts 5 s into boot (`BootTimeApps` in
  `/etc/palm/sam-conf-tv.json`), in the background while the TV shows its last
  input (12.6 s). A webosbrew `init.d` hook ran at 24.8 s; mounted, nudged and
  with LG's process killed it was done at 28.5 s, and Home pressed afterwards
  opened the web app. The mount does not survive a reboot.
- **Standby.** The mount and sam's reading of it outlast suspend: switched on
  with the remote, `bootManager` launched the web app as Home.
- **An empty layout hides LG's Home before the hook.** With
  `home_layoutShelfView.xml` and `home_layout.xml` in
  `/mnt/lg/cmn_data/manifest` holding a `<layout type="ShelfView"
  bgColor="#000000">` with an empty `<firstPage>`, LG's Home started fresh logged
  `NL_HOME_SHOWN` and drew a completely black screen, keys included. At boot it
  started fresh and read it: with the hooks held back 25 s by a test hook, Home
  pressed at 32.8 s showed LG's Home, black (every captured pixel 0), until the
  mount at about 53 s. Its wallpaper comes only from its own bundled images
  (`backgroundImageId` opt1 to opt3), so the layout cannot show anything else.
- **The key filter can answer Home before any hook.** Glasshouse's filter,
  loaded by surface-manager from configd, called
  `lunaCall.send("com.webos.applicationManager", "/getAppInfo", ...)` and
  `lunaCall.send("com.webos.notification", "/createToast", ...)` with
  `sourceId` `lunaCall.appId`, as LG's `appLaunch.js` does. With the hooks held
  back, Home pressed at 27.9 s with nothing mounted showed the toast 0.04 s
  later, over HDMI 4, and LG's Home was not launched; pressed at 54.2 s, after
  the mount, it opened the web app in 0.19 s.
- **Back out of an app before the hook** also reaches LG's Home, through
  `last_input_handler`, not the key filter. Closing the browser at 45.9 s,
  with the hooks held back, showed the empty layout's black screen (every
  captured pixel 0); Home pressed over it at 51 s showed the toast.
- **A left web app keeps running.** `com.tvweb.home`, an earlier build's Home
  app with `closeOnBackground` false, stayed in `applicationManager/running`
  after another app came to the front, for minutes, so a removal waiting for
  it to stop never came. `com.palm.webappmanager/killApp` with its id closed
  it; sam stopped listing it, and its removal went through.

Checked on 18 October 2026 on the same TV, with Glasshouse Home in the place:

- **LG's other screens still work over it.** The Input picker
  (`com.webos.app.inputcommon`) opened over it and switched to HDMI 4. A toast
  and a `createAlert` alert showed, and the alert closed with OK. The
  notification list (`com.webos.app.notificationcenter`), Search
  (`com.webos.app.voice`), the LG Account panel
  (`com.webos.app.overlaymembership`) and the full account app
  (`com.webos.app.membership`) opened over it, loaded their content, and
  closing them brought it back. Search logged `NL_ACTIVATE_SEARCH` with
  `foreground_app` `com.webos.app.home`, as it does over LG's Home, and a
  result opened HBO Max at the title. Quick settings (the Settings key) opened
  over it.
- **LG's apps that name the id launch it.** First-use setup and the on-timer
  in Settings launch `com.webos.app.home`, so open Glasshouse Home. Settings
  and the weather location app keep the weather location under `appId`
  `com.webos.app.home`, key `location`, in the settings service, not in the
  app.
- **The notification list has no other way in.** LG's Home has a sidebar with
  the account, notifications, settings and search; neither the notification
  list nor Search has a launch point (`visible: false`). `getAppInfo` gives
  each one's `title`, `icon` and `folderPath`. Search's `icon.png` is a pair of
  circular arrows.
- **Without the empty layout, a cold start still showed no LG Home.** With
  `homeAutoLaunch` on and HDMI 4 last, the screen stayed on HDMI 4 from 26 s;
  the mount was in place at 30 s, and `com.webos.service.preloadmanager`
  launched `com.webos.app.home` at 53 s, after it.
- **The empty layout outlives Glasshouse.** With it in place, the server killed
  without releasing and `/var/lib/tvweb` moved aside, Home after a reboot drew
  black. `rm -rf /mnt/lg/cmn_data/manifest /tmp/checkpoint/*com.webos.app.home*
  /mnt/lg/cmn_data/checkpoint/*com.webos.app.home* && reboot` brought LG's
  Home back on its default layout.

## Glasshouse Home on webOS 7 (65UQ801C0SB, webOS 7.6.0)

Measured on 22 October 2026 on an LCD 65UQ801C0SB, firmware 04.60.90.

- **LG's Home is the webOS 9 kind.** `/usr/palm/applications/com.webos.app.home`
  holds a native app (`main` is `/usr/bin/com.webos.app.home`, with QML) and the
  compositor's key filters are the QML ones in `com.webos.surfacemanager.keyFilters`.
- **sam has neither rescan used elsewhere.** `profile.blockedAppList` is listed in
  `missingConfigs`, and `blockSystemApp` and `releaseBlockSystemApp` are
  "Unknown method". Installing and removing a developer app made sam read only
  that app.
- **sam still reads the list.** `/usr/sbin/sam` names `profile.blockedAppList` and
  logs `NEW_BLOCKED_APP_LIST_FROM_CONFIGD`. While configd has none, sam blocks the
  list LG's server sent, kept in
  `/var/preferences/com.webos.applicationManager/blockedAppList/IND.json`
  (`com.webos.app.livepick-full`, `google.assistant.promo`); the
  `DefaultBlockedAppList` in `/etc/palm/sam-conf-tv.json` was not applied.
  Writing that list plus an id no app has, then the list alone, made sam report a
  bind-mounted `appinfo.json` within 0.5 s, with the same pid, `listApps`
  unchanged and `IND.json` untouched.
- **The takeover works as on webOS 9.** Mounted and nudged, `getAppInfo` reported
  `com.webos.app.home` as `web`, LG's process was stopped, and the Home button
  (evdev 773, `IR_KEY_HOME`) opened Glasshouse Home, which drew its rows and
  opened apps from its tiles.
- **No `defaultApps`.** `getSystemSettings` in `general` for `defaultApps`,
  `lastInputApp` and `physicalLastInputApp` answers `returnValue: false` with
  `errorKey: ["defaultApps"]`, and the other two in `settings`.
- **Cold start.** The boot hook had it mounted, nudged and LG's process stopped
  by 66 s; sam kept the pid it started with, `profile.blockedAppList` still held
  the country's list, and MAIN's video sink was not muted.
- **LG's Home is slow to come back.** Given its place back and launched, it was
  in front about 6 s later, against 2 to 3 s on a G3; the screen is black
  meanwhile.

## Glasshouse Home on webOS 10 TV Lite (43UT80006LA, webOS 10.3.0)

Seen on an LCD 43UT80006LA, firmware 33.31.23, webOS 10.3.0-2503, a webOS TV
Lite build (codename `ponytail-papikonda`).

- **The takeover view never opens.** Mounted in LG's Home's place and opened,
  it timed out after 20 s with Live TV still in front: the only window was
  `com.webos.app.livetv`'s card, no heartbeat had come, and WebAppMgr was
  running. `setPreloadPolicy` for LG's Home failed, both off and back on. Why
  the view does not open was not traced; it is not known whether the
  compositor closes it as on webOS 7 Lite.
- **The standalone app opens.** `com.tvweb.home`, with the key filter's Home
  pointed at it, opened from the Home button, as did community launchers, and
  still did after a full restart.
- A 55UA75006LA on webOS 10.3.2 opened apps from the takeover view (#1316); whether
  that build is Lite was not recorded.

## The screen saver's runner (OLED55A19LA, webOS 6.5.3)

- `qml-runner` runs a QML screen saver with its standard output and error on
  `/dev/null`: `console.log` from the saver is lost, and nothing of it
  reaches `/var/log/messages`. A saver that ends shows there only as the
  window going invisible, then tvpowerd going back to Active.
- The GPU is a single-core Mali-G52 (`/sys/class/misc/mali0/device/gpuinfo`:
  `Mali-G52 1 cores r1p0 0x7402`), with no utilisation figure under sysfs.
- With Spotify playing behind the screen saver, WebAppMgr kept using about
  42% of one core and the compositor 21%; the load average stayed near 38.

## The sound output as a capture device (OLED55A19LA, webOS 6.5.3)

Checked with Spotify playing, read-only, on 21 November 2026:

- `/proc/asound/pcm` lists card 0 (`mlp_scard_audio`) with eight software
  mixer playback devices, two game audio ones, and three capture devices:
  `00-10: Pcm8 capture App`, `00-11: AAC encode capture` and
  `00-12: Pcm9 capture App`.
- `arecord -D hw:0,10 -f S16_LE -c 2 -r 48000` and the same on `hw:0,12`
  record the mix the TV is playing, Spotify included: neighbouring samples
  differ by a fifth of their size, as music does, not noise. Recording did not
  interrupt playback.
- PulseAudio runs system-wide (`/var/run/pulse/native`). Its `pcm_output` sink
  was `RUNNING`, but `parec` from `pcm_output.monitor` gave only zeros:
  Spotify does not play through it.
- With Spotify in front, the TV still went into the screen saver when idle,
  though a request to start one was refused as something playing.

## The sound output on webOS 4 (OLED65B8SLC, webOS 4.4.3)

Checked on 24 December 2026. `/proc/asound/pcm` lists only playback devices, so
`arecord` has nothing to read, but the audio driver has a capture of its own:

- `/dev/lg/acap0`, wrapped by the `KADP_AUDIO_*Capture` functions in
  `libkadaptor`. It copies what a decoder plays. Playback goes on, and the
  copy is the same with the TV muted.
- The calls, in order: open; `0x80044302` (the capture's number);
  `0x40344308` (its format: 2 channels, 32 bits, PCM); `0x40044303` (connect,
  with a decoder's number); `0x4305` (start). Then `0x801c4309` says how many
  bytes wait and `0xc040430a` reads them. To end: `0x4306`, `0x40044304`,
  `0x4307`, `0x430b`.
- The decoders are `0x10000` and `0x10001`. Only one in use can be connected
  to, the other gives `EIO`, and which it is can change with each channel or
  station.
- Samples are 32-bit little-endian at the source's own rate, 44.1 kHz for a
  radio station and 48 kHz for TV. Surround comes in 8 channels though 2 were
  asked for, and nothing says so: the bytes a second tell.
- It gave the sound of a radio station, an IPTV channel, live satellite TV and
  an HDMI input.
- The sound is read before it is heard. `0xc040430a` gives each piece's play time
  at byte 0x10, in 1/90000 s. For a stream LG's media player plays, the kernel log
  has `_AUDIO_RenPresentStartCb ... pts(26 ms)` when the TV reaches its start.
- The lead is not one figure. A stream's first pieces are read almost as the TV
  reaches them, then the decoder runs ahead within half a second: by 1.4 s for an
  AAC file, 1.6 s for MP3 radio. A file of a new note every 0.1 s showed the play
  times to be right throughout, so each piece is timed by its own.
- When it is heard, from a laptop's microphone lined up with what was read:
  internet radio 0.70 s after the TV reaches it (three stations, within 15 ms),
  satellite radio 0.21 s after it is read (two stations, within 10 ms), the same
  right after a change of station. Through Headphone / AUX; the TV's own speakers
  were 20 ms sooner. ARC, optical and Bluetooth were not measured.
- Satellite radio has no such line in the log. Its play times are the
  broadcaster's, and it was read 8 to 13 ms before the broadcast clock
  (`/proc/lg/sdec/clock/stc0`, the same units, in hex) reached them.
- A capture connected before a stream plays stays empty, and has to be opened
  again. `_AUDIO_DecodedInfoCb` in the kernel log tells that one is about to.
- LG's player reads the first 1.6 s of an internet station at once, in pieces of
  up to 0.2 s, within half a second of `_AUDIO_DecodedInfoCb`, then nothing until
  it plays, 2.3 to 2.7 s later. A capture not open by then misses that much.
- A satellite channel is silent for about its first second, though its sound can be
  read: `HAL_AUDIO_SetDecoderInputMute ... bOnOff = 1`, then `bOnOff = 0` when it
  is let out.
- `/proc/lg/amst0/status` gives 35 ms for Headphone and `ren0/status` 10 ms.
- Each refused connection writes a line to the kernel log.
- **Do not** connect to the driver's "module" sources (`0x1002xxxx`,
  `0x1003xxxx`) or open `/dev/lg/amst0`. One hung for some seconds and the
  others gave nothing, and the station playing restarted twice after them.

## The screen saver and the Magic Remote's pointer (webOS 9.2, C2)

Checked on an OLED42C24LA, webOS 9.2.2, with the screen saver started by tvpower over an app (#1364):

- LG's own screen saver (`com.webos.app.screensaver`, QML) ends when the pointer moves. Its `UIController` handles every key, including the `webOS.Key_webOS_CursorShow` the pointer appearing sends, by calling `com.webos.service.tvpower/power/turnOnScreen` through `WebOSServices`' `Service`; it has no `MouseArea`.
- A screen saver mounted in its place with no key handler is not ended by the pointer moving. tvpower ends it on a remote key and, on this TV, on a click; on a C3 with webOS 11.2.0 a click did not end it either.
- The pointer device (`ClickableMouse`, `/dev/input/event8` here) sends `EV_REL` movement and `BTN_LEFT` (272), which an evdev reader such as `remotebuttons.py` sees whatever is in front.

## Holding the screen saver off (tvpower)

tvpower starts the screen saver after a time without a button press. Live video
in a web app, such as a camera's picture, does not reset it, and an audio-only
stream does not either.

- A program registers with `com.webos.service.tvpower/power/registerScreenSaverRequest`
  (`{ clientName, subscribe: true }`) and is asked before the screen saver
  starts. Answering `power/responseScreenSaverRequest` with
  `{ clientName, ack: false, timestamp }` refuses it.
- The answer has to come from the Luna bus connection that subscribed: a
  `luna-send -i` subscription answered by a separate `luna-send` returns
  `returnValue: true` and is ignored.

## Picture settings after a sam restart (OLED55A26LA, webOS 7.3.0)

- `sam` on this A2 can be made to read its apps again only by restarting it: `grep -c -a 'profile.blockedAppList' /usr/sbin/sam` gives 0, and `/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema` is missing, although `blockedAppList/AUT.json` is present (#1698).
- After Glasshouse Home took LG's Home's place through that restart, each input's own picture settings were no longer applied: HDMI inputs and Live TV kept the settings in use before the restart, whether opened from Home or by a Quick Access key, until a reboot. Glasshouse Bar, which never restarts `sam`, left them working.
- That fits LG's video output service following the app in front through a subscription to `sam` made at boot and not made again when `sam` restarts. Glasshouse Home therefore runs as its own app on webOS 7 where `sam` has neither way to reread, as on webOS 2 to 6.

## Methods and keys a TV does not have (webOS 6, A1; webOS 9.2, C2)

- An OLED55A16LA (webOS 6, firmware 03.53.45) answers `com.webos.service.audio/tv/getAudioInputProperty` with an unknown-method refusal; audiod logs `LS_NO_METH ... Couldn't find method` for each call (#1418).
- On an OLED42C24LA (webOS 9.2.2), `com.webos.service.audio/tv/getAudioInputProperty` returns `"none"` when idle and `"(null)"` (glibc null-pointer format in `/usr/sbin/audiod`) when an HLS/MSE web pipeline plays (such as BBC Four HD in Glasshouse Home), even while the DSP hardware decoder is actively decoding it under `/proc/aaudio/dsp0/dot_registry` (`dec_heaac` output pad reporting `channels=(int)2`, `rate=(int)48000`, `es=(bool)true`, `codec=(str)aac`). Each `dec_*` cluster also reports per-read `in0` compressed bytes and `out0` decoded PCM bytes (`passed`, reset on each read), whose ratio `in0 / out0 × out_channels × out_bits × out_rate` gives live compressed bitrate within ~1–2% (measured 125–127 kbps on a 128 kbps BBC Four HD AAC stream). Glasshouse reads `/proc/aaudio/dsp0/dot_registry` as a fallback when `getAudioInputProperty` lacks a codec, estimates bitrate on demand when `/api/audio` is opened, and falls back to `Playing (format not reported)` when an active pipeline still has no codec.
- Its `com.webos.service.tv.systemproperty/getSystemProperties` has neither `panelUsageTime` nor `lastCompensationTimestamp` ("Not found any keys"), and a C2 (webOS 9.2.2) answers `{"errorCode":"ERROR_06","returnValue":false,"errorText":"Invalid argument"}` for the same keys. Both give the panel hours from `com.webos.service.panelcontroller/getPanelUsageTime`.
- On webOS 5 and 6, a child aborted with libuv's `uv_close: Assertion '!uv__is_closing(handle)'` before running luna-send while another handle was closing; the A1 logged 314 of these over three days on 0.139 to 0.141 and none in the four days after 0.142.0, which starts each child from a timer (#1215).

## Glasshouse Home on webOS 6.4.0 (OLED55C14LB, firmware 03.41.00)

Reported on PR #910 on 27 October 2026.

- **No `defaultApps` at all.** `getSystemSettings` in `general` for
  `defaultApps` answers `returnValue: false` with `errorText: "There is no
  matched result from DB"`, and neither `settings` nor `errorKey`, where 6.5.3
  gives a partial answer.
- **The last input comes back after sam restarts.** With Home held, the
  release's sam restart gave LG's Home its place and it opened, and about 3 s
  later the last-input handler put HDMI 3 back over it, as on webOS 5.
- **An app brought back from Recent apps does not move sam's foreground.**
  House, already running, came to the front with no launch, and sam kept naming
  `com.webos.app.home` in front for the 20 s until the view was taken for hung.
  Apps opened from the view's rows did move it.
- **Exiting an app lands on the last input**, from LG's Exit dialog or Back on
  LG's Apps, not on Home.

## LG's Home after an app closes (OLED55C16LA, webOS 6.5.3, firmware 03.53.45)

- **sam opens LG's Home about 1 s after the app in front closes.** The app's
  window went at 8932.21 s and `last_input_handler` launched
  `com.webos.app.home` (`mode: "last_input"`) at 8933.23 s, with
  `lastInputApp` at `com.webos.app.hdmi1`.
- **sam skips it when another full-screen app is starting.** Glasshouse Home
  launched on the closing app's `close` event from
  `applicationManager/getAppLifeEvents` was in front 0.12 s after it, and
  `last_input_handler` launched nothing in 10 of 10 closes. sam's strings
  name the case `skip_launching_last_input_app`.
- **An app left for another gets `background`, not `close`.** Opening NPO
  Start over the Glasshouse app gave the Glasshouse app `background`; `close`
  came only from closing it. Switching inputs (Live TV to HDMI 1, HDMI 1 to
  HDMI 3 and back) gave the input left `background` each time.
- **A native app that quits by itself sends no `close`.** RetroArch, quit from
  its own menu, gave `background`, then `stop` 0.15 s later, and sam opened the
  last input 1 s after the `background`. Prime Video's own exit did the same.
  A web app gives `close`, then `stop`.
- **YouTube on Back, and Netflix on Back or Exit, stay running.** sam launches
  the last input 0.2 to 0.3 s before the app's `background`, and no `close` or
  `stop` comes. The input's `launch` event is the one a chosen input gives
  (`"reason":"undefined"`); only sam's `NL_APP_LAUNCH_BEGIN` line, written 2 to
  11 ms before it, differs: `"caller_app_id":"last_input_handler",
  "mode":"last_input"`, against `"caller_id":"com.tvweb.inputbar",
  "mode":"normal"` from the input bar.
- **An input launched first can come in front last.** With Glasshouse Home
  launched 0.06 s after the HDMI input sam opens as YouTube is left, HDMI came
  in front first and Home over it 15 of 16 times. Once Home came first and
  HDMI 0.5 s later, and stayed, with no second `launch`.
- **An app that is no input can be the last input.** `eim/setLastInput` with
  `{"type":"MVPD_IP","appId":"com.tvweb.iptv"}` and no `addDevice` set it,
  `general.lastInputApp` included, and left the physical one. sam then opened
  it as YouTube or Netflix was left with Back, with no input between, 7 of 7
  times it was not still running. Netflix on Exit had sam launch it and, 0.07
  to 0.11 s later, the physical input. Choosing an input sets the last input
  back to that one.
- **An app opening another and exiting sends `close` while the other
  starts.** Launching Netflix over YouTube and closing YouTube at once gave
  `launch netflix`, then `close youtube.leanback.v4`, then
  `foreground netflix` about 0.5 s later. A preload sends `preload` and
  `background` (status `preload`), not `launch`.
- **An overlay app comes forward and closes back to the app under it.** On
  an OLED65C11LB (webOS 6.5.3, firmware 03.53.45), the eARC Volume Overlay
  (`com.github.nikolay1243.earcvolume`, `"defaultWindowType": "overlay"` and
  `"transparent": true` in its `appinfo.json`), launched over Glasshouse
  Home, gave `launch`, then `foreground` with `windowType`
  `_WEBOS_WINDOW_TYPE_OVERLAY` (the card under it had `foreground` with
  `_WEBOS_WINDOW_TYPE_CARD`), then `close` and `stop` when it timed out. The
  card got no `background`. Launched over Live TV, it left Live TV in front
  after its close.
- **Switching off, tvpower's steps come before any close.** With the remote's
  power key, `getPowerState` replied `Request Power Off`, `Request Active
  Standby`, `Request Suspend` and `Prepare Suspend`, each with state `Active`
  and `onOff: "off"`, within 0.14 s. sam's closes followed 0.2 to 0.5 s after
  the first: `windowPolicy` for inputs behind the app in front, `powerOff`
  for Glasshouse Home, none for AirPlay. State `Suspend` came 1.74 s after
  the first step. LG's YouTube in front got `background`; a sideloaded
  YouTube build got `close`, 1.5 s before `Suspend`.
  Glasshouse Home was loaded again 1.2 s after it closed (0.188.0 to 0.196.0),
  so 1.4 to 1.7 s into switching off, as the TV suspended. A C1 that would not
  switch off for a few seconds, then started from cold, was reported on 0.196.0
  and not on 0.187.0 (#2789). Whether this load was the cause is not confirmed.
- **LG's Home takes the screen back while it starts.** Covered about 0.1 s
  after it showed, its card window went invisible and visible again about
  0.5 s later with no launch in sam, and sam named it in front. Covering it
  again at once repeated this up to seven times after one close; covering it
  once it had been in front 0.6 s did not, in 12 of 12. Its QML shows its
  window from several launch handlers (`launching`, `relaunching`, the
  registerApp `relaunch` event, and a launch mode kept until it is ready),
  and hides it on `background`, so a handler still to run shows it again.
  Its own `printLog` lines go to a `com.webos.app.home` PmLog context that
  the firmware does not register, so they are not in `/var/log/messages`.

## Glasshouse Home's frames (C2, webOS 9.2.2; B8, webOS 4.4.3)

Measured with `scripts/tv.sh <tv> frames` (testing.md), in Alternative View:

- **At rest and scrolling the rows,** the C2 had no frame over 17 ms; the B8
  had 3 over 33 ms in 30 s of moving along and between rows, the longest
  67 ms. Home's own work per key was under 5 ms on the C2 and under 15 ms on
  the B8, once 30 ms.
- **Opening Recent apps** held the C2's page for 300 to 350 ms each time,
  one long task. The cards' script took about 10 ms; with the apps'
  screenshots (480 × 270 JPEGs of about 19 KB, five of them) left out the
  long task went, and with them decoded off the page's thread
  (`decoding="async"`) too, the longest frame then being 67 to 100 ms.
- A contributor's G3 (webOS 9.2.2) missed 25 of about 480 frames in 8 s of
  continuous scrolling (#955), which the C2 did not reproduce.
- **The office G3 (OLED55G36LA, webOS 9.2.2), standard view with a picture
  wallpaper, 26 November 2026,** five runs of each `frames` scenario on
  0.160.0: no frame over 33 ms scrolling 36 keys along the Apps row, its
  `applyFocus` 5.6 ms on average. Recent apps opened with one or two long
  tasks of 53 to 81 ms, the longest frame 100 to 133 ms; the cards' script
  took under 10 ms. The rest is likely the browser restyling and compositing
  the page as the rows fade behind the panel (not yet tested). After a reload
  of the page every row was replaced once or twice more as what was on and
  the guide came in, 125 to 160 ms each time.
- **The TV's storage manager lists media servers in a new order at each
  read** (`attachedstoragemanager/listDevices`, eight Sonos speakers on the
  office network, G3, webOS 9.2.2).
- **Home can be visible before the server hears it is in front.** On an
  OLED55CX6LA (webOS 5.6.2), the first heartbeat on three returns from Plex
  said Home was still covered. The selector worked but Aquarium resumed
  only at the next heartbeat, 5.00 to 5.02 seconds after the page became visible.
- **Closing Home does not reload it.** `applicationManager/closeByAppId` for
  `com.webos.app.home` on the G3, then a launch, reached the page as a
  `webOSRelaunch`: the page was not loaded again. `tv.sh frames cold` reloads
  the page from its heartbeat instead.

## Home pressed with Home in front (C2, webOS 9.2.2)

- **The TV does nothing.** With Glasshouse Home in LG's Home's place and on
  screen, a Home key press (code 773 on `/dev/input/event1`) logged
  `IM NL_RCU_CONTROL_USE {"key_code":773}` from surface-manager and launched
  nothing, so the page never heard of it and its folder stayed open (#1254).
- **A launch from outside reaches the page as `webOSRelaunch`.**
  `com.webos.applicationManager/launch` with `com.webos.app.home` while it was
  in front did.
- **webOS 4 differs:** the remote key filter launches `com.tvweb.home` on every
  press, so the page hears each one (B8, 4.4.3).

## Reopening webOS 4's Home app (B8, webOS 4.4.3)

- **Launching `com.tvweb.home` while it runs only brings it to the front.**
  A page in it that had navigated to another site (a custom launcher's start
  page going to `https://example.com/`) stayed on that site through a launch
  from the server and a press of Home.
- **`com.palm.webappmanager/killApp` closes it,** and the next launch loads its
  `index.html` afresh. HDMI 2 opened normally straight after.

## Recent app pictures on webOS 4.4.3 (B8)

The B8 reports that `com.webos.service.recent` does not exist. Its running list gives app IDs and window types without snapshot paths. The snapshots are PNG files directly in `/tmp/snapshots`, named like `spotify-beehive_Mon_Dec_21_13_57_00_2026.PNG`. The app switcher matches the ID against visible apps and uses the file modification time for ordering.

## Recent apps and the remote

On the B8 (webOS 4.4.3), the system key filter sends separate
`recentPressed` and `recentReleased` signals for `WebOS.Key_webOS_Recent`.
The symbol in the firmware does not establish that the handset has that key.

### C2 (webOS 9.2.2)

In LG Home’s `MainView_M.qml`, Back calls `uiController.showRecents()`
only when `isHomeRecentsCondition` holds. This depends on the active shelf
and overlay state. The same key elsewhere can navigate back. The system
key filter (`systemUi.js`) handles `Key_webOS_Recent` separately through
`runFlashBack`, which switches to a previous app. Holding Home starts the
magnifier timer. None of these gestures launches a separate Recent Apps app.

The Glasshouse switcher decoded two 672 × 378 previews from the TV’s
recent apps service, including YouTube.

## LG Home's recent apps (G3, webOS 9.2.2)

Read on 19 October 2026 from LG's Home's QML under the Glasshouse Home
mount, and tried over SSH.

- **The panel is part of LG's Home.** Back on LG's Home's first page sets
  `uiController.isRecentMode` (`UIController.qml` `showRecents`), which slides
  `Recents.qml` up from the bottom. No `activateType` or other launch
  parameter opens it, so nothing outside LG's Home can show it.
- **Its list is `com.webos.service.recent`**, served by the surface manager:
  `listRecents` answers `recentsAppList`, newest first, each with `appId`,
  `title`, `cardSnapShotFilePath` (a JPEG in `/tmp/snapshots/<id>/`) and
  `customImageFilePath` (Netflix names `RECENTS.png` of its own). It is not the
  running list: Apple TV was listed after it had stopped, and YouTube and the
  browser, kept running in the background, were not.
- **Removing closes.** LG's Close and Close all call only `removeRecent
  { appId }` and `removeAllRecents {}`. Each closed the apps it removed:
  Netflix left `applicationManager/running` within 2 s, and Close all took
  Netflix and the Glasshouse app with it while YouTube and the browser,
  unlisted, kept running.
- A launched app joins the list once it has been left; launching Home over it
  is enough.
- **On a G5 (webOS 10.3.1)** the service is there with the same answers, but
  removing does not close: Netflix was still in `running` after
  `removeRecent` and after `removeAllRecents`, and `closeByAppId` then closed
  it. Snapshots are in `/tmp`, so apps left before the TV restarted are
  listed with `cardSnapShotFilePath` empty and only their
  `splashBackground`. Checked on 19 October 2026.

## LG's search and deep links (G3, webOS 9.2.2)

Read on 21 October 2026 from LG's Search app's QML
(`/usr/palm/applications/com.webos.app.voice/qml`) and tried over SSH on a
G3 in the UK.

- **Search is a luna service.** `com.webos.service.nlpmanager/search`
  `{ subscribe: true, query, start_index: 1, max_results: 24, category_name:
  "movie,tvshow" }` answers `searchStart`, `searchConnecting`, then
  `searchResult` and `sessionEnd`, in 0.7 to 0.9 s. Without `subscribe` it is
  refused (`6011`, `NLP invalid parameter`). Root needs no app id (`-a`).
- **Each result is one title on one service**: `title`, `type` (`movie`,
  `tvshow`), `thumbnail` (a 960x540 poster on `eic-ngfts.lge.com`, with a
  `#ADDSIZE#...` hint after it), `display_info` (`release_date`,
  `running_time`, `age_ratings`), `cp_thumbnail[0].cp_id` (the app id:
  `amazon`, `netflix`, `com.apple.appletv`, `com.wbd.stream`,
  `com.disney.disneyplus-prod`, `bbc.iplayer.3.0`, `cdp-30` for Plex) and
  `action_on_click.launch_parameter.itemId`. Dune (2021) came on three
  services, dated 3 September, 15 September and 21 October 2021.
- **The item's detail names the app's own id.** `com.webos.service.sdx/send`
  with `serviceName` `sdp_onnow`, `url` `content_discovery/item-detail` and
  `item_id`, `item_type=CONTS` in `bodyData` answers in about 0.5 s with
  `item.item_detail.exec_list.execs[]`: `exec_app_id` and `exec_id`. For
  Prime Video, Netflix and HBO Max the `exec_id` was the item id after its
  first `|`; for Disney+ it was its own (`page=play&id=...`).
- **applicationManager builds the deep link.** LG's Search launches
  `{ id, replaceParams: { deeplinkingParams: { target: "$CONTENTID", value:
  exec_id } } }`, and the app's `appinfo.json` holds the template, such as
  `{"contentTarget":"$CONTENTID"}` (Disney+ and HBO Max add
  `"handledBy":"app"`). Prime Video and Netflix opened at the film's page,
  Apple TV at an episode of Severance after its profile picker, BBC iPlayer at
  an episode's playback (asking to sign in), and Disney+ and HBO Max stopped
  at their own first-run privacy prompts.
- **A series opens at its latest episode** in LG's own Search:
  `exec_full` names it (Severance on Prime Video: series 2 episode 16, a
  bonus interview; The Bear on Disney+: series 5 episode 8). With
  `item_detail_type` `advanced` the detail adds `season_list` (each season's
  `conts_season_num` and `item_id`) and `tab_episode` (that season's items,
  `item_name` the episode number, real episodes listed before extras, which
  Prime Video numbers too). Any other type (`full`) gives Apple TV's show id.
  Each item id, less what precedes its first `|` and LG's tag (`AMAZON_`,
  `DISNEY_`, `BBC_`, `MAX_`), is the app's own id. Tried on 21 October 2026:
  Prime Video's season id opened its season page; Disney+'s season links
  (`page=browse&...`) left a blank screen, its episode links played; BBC
  iPlayer's programme id and a guessed `tv/episodes/` link failed or went to
  its home, its episode links played; Apple TV ignored its show id and a
  `tv.apple.com/gb/show/` link, cold or running.
- **The servers are LG's SDP.** `sdx/getHttpHeaderForServiceRequest` with
  `serviceName` `sdp_nlp`, `sdp_search` or `sdp_onnow` answers a top-level
  `HOST` (`GB.nextlgsdp.com`) beside device ids and LG account tokens, which
  should not be logged.
- **Only that host matters to search** (26 October 2026, firmware 23.25.55).
  Everything blocked `gb.nextlgsdp.com` and search failed (`errorCode` 6003,
  `Server response error`); Ads & telemetry plus an uploaded list holding only
  that host failed the same way; Everything with every name but that host
  searched normally.
- **Apps opened from search** (26 October 2026, Ads & telemetry): Prime Video
  at the Dune and Severance pages, Netflix at Dune: Part Two and Stranger
  Things, Plex at its film pages, BBC iPlayer playing Doctor Who and All
  Creatures Great and Small series 1 episode 1, Apple TV at Dune and
  Severance's latest episode. Apple TV, Disney+ and HBO Max showed a profile
  picker first when cold: Apple TV then went on to the title, HBO Max to its
  home; opened again while running, HBO Max played Dune and Succession and
  Disney+ played The Bear and Loki (protected video captures black, so the
  episode was not seen). LG's catalogue offered no titles on ITVX, Channel 4,
  5, YouTube, Paramount+ or Sky Store for 14 test queries.
- **luna-send over SSH needs stdin closed** (`</dev/null`): without it, it
  printed nothing and did nothing on the G3.
- **The TV's keyboard.** A focused text field brings up LG's keyboard, which
  takes the arrows. Its Enter reaches the page as key 13; its Back closes it
  without reaching the page and leaves the field focused, and
  `keyboardStateChange` with `detail.visibility` fires on the document, not
  the window. `com.webos.service.ime/insertText` and `sendEnterKey` type
  into it over SSH.
- **webOS 4 (B8, 4.4.3) answers the same search** with less in each title:
  no `type` (the result list's `domain`, `movie` or `tvshow`, gives it), no
  `display_info` and no `action_on_click`. LG's Search there asks for the
  detail of `content_set_id` and `content_id` joined by `|`, through
  `serviceName` `sdp_secure`; `sdp_onnow` answers `code` `0`, `Error`, with no
  response. On 1 November 2026 Disney+'s and Prime Video's The Office had
  `exec_list` entries; Netflix's titles and a Prime Video film were `ERROR
  ITEM NOT FOUND`. Netflix's `content_id` is its own launch string (`-Q
  m=http://api-global.netflix.com/catalog/titles/...&source_type=4`). LG's
  Search puts the `exec_id` into the app's `deeplinkingParams` itself, after
  `getAppInfo`, or gives it as `contentTarget` where the app has none.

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
  { broadcastId }` lists the channel's. Whether `enableSubtitle` draws them over
  a page was not tried. The element gives one unnamed audio track and no text
  tracks.
- **Channel state.** `utp.broadcast/getChannelState { broadcastId }` answers
  `videoSignalState: "good"` on a channel with a picture.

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

## Glasshouse Home's view and the foreground (G3, webOS 9.2.2)

Measured on 18 October 2026 by launching apps over SSH and logging
`applicationManager/getForegroundAppInfo`'s subscription.

- Launching `com.webos.app.home` from Live TV, the view's
  `/api/home/catalogue` request reached the server about 0.2 s before sam's
  subscription named `com.webos.app.home`. Whatever the server learns from the
  foreground changing is not yet known when the view asks for its rows.
- An app launched cold (Channel 4, BBC Sounds) is named once, 2 to 3 s after the
  launch, with nothing in between. Once, during the first launch of BBC Sounds
  that session, LG's app store (`com.webos.app.discovery`) was named for about
  10 s before it; this could not be made to happen again.

## Which window has the remote (webOS 6.4.0, C1)

- `com.webos.applicationManager/getForegroundAppInfo` names only the app
  beneath LG's own windows: with Settings, User Guide, Home or Quick Settings
  open over HDMI 3 it still reports `com.webos.app.hdmi3`.
- `com.webos.surfacemanager/getForegroundAppInfo` lists the windows on screen,
  each with `appId`, `displayId` and `windowType`: HDMI 3 as
  `_WEBOS_WINDOW_TYPE_CARD`, Settings (`com.palm.app.settings`) as
  `_WEBOS_WINDOW_TYPE_OVERLAY`, and Home (`com.webos.app.home`) as
  `_WEBOS_WINDOW_TYPE_HOME`, not as an overlay. Opening User Guide from
  Settings replaces the overlay with `com.webos.app.tvuserguide`.
- Quick Settings (`com.webos.app.quicksettings`) is not in that list. It is in
  `com.webos.surfacemanager/getFocusedWindowInfo` and
  `getForegroundWindowInfo`, as `SYSTEM_UI_TYPE_OVERLAY`. The focused window
  is the one the remote's keys reach.
- All three accept `subscribe: true`. SurfaceManager's replies are formatted
  JSON over several lines even without luna-send's `-f`.
- LG's on-screen keyboard is the MaliitServer surface
  `_WEBOS_WINDOW_TYPE_KEYBOARD`. `getForegroundWindowInfo` lists it while it
  is open, but it never takes focus, so `getFocusedWindowInfo` keeps naming
  the app typed into. With it up, keys sent through
  `networkinput/test/sendKeyCode` did not move it; the remote's own input
  device does.
- `com.webos.service.ime` has four methods: `registerRemoteKeyboard`
  (subscribe only; `currentWidget.focus` and the field's content type),
  `insertText` (`text`, optional `replace` and `replaceLength`),
  `deleteCharacters` (`count`, optional `mode` `backspace` or `direct`) and
  `sendEnterKey`. None checks that the caller registered as a remote keyboard.

## Disconnected input devices (webOS 6.4.0, C1)

A stale evdev descriptor can remain readable to `select` while reads fail or
return EOF. Retrying without closing it creates a busy loop. On 14 October
2026, the remote-button worker reached 8.16 million read calls with only
451 KB read, and a `top` sample showed 85% CPU. Reopening its devices stopped
the loop. The patched worker closes EOF/permanent-error descriptors, retains
EAGAIN/EINTR descriptors, and retries discovery every five seconds. Four
minutes after deployment it had 189 read calls and 0.1% lifetime CPU.

## Home screen (webOS 9.2.2, C2)

**The home app** is `com.webos.app.home`, a native QML app in
`/usr/palm/applications/com.webos.app.home/qml`. The source is readable. It
uses the "multiple home" layout (`isMultipleHome`), built from
`Standalone/Components`.

**The first screen is laid out from an XML file.** `MainView_M.qml` loads
`/mnt/lg/cmn_data/manifest/home_layoutShelfView.xml` (or `home_layout.xml`,
depending on `testLayout`), and falls back to the copy in
`qml/UserInterfaceLayer/` when that is missing or empty. The folder does not
exist on a stock C2 and is writable. LG's file lists four parts:

| `type` | On screen |
|---|---|
| `Hero` | The banner, and the profile, notification, settings and search icons beside it |
| `Qcard` | The coloured "Quick Card" ribbon: Get Special Offers, Sports, Gaming, Music |
| `AppList` | The app tiles |
| `AdShelf` | Recent Input and Device Functions (Edit App List, TV Guide, User Guide, Home Hub) |

A layout with only `<item type="AppList" itemX="24" itemY="24" itemWidth="1872"
itemHeight="173" focus="true" option="webOS24"/>` shows the app tiles alone at
the top. The `<layout>` element also takes `bgColor`, and `type` can be
`ShelfView`, `LifeStyle` or `TabView`.

**Moving the parts is not possible.** The parts stack one under another from
the top: `itemY` on the app list, `vMargin` on `<layout>`, and a `margin` item
(whose `MarginComponent.qml` is missing from this firmware) all left the app
tiles at the top. Only the banner uses its `itemY`.

**The rows below the first screen** (Live TV, LG Channels, Shopping, Amazon,
Editor's Pick and others) come from LG's server, as `ai_home_info` in the reply
to a `service_setting_secure` `getConfig` request with `requester: ai_home`.
The home app logs that reply to `/var/log/home`. No setting or layout attribute
turns them off: `Model/ShelfList.js` `_filterShelfItem()` decides which are
shown, so removing them means changing that file.

**With Home Promotion off** (`general.homePromotion`), the banner does not go
away: it shows "Start a new experience with webOS." and a Go to Apps button.
With Content Recommendation off as well (`other.contentRecommendation`), the
advert row shows Recent Input and Device Functions instead.

**An HDMI input can be a Home tile.** `applicationManager/addLaunchPoint` with
`{ id: "com.webos.app.hdmi2", title: "Mac", params: {} }` is accepted, and the
tile shows LG's HDMI icon and opens the input.

**A tile can be moved.** `applicationManager/moveLaunchPoint` with
`{ launchPointId, position }` (0 is first) changes the order the app manager
lists, and the order stays, but the home app shows it only once it starts
again. A tile added with `addLaunchPoint` goes at the end of the apps, and
shows straight away.

**The banner cannot be blanked.** The layout's other banner types,
`AlwaysReadyPreview` and `Seiro`, in the `Hero` item's place, draw the same
picture, "Start a new experience with webOS." and Go to Apps button while Home
Promotion is off. That picture and text are in the home app's own files.

**The home app reads its layout only when it starts.** Reopening Home does not
reload it. Restarting it:

- `applicationManager/closeByAppId` only sends it to the background.
- Killing the process makes the TV restore it from its CRIU checkpoint, so the
  old layout comes back. The checkpoint is in `/tmp/checkpoint/com.webos.app.home`,
  restored from a copy in `/mnt/lg/cmn_data/checkpoint/com.webos.app.home`
  (LG's `criu_copy_img.sh` copies one to the other at boot). With only the
  `/tmp` copy deleted, the kill restored the flash copy and the old layout;
  with both deleted, it starts fresh.
- A fresh start makes a new checkpoint straight away, and a restart afterwards
  restores that one.

**At boot the home app starts fresh.** After `reboot` (`/sys/power/mode` reads
`resume`), it was a new process (pid 2442 is simply its place in the boot
order), and the copy in flash was rejected: `criu images( com.webos.app.home )
hashes are different !!.. will be deleted` in `dmesg`. So:

- The layout file survives a restart, and a power-on after the TV was unplugged
  at the wall, with nothing re-applied, since a fresh start reads it. Both
  booted with `/sys/power/mode` reading `resume` and the home app started fresh.
- A bind mount over one of the app's files (a changed `ShelfList.js`) does not:
  the home app starts about 5 s into boot, before anything a rooted TV runs, so
  it has to be mounted again and the home app restarted.

**Undoing it**: deleting `/mnt/lg/cmn_data/manifest` and restarting the home app
brings back LG's layout. Launch points added with `addLaunchPoint` are removed
with `removeLaunchPoint`.

**Which TVs have this home app.** Glasshouse's Home screen layout is offered
only on webOS 9. webOS 3 and 4 have a different, plainer home app, and webOS 10
and later have a Flutter one (its log lines come from `flutter-client`). The
QML has code for LG's webOS 23 (`webOS23Test`, the `webOS23` app list style),
so a webOS 8 TV may read the same layout file; that has not been tried.

## The time service's sources (webOS 4.4.3, B8; webOS 9.2.2, C2)

`com.webos.service.systemservice/clock/getTime` with `{ "source": name }`
answers a source's time and priority: `manual` 0, `micom` 1, `broadcast` 2,
`sdp` 4, with `system` the clock itself and `systemTimeSource` the source it
follows; `ntp`, `rtc`, `local`, `network` and `user` are "not registered".
The higher number wins: the B8, with an aerial and a `broadcast` time
answering, followed `sdp`, as did the C2, which has no broadcast time.
`clock/setTime` with `source: "sdp"` sets the clock on both. A reporter's TV
answered every hourly `sdp` set and stayed about 6940 s out, the correction
the same each hour bar a few seconds a day of drift (#1201); what it follows
instead is not known yet.

## The clock since boot stops in suspend (webOS 4.4.3, B8)

With Quick Start, the B8 suspends in standby, and `/proc/uptime` and `/proc/stat`'s `btime` leave the suspended time out: rebooted at 07:47 UTC and put in standby twice, it gave its boot as 18:18 the same day. Time since boot, and a boot time worked out from it, are wrong on such a TV after its first standby.

## Timers stop in suspend (webOS 10.3.2, 75QNED80ARA)

Node's timers stop while the TV is suspended, and the wall clock runs on. With
Quick Start+, Glasshouse Home's page kept sending its heartbeat in Active
Standby, so a heartbeat check was pending at the suspend. After five minutes
off it fired as the TV resumed, 250 ms after the server saw the screen on in
one wake and before it did in another, and took the view, which had not yet
had a chance to beat, for hung (#1277).

## Switching off without Active Standby (webOS 4.4.3, 49SK8500PLA; webOS 5.6.2, OLED48CX8LC)

An LCD, and an OLED that is not running panel care, go from Active to Suspend
at once. Glasshouse logs `Active -> Suspend` and `TV switched off` 10 to 25 ms
apart, and the system is asleep after that: the clock since boot moved 2 s
across a 140 s standby, and the watchdog reported `resumed after 140s
suspended`. Home Assistant saw nothing of the "off" status published in those
milliseconds, only the broker's will once the connection had been silent for
its keepalive.

Changing the will as the TV switches off does not finish in that time either:
on the 49SK8500PLA, switched off at 20:09:39, the broker published the old
will, `offline`, at 20:09:54 (keepalive 10 s). The OLED48CX8LC did the same
twice: the reconnect with the new will was logged 3.3 s after the switch-off,
and the will that came out 15 s later was still `offline`. After a Wake-on-LAN
into Active Standby, which leaves seconds before it sleeps again, the change
did take and the will came out as `asleep`.

What a TV has written in its last moments before it sleeps stays in its send
buffer and goes out as it wakes. On the OLED48CX8LC an off published at the
reconnect just before it slept reached the broker a second before the TV's own
power answer, which showed Power off for that second.

An OLED running panel care (OLED48C31LA, webOS 11.2.0) goes Active to Active
Standby first and stays up for 6 to 15 s before Suspend, and its "off" arrives.

## Keeping a TV awake while off (webOS 4.4.3, B8)

The question was whether the B8 could stay reachable while switched off, as
the C2 does with LG's Stay connected (`general.alwaysOn`, Active Standby at
12.5 W). It cannot in any useful way.

- **Switching off passes through Active Standby**: screen off, everything
  running, at about **37 W** on an OLED65B8SLC (50 W on). With Quick Start+
  it then suspends to RAM, and the PSU clicks off. Panel maintenance after
  switch-off runs in that Active Standby state.
- **`com.webos.service.tvpower` takes votes.** Programs register with
  `power/registerSuspendRequest`, `registerPrepareSuspend` and
  `registerActiveStandbyRequest` (`{ clientName, subscribe: true }`), and
  answer with the matching `response…` method. `power/getClientList` lists
  them; besides LG's services, `homekit`, `physical-device-manager` and
  `webos-connman-adapter` ask for Active Standby, and the AirPlay module
  votes on suspend. homekit answers `{ "clientName", "ack": true|false,
  "timestamp" }`, echoing the request's timestamp.
- **Refusing to suspend does not keep it awake.** With a client registered on
  all three answering `ack: false` to suspend and `ack: true` to Active
  Standby, the next switch-off went from 37 W to 0 W and the TV booted from
  scratch when switched on again (uptime 156 s, power-on reason `remoteKey`),
  instead of resuming. A switch-off with no such client resumed with its
  uptime intact.
- Even held there, 37 W around the clock is about 0.9 kWh a day. The low-power
  awake state behind Stay connected arrived with LG's 2022 TVs (webOS 7).

## Standby power with Stay connected (webOS 9.2.2, C2)

With `general.alwaysOn` on and the TV switched off (`power/getPowerState`
reads Active Standby), an OLED42C24LA drew 11.9 to 12.2 W at the wall. The
processor is fixed at 1.4 GHz (the only frequency offered, `performance`
governor), and LG runs three of its four cores, switching cores on and off
itself (224 core starts in five hours). About 40% of those three cores was in
use: `ls-hubd`, `iconnectivity`, Glasshouse's server and YouTube kept ready.
None of it showed at the wall:

| Change | Draw |
|---|---|
| None | 12.0 W |
| Glasshouse's server and watchdog stopped | 11.9 to 12.2 W |
| Also down to two cores (LG kept bringing a third back) | 11.9 to 12.1 W |

`iconnectivity` cannot be stopped: `ls-hubd` starts it again on demand within
5 s. The load average of about 12 comes from a dozen of LG's driver threads in
uninterruptible sleep, not from work.

## Hiding an app's tile on webOS 10 (C2, webOS 10.3.1)

- With Glasshouse 0.196.0 on an OLED42C24LA (webOS 10.3.1, firmware 33.31.68),
  `blockSystemApp` for `com.webos.app.camera` and `com.webos.app.lifeonscreen`
  answered `errorCode` 1 "exist in listLaunchPoint: <id>", so sam never reread
  their manifests and no tile was hidden (#366). It is the answer a C3 and a G5
  on webOS 11.2.0 gave for `amazon.alexa.view` (#1498). The apps it works for,
  LG's Home and the screen saver, have no launch point.
- **Not tried:** `updateLaunchPoint` with `hidden: true`, which hid that view's
  launch point on the G5, on an app shown on LG's Home, and whether LG's Home
  then leaves the tile out.

## LG's blocked-app list on webOS 10 (C2, webOS 10.3.1)

On a C2 updated to webOS 10.3.1, adding an app on the Home screen
(`com.webos.app.camera`) to configd's `profile.blockedAppList` left it on Home
and sam's pid unchanged, checked from 0.01 s to 10 s after. On webOS 9.2.2 the
same change takes the app off Home within 2 s, which is how tile hiding and
screen savers make sam reread apps without restarting it (#366). `/usr/sbin/sam`
names `profile.blockedAppList` on both, so webOS 10's sam has the setting and
does not act on it.

What webOS 10's sam does act on is `applicationManager/blockSystemApp` followed
by `releaseBlockSystemApp` for one app id. On a C5 (webOS 10.3.1) with a bind
mount over `com.webos.app.screensaver` that changed its manifest from Flutter
to QML, the two calls returned within the same second, `getAppInfo` reported
`type: qml` at once, sam kept its pid, and LG's
`/var/preferences/com.webos.applicationManager/blockedSystemAppList/USA.json`
(eight ids there) was byte-identical before and after. The block does not stop
a running instance. The screen saver then ran under `qml-runner`, and two screen
saver, standby and wake cycles left the picture intact (YouTube reached the
MAIN sink with `activation: true`). The same calls have run at every boot of an
LG Home replacement on that C5 since 2026-10-11. A reboot between the two calls
would leave the app blocked, so they stay together and the release is retried.

Not every sam with the block has the release. A G3 (OLED77G3PUA, webOS 8.4.0,
firmware 13.40.76) took `blockSystemApp` for `com.webos.app.home` and answered
`releaseBlockSystemApp` with `Unknown method "releaseBlockSystemApp" for
category "/"` (-1); LG's Home then answered a launch with -101 "not exist"
until a reboot cleared the block, and `blockedSystemAppList` was not on disk
(#1493). A C2 (webOS 9.2.2) answers the release the same way, though
`/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema` is there, so
the schema does not say the release is. A release of an app that is not
blocked changes nothing (a C5 answers `returnValue: true`), so it is asked
first, and nothing is blocked where it is unknown. Glasshouse Home runs as an app
of its own from 8.4 for that reason; a C3 on 8.3.1 took the takeover (#1368).

webOS 11 changes the block's parameters. On a G3 (OLED65G36LA, webOS 11.2.0,
firmware 43.21.71) `/etc/palm/schemas/sam/applicationManager.blockSystemApp.schema`
requires `forceBlockSystemApp` as well as `id` ("force blocking system app for
WEE platfrom"), and `{"id":...}` alone is answered `errorCode` 2, "invalid
parameters"; a C2 on webOS 10.3.1 requires only `id`. With
`"forceBlockSystemApp": false` the block returned true, the release (still `id`
alone) took it out, `blockedSystemAppList/GRC.json` was byte-identical
afterwards and sam kept its pid. A QML screen saver over the Flutter one was then
reported as `type: qml`, ran, and held through standby and a full reboot, with
ARC sound and HDMI-CEC working afterwards (#768). The same G3 has no
`profile.blockedAppList`: `getConfigs` lists it in `missingConfigs`.

On that C5 a standby after about a day of uptime ends in LG's own refresh
reboot (`PowerOnReason: rebootByOnRegular`, next to "Instant Boot Refresh
Timeout" in `tvpowerd`), which clears tmpfs and bind mounts; and sam came back
as the same pid after it, so a pid check alone does not show a restart there:
`ps -o etime` and `/proc/uptime` do.

## Instant Boot Refresh and 4 h forced power-off (G4, C2, webOS 10.3.1, 9.2.2)

In LG's `tvpowerd` (webOS 7 and later), when uptime passes 24 h (stock threshold `1440` min), switching the TV off initiates an Instant Boot Refresh reboot (`rebootByOnRegular`) roughly two minutes later.

When the TV boots into Active Standby, `QuickBootdMgr::startActiveStandbyForcedOffTimer` checks whether `alwaysOn` is enabled. At ~11 s into boot, `settingsd` has not delivered the setting yet (which arrives at ~16.5 s). Because the in-memory flag is 0 at 11 s, `tvpowerd` arms a hardcoded 14,400 s (4-hour) forced power-off timer (`Forced Power Off Timer start(period:14400)`). When `alwaysOn: 1` arrives 5 s later, `setAlwaysOn` updates the flag but does not cancel the running timer. Exactly 14,400 s later (at 14,410 to 14,412 s of uptime), the timer fires and calls `powerOffActiveStandby("offByWarmWait")`, cutting power completely (`Active Standby -> Power Off`). This explains the 14,411 s cold power-off observed on the C4 below and on the C1 in #1199.

Entering Suspend (`setPowerState`) clears the timer. When `rebootByOnRegular` occurs inside the 5-hour Nightly power-down window (e.g. 03:00–08:00), the TV transitions to Suspend roughly two minutes later, clearing the timer and preventing the 4 h forced shutdown.

The refresh threshold is managed in memory via `luna://com.webos.service.qbd/getResetTime` and `com.webos.service.qbd/setResetTime {"timeMin": min}` (which forwards to `com.webos.service.aos`). Both answer `timeMin: 1440` by default. Raising `timeMin` dynamically pushes the threshold so that the reboot only fires during the nightly power-down window, avoiding daytime drops to Power Off (#1288).

## When a suspend times out (C2, webOS 9.2.2 and 11)

When tvpowerd asks its clients to get ready for Suspend and one does not answer in time, it restarts the TV instead, and the power-on reason is `rebootByTimeout`. The strings in tvpowerd on an OLED42C24LA name the client (`/power clientName: %s is no response`, `/power2 clientName: %s is no response`, `Prepare Suspend/Prepare Always Ready Timeout! Reboot To Suspend`) and the file it writes, `/mnt/lg/cmn_data/tvpower/timeout.log`. That is on flash, so it outlives the restart, which empties `/var/log/messages`. A C2 that had never timed out had no such file. `webos_offhistory` in the same folder records each switch-off time.

On an OLED55C21LA on webOS 11 (#1995), with Stay connected and a 01:00 to 06:00 power-down window, this happened at 01:00 every night and, now and then, a few minutes after a switch-off. The TV was then fully off through the window, booted from scratch into Active Standby at 06:00 (reason `alwaysOn`, about 40 s up), and the 4-hour forced power-off timer above cut power just after 10:00. On the two mornings it was switched on and off again before 10:00 there was no power cut. An OLED42C24LA on webOS 9.2.2 with the same window suspended at 01:00 and resumed at 06:05 with its uptime intact, so no timer started.

In tvpowerd, `startActiveStandbyForcedOffTimer` skips when it already knows Stay connected is on, but that skip leaves a running timer alone. `setPowerState` clears it on the way to Active (the TV switched on), and entering Suspend clears it. The `com.webos.service.qbd` test interface's `activeStandbyTime` only sets the length of the next timer, which starts about 10 s into boot. If the timer fires while the TV is not in Active Standby, it does nothing (`timer expired when state is not 'active standby'`).

On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96), `lib/btstandby.js` stopped both `webos-bluetooth-service` and `asc` (`inactive`, `/tmp/tvweb-bt-stopped` created) in Active Standby; waking the TV with the Magic Remote started both services again (`active`), removed `/tmp/tvweb-bt-stopped`, and left the pointer and buttons working immediately.

## The TV's time zone (C5, webOS 10.3.1)

`com.webos.service.systemservice/time/getSystemTime` gives the time zone with
the time: `localtime` as year, month, day, hour, minute and second, `utc` in
Unix seconds, `offset` in minutes (120 in Ljubljana in October), `timezone`
(`Europe/Ljubljana`), `TZ` (`CEST`), `isDST` and `timeValid`. `localtime` less
`utc` matched `offset`. Watch time works its offset out from `localtime` and
`utc`. Which of these fields older webOS versions give is not yet known.

## The browser's locale (C5, webOS 10.3.1)

With the TV's language set to Russian, the web app browser (Chrome 120)
reports `navigator.language` as `ru-RU`, but `Intl.DateTimeFormat()` resolves
to `en-US`, so `toLocaleDateString()` without a locale gives `Saturday` and
`October`. Given `ru` it gives `суббота`, and with a day `24 октября`.
Glasshouse Home names the page's language when it writes the date.

## Toasts as the screen comes on (C4, webOS 10.3.1)

A toast sent through `com.webos.notification/createToast` in the moment
`turnOnScreen` brings the screen back is accepted (`returnValue: true`) but not
seen. The same toast sent with the screen already on is. Screen-time limits
wait 5 seconds after the screen comes on before sending one.

`turnOffScreen` while LG's screen saver is showing does not hold: tvpower goes
from Screen Saver to Screen Off and back to Active 0.2 s later, with the screen
on. From Active it holds. Screen-time limits dismiss the screen saver with
Back first, as the screen saver tab does.

## Toasts with an icon (C1, webOS 6.5.1)

`Toast.qml` knows three `type`s. `standard`, the default, is the toast at the
bottom center, text only: its icon slot is 0 wide. `advanced` is the same
900-wide toast at the bottom with a 66 icon, and is clickable when it has an
`action`. `light` is the small toast that slides down at the top right, 50%
black, with a 36 icon, between 150 and 450 wide. The icon is `iconUrl`, a local file:
`SystemUI/Notification/Toast.qml` passes it through `Utils.applyImagePath`.
Sizes are at 1080p (`NotificationStyle.qml`). A toast stays about 5 seconds
whatever is asked.

On a B8 (webOS 4.4.3), `createToast` refuses `type: advanced` with "Message
is not parsed", with or without `iconUrl`; `light` and `standard` work, `light`
with its icon. A C2 (webOS 9.2.2) shows all three.

## Silencing or restyling LG's notifications (C2, webOS 9.2.2)

Neither is worth building on what LG offers. Tried on an OLED42C24LA.

- **`notification/disable` is not a switch for LG's messages.** It stops
  toasts, alerts (the dialogs with buttons, warnings among them), PIN prompts
  and input dialogs together. There is no way to name one kind.
- **`exceptions` lists who may still send,** by caller. A toast from a listed
  caller was shown and one from another was refused. LG sends its own from
  many services, so a list would have to name every one worth keeping, and one
  that is missed is lost with nothing said.
- **Switched off with `exceptions`, it can stay off.** `enable` was then refused
  to any other caller ("Caller does not exist in the exceptions list."), and
  `luna-send` is another caller each time, its name ending in its process id. A
  second list is refused with "exceptions already set". It had not worn off
  after 130 seconds, whatever `DisableThreasholdTimer: 120` in
  `/usr/palm/notificationmgr/config.json` is for. The state is in
  `/tmp/notificationmgr/status.json`, which a restart of the TV clears; killing
  `notificationmgr` and removing the file did too.
- **Switched off without `exceptions`, any caller can undo it.** That is what
  Glasshouse does for 4 seconds after the Alexa button.
- **The look is read once.** The colours, corners and sizes are in
  `SystemUI/Notification/NotificationStyle.qml`. With a changed copy
  bind-mounted over it, a new toast still had LG's colours: the compositor had
  the file loaded. A theme would need the compositor restarted at every start
  of the TV, which closes what is on screen.

What Glasshouse sends itself, such as messages from Home Assistant, it could
draw in a window of its own instead of as a toast.

## The logo at switch-off (C2, webOS 9.2.2)

- With `other.lgLogoDisplay` `on`, tvpowerd goes through a step of its own
  before standby, `request power off logo`, and asks clients registered with
  `power2/registerPowerOffLogoRequest`. The compositor is one: it launches
  `com.webos.app.masterbrand`, a system UI drawn by
  `/usr/lib/qml/MasterBrand/MasterBrand.qml`, and passes on its answer
  (`responseOffLogoRequest(true)`) with `power2/responsePowerOffLogoRequest`.
- **tvpowerd waits about 3 seconds.** LG's logo takes 3.5 s and was cut off at
  3.1. From the request to `active standby`: 3.3 s with LG's logo, 0.2 s with
  the setting `off`, and 1.2 s with a drawing that answers after 0.9 s.
- **The compositor keeps the file it has loaded.** A drawing bind-mounted over
  it after LG's logo had shown once was not used until the TV restarted.
  Mounted before the first switch-off, it was.
- The file's path comes from configd (`com.webos.surfacemanager.systemUIManager`,
  `appinfo`). Changing it there was not tried: configd keeps the whole list
  through restarts and updates, LG's quick settings among it.
- An OLED65B8SLC (webOS 4.4.3) has no `MasterBrand`, no `lgLogoDisplay` and no
  such step: it goes dark at once.

## Switching off (C5, webOS 10.3.1)

`power/powerOff` with reason `remoteKey` switched the TV off, going Active,
Active Standby 3.3 s after the request, then Power Off 5.7 s later, but its
answer was taken as a failure: a second `powerOff` with reason `localKey` got
"com.webos.service.tvpower/power is busy". From Power Off, switching on with
the remote booted the TV from scratch (uptime 42 s), so the server started
again.

## The Magic Remote's battery (C4, webOS 10.3.1)

`/mnt/lg/cmn_data/mrcu/mrcu1.info` is written when the remote pairs and not
after: on a C4 its time and `Paired Time` were the same, a day old. Its
`Battery = 52(M) 35(L)` is not the charge. `/usr/sbin/lginput2`, which writes
it, logs the same pair as `Battery threshold : Mid %d, Low %d`, and an MR24 on
a C4, the remote on a C5 and the remotes in the test fixtures all read 52.
`mrcu1.scd` has `BA 35`, the Low threshold.

Swapping the batteries left `mrcu1.info` unchanged. The remote's reconnect
went out from `com.webos.service.mrcu` as `getConnectionStatus` replies, with
no battery in them, and the binary `.dcd` file beside it was rewritten. Nothing
else showed a level: `/sys/class/power_supply` is empty, the system log has
only button presses, and `getDiagnosisItem` stays empty. `getDeviceInfo`
answers "Invalid Parameter" to `{}`, `deviceId` 0 and 1, and `deviceType`
`mrcu`, `MRCU` and 0.

The remote has the standard Battery Service, and `com.webos.service.bluetooth2`
reads it. The remote is in `device/getStatus` (name `LGE MR24`, type `ble`), but
`gatt/getServices` answers "Device is not connected to profile" until
`gatt/connect` is called with its address, which returns a `clientId`. After
`gatt/discoverServices`, the remote lists `180f` among its services, and
`gatt/readCharacteristicValue` with that `clientId`, service
`0000180f-0000-1000-8000-00805f9b34fb` and characteristic
`00002a19-0000-1000-8000-00805f9b34fb` returned `"bytes": [61]` with old
batteries in it. The call takes no `address`. The characteristic also has
notify. `gatt/disconnect` with the `clientId` ended it, and the remote worked
after each of the two connections. How often this can be done
without disturbing lginput2's own connection, and whether webOS 9 and earlier
have these calls, is not yet known.

On a B8 (4.4.3) and a C2 (9.2.2), `getConnectionStatus` asked once answers
`isBleRemocon: false` even with the Magic Remote connected. Subscribed, the
update sent as the remote wakes has `connected: true, isBleRemocon: true`, and
the one as it sleeps keeps `isBleRemocon: true`.

On the B8, `getDeviceInfo` with `deviceName` `MagicRemote_1` answers
`batteryLevel` 49, and 63 once other batteries were put in: the charge, not a
threshold. Its `mrcu1.info` (in `/mnt/lg/cmn_data/btsvc`) has no battery line.
Its `gatt/connect` answers `appId` and no `clientId`. The C2 answers
`batteryLevel` `"-"`.

A user's webOS 5 TV, on v0.97.0, the first release whose read reached
`gatt/connect`, had a remote with no pointer and some buttons ignored after the
TV woke from standby, until a reboot. Not yet confirmed from its log; the read
over Bluetooth is held to webOS 9 and 10 meanwhile.

On the B8, lginput2 once started a diagnostic capture, a
`/tmp/var/log/<date>_MRCU.log` with columns for motion, RSSI, voltage,
temperature and gyro, beside a `ManualDevice-<remote MAC>-rawInput.dsf`. A new
`mrcu_LS2` thread started with it and used a whole core until the TV was
rebooted, through a night in standby. lginput2's luna methods include
`enableLoggingMotion`, `getSensorData` and `enablePrintRfStatus`, none of which
Glasshouse calls; `getConnectionStatus` and `getDeviceInfo` left it at 0%.

## Magic Remote input and firmware (webOS 10.3.1)

An MR24N and an MR25GA (`AKB76046605`) were tested on the same TV running
firmware 33.31.69.

### Pairing and button reports

LG documents a limit of one paired Magic Remote per TV.
[LG's pairing guide](https://www.lg.com/in/support/product-support/troubleshoot/help-library/cs-CT20150070-1429188161269/)
With the MR25GA paired, the MR24N sent **Down** as keycode `108` through
the generic IR device `LGE RCU` (`event0`). The IR events carry neither
the model nor the firmware version.

After 60 s idle, the paired MR25GA's Bluetooth link was down. A **Down** press
with the remote lying flat brought the link back. The HCI log showed the key
report 110 ms later, before the pointer appeared. That press and a second
after shaking both reached `LGE M-RCU - Builtin [0]` (`event2`).

With each remote paired in turn, the Bluetooth button bytes arrived on ATT
handle `0x0022` for the MR24N and `0x0034` for the MR25GA:

| Button | MR24N bytes → evdev | MR25GA bytes → evdev |
| --- | --- | --- |
| Mic / AI | `80 8b 00` → `428` | `80 8b 00` → `428` |
| Alexa | `80 0c 00` → `1086` | `80 8b 00` → `428` |

The MR25GA's AI and Alexa buttons also both logged as `KEY_VOICE` in
`lginput2` and `Key_webOS_Voice` in the compositor, including after re-pairing.
Glasshouse therefore runs the Microphone assignment for both. The
[webOS 11.2.0 trace](#native-key-filters-c5-webos-1120) recorded
`KEY_ALEXAVOICE` on another MR25GA whose part number and remote firmware are
unknown. LG sells multiple MR25GA part numbers. The cause of the difference
remains open.
[LG's AKB76046605 listing](https://www.lg.com/mx/accesorios/televisores/control-remoto/akb76046605/)
· [LG's AKB76046602 listing](https://www.lg.com/ca_en/care-accessories/tvs/remote-controller/akb76046602/)

The tested `AKB76046605` has **MOVIES** in the Sling TV button position.
The [MR25GA in the remote catalogue](remotes.md#mr25ga) sent `IR_KEY_RAKUTENTV`
from that position.

On the same TV, **Right** on either unpaired remote reached `LGE RCU` as
keycode `106`. Two presses each of **Mic** and **Alexa** on the unpaired
MR24N produced no key events on the remote input devices. The same held for
**AI**, **Alexa** and **?** on the unpaired MR25GA. With the MR25GA paired,
**?** reached `event2` as `1124`. Covering the IR emitter stopped **Right**
from the unpaired MR24N. With the same cover in place on the paired MR25GA,
**AI** and **Alexa** still reached `event2` as `428`.

### Pointer movement with Wheel (OK) held

Both remotes sent the same Wheel (OK) marker, `0x8044`. The MR24N kept flag
`1` while held. In one trace, all 364 reports went to MotionEngine and webOS
emitted 466 X/Y events on `event2`. The MR25GA switched to flag `2`. Its
reports still contained changing sensor bytes, but `lginput2` decoded 359
reports as button-only and forwarded zero motion samples. X/Y events resumed
on release when the flag returned to `1`.

`com.webos.service.mrcu/cursor/setSlideMode` accepted `all` and passed
suppression mode `0` to MotionEngine. The cursor still froze during the hold
because `interpret_ble_motion_packet` selects the button-only path before
MotionEngine receives any samples. The decoder is native ARM code in
`/usr/sbin/lginput2` on the read-only `/usr` overlay. The binary calls it
directly, so `LD_PRELOAD` cannot intercept that call by symbol name.

### Firmware selection and comparison

Both remotes reported `23.51(H).02.1.0.192.7.1.0.62.1` while connected over
Bluetooth. The MR25GA's live `getDeviceInfo` showed an all-zero `fwVer`
while idle, then the saved version after waking. The live reply formats the
revision `02` as `2`.

The `lginput2` executable code and `.rodata` matched between the extracted
33.31.68 firmware and the installed 33.31.69 firmware. The newer 43.21.96
(webOS 11.2.0) binary retains the flag `1` motion and flag `2` button-only
paths. In both extracted builds, `F9 01` activates motion reporting. The
inspected pairing and setup paths request firmware and calibration data.
The effect of sending `F9 01` during an OK hold remains untested.

Firmware builds 33.31.69 and 33.31.68 shipped the same 28 MR25-family images
under `/usr/share/mrcu`. Build 43.21.96 kept 27 and replaced
`rtl8762ekAPP_mr25_24.209.03.bin` with revision `24.209.02`. `lginput2`
selects a family using the reported version bytes. The tested MR25GA's
`23.51(H).02` gives major `23` and zone `81` (`0x51`), so its lookup prefix
is `rtl8762ekAPP_mr24_23.81.`. Neither 33.31.69 nor 43.21.96 has a matching
image.
The normal Bluetooth updater checks battery level and requires a strictly
higher revision within the same family, so a remote already on `24.209.03`
would skip the bundled `24.209.02`.

## The ?, 123 and Home Hub buttons in the key filters (C5, webOS 10.3.0)

On an OLED48C56LB (webOS 10.3.0) with an MR25GA, LG's `appLaunch.js` in
`/usr/lib/qt5/qml/KeyFilters/` names the ? button as `WebOS.Key_webOS_Multikey`: a press calls
`launchAccessibility`, and a 2 s hold, timed by `longPressTimer`, `launchAccessibilityOverlay`,
unless `settingsService.disableAccessibilityLaunch`. The key reaches Linux as code 1124,
`IR_KEY_MULTIKEY`. The Home Hub button (`IR_KEY_INPUT_HUB`, Linux code 1023) reaches the filters
as `Qt.Key_Video` (`0x010000f3` in `/usr/share/X11/xkb/keycodes/lg`): `appLaunch.js` launches
`inputHubAction.appId` with the last input (`applicationManager.checkLaunch`), passing the key on
where that app is already full screen, or, where `inputHubAction.action` is `showInputPicker`,
shows `com.webos.app.quickinputpicker`.

The 123 button reaches the filters as `WebOS.Key_webOS_ScreenRemote` (Qt `0x01200032`; Linux
code 994, `IR_KEY_SCREEN_REMOTE`). `appLaunch.js` sends it on to YouTube's window, leaves it to a
foreground app whose info has `handleScreenRemoteKey` (the web browser shows its own menu) and to
the screen saver, opens `com.webos.app.multiviewsettings` in multi-view, and otherwise asks
`systemUIManager/launch` for `com.webos.app.screenremote`: LG's on-screen remote, here a list of
the user manual, Sport, Quick Help and the four colour keys. That id is not an app
(`getAppInfo` refuses it); `systemUi.js` closes it as `screenRemoteView`. Held, the button
toggles audio description, `AD/SAP` printed under it.

## Buttons a Magic Remote times itself (MR22N on a C2, webOS 9.2.2)

`lginput2` logs each press as `NL_BUTTON_CLICK` with a `button_type`. For some
buttons a hold is a key of its own, sent once the remote has been held long
enough, with no event of the button's own key before or after:

| Button | Pressed | Held |
| --- | --- | --- |
| Guide | `KEY_GUIDE` | `KEY_LIST`: opened `com.webos.app.livemenu` |
| Settings | `KEY_SETTINGS` | `KEY_ADVANCE_SETTING`: opened `com.palm.app.settings` |

`KEY_ADVANCE_SETTING` is `Qt.Key_Option` (1030, Linux 1022) in the xkb table,
and LG's `appLaunch.js` opens `livemenu` for `Key_webOS_ProgramList` (795,
Linux 787). A press written to `LGE RCU` and kept down does not show this, as
it skips the remote. `lginput2` names a table of long keys that varies by
country (Guide in Europe, Green and Yellow in Japan), but
`com.webos.service.mrcu/getLongpressKeyInfo` answered "No Info". Input was not
tried: `KEY_INPUTHUB` (`Qt.Key_Video`) is in the same list of names.

An MR21N on a C1 (webOS 6.5.3), whose button has List printed on it and Guide in
grey beside it, sends `KEY_LIST` pressed and `KEY_GUIDE` held. Its Input, held,
sends only `KEY_INPUTHUB`, the Home Hub key, though it has no such button, and its
Settings only `KEY_ADVANCE_SETTING`.

## Which Magic Remote model the TV knows (C5, webOS 10.3.0)

On an OLED48C56LB (webOS 10.3.0, firmware 33.30.80) with an MR25GA, by its label, the remote's
model is in every place that keeps its Bluetooth name: `bluetooth2/device/getStatus` lists it as
`LGE MR25GA` (`typeOfDevice` `ble`), `mrcu1.info` has `Name = LGE MR25GA` with `fwVer`, the
first line of `mrcu_info` beside it is `LGE MR25GA`, `pairing_history` there logs
`MR25GA <firmware> PAIR_OK(KEY_OK)` among other Bluetooth devices' events, and lginput2's
`NL_BUTTON_CLICK` lines in `/var/log/messages` carry `"remote_type":"LGE MR25GA"`. The input
devices carry no model: `LGE M-RCU - Builtin [0]` to `[2]`, vendor and product 0.
`mrcu/getDeviceInfo` with `MagicRemote_1` gives the slot, the address and, while the remote is
awake, its firmware, but no name. The name is the remote's own; nothing checks it against the
hardware.

## MR25GA battery (C5, webOS 11.2)

OLED77C5PUA.DUSQLJR, firmware 43.21.31, read on 3 November 2026:
`getDeviceInfo` with `deviceName: "MagicRemote_1"` returned `batteryLevel: "-"`
and a zero address while asleep, then `batteryLevel: "MID"` and the paired
address while awake. `lowStrength: false` is signal strength, not charge, and
the pairing file's `52(M) 35(L)` is the remote model's thresholds.

On the awake LGE MR25GA, bluetooth2 `gatt/connect` returned a `clientId`.
After `gatt/discoverServices`, `gatt/getServices` listed service `180f` with
characteristic `2a19` (`read: true, notify: true`), and
`gatt/readCharacteristicValue` with that `clientId` returned `bytes: [46]`
(and `[42]` on a later read). After `gatt/disconnect`, `gatt/getStatus`
reported `connected: false` and `discoveringServices: false`, while LG's
remote service still reported `connected: true`.

On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96) with an LGE MR24N
(firmware `23.52(H).04.1.0.192.7.1.0.62.1`), read on 25 December 2026:
`getDeviceInfo` answered `batteryLevel: "HIGH"` while awake, and GATT `180f` /
`2a19` returned `bytes: [63]`, followed by `gatt/disconnect` (`returnValue:
true`) and `gatt/getStatus` `connected: false`. Across repeated reads and
standby/wake cycles (both manual and via Glasshouse's `remotebattery`), the
pointer and all buttons kept working normally, so webOS 11 now reads the exact
percentage over GATT and falls back to `getDeviceInfo`'s coarse step if GATT
fails.

## No firewall in the kernel (50QNED80A6A, webOS 10)

A 50QNED80A6A on firmware 33.31.61 (LG's webOS 25, kernel 5.4.268, rooted
with Dangbro) has `iptables` 1.8.7 (legacy) but no packet filtering in its
kernel: `iptables` fails with `can't initialize iptables table 'filter'` after
`modprobe` finds no `ip_tables` module, `/proc/net/ip_tables_names` and
`/proc/net/netfilter` do not exist, and there is no `nft`. Developer Mode's
debugger on port 9998 stays reachable from the network (#699).

`/etc/systemd/system/scripts/webapp-mgr.sh` exports `ENABLE_INSPECTOR=1` and
starts WebAppMgr with `--remote-debugging-port=9998` whatever the mode (its
comment says "if in developer mode", but nothing tests for it). With Developer
Mode on (`/var/luna/preferences/devmode_enabled` is a directory), both a C2
(webOS 9.2.2) and the second TV in #699 listen on `0.0.0.0:9998`. An earlier
note here that a C2 did not listen on 9998 was mistaken. LG's browser engine,
`/usr/lib/libcbe.so`, names `remote-debugging-port` but no
`remote-debugging-address`, so the debugger cannot be bound to loopback by a
switch: without a firewall, only leaving out the port switch, which needs
WebAppMgr restarted, or turning Developer Mode off closes it.

A 50NANO753PR on firmware 03.53.45 (webOS 6.5.3, kernel 4.4.84) has no
`ip_tables` either, and no `tcpdump` or `strace`.

## Identifying web app processes (OLED65B8SLC, webOS 4.4.3 and OLED42C24LA, webOS 9.2.2)

On both TVs, `com.webos.applicationManager/running` returned a
`webprocessid` matching the Linux PID of each running web app's
`WebAppMgr --type=renderer`, including preloaded bars. On the B8,
Glasshouse Home still had a renderer while HDMI 2 was in front.
On the C2 the shared browser's command line included the LG browser's
app directory even when that app was absent from the running list.
Neither the browser nor `surface-manager` had an individual app owner.

## Preloaded apps closed for memory (OLED65B8SLC, webOS 4.4.3)

- `/etc/palm/memorymanager-conf.json` gives each kind of app a priority.
  Preloaded ones (`UNIT_TYPE_PRELOAD`) have the lowest, 0; a running app has 2
  and the one in front 9. An app started with `"preload": "full"` is closed
  first when memory is short.
- With a QML screen saver over Glasshouse's IPTV app, the TV closed the four
  preloaded bars 2 to 4 s after each load. Loaded again 0.3 to 1.2 s after each
  close, they were loaded 194 times under screen savers in one day's log, up to
  44 times in a minute, without one of them being shown. LG's Settings and
  input list opened over and over did the same, 81 times.
- It does not happen under every screen saver. It was brought on by filling
  `/tmp`, which is in memory: with `MemAvailable` down to about 140 MB all four
  bars were closed within seconds, and with more filled so were LG's own
  `livetv`, `livemenu` and `hdmi1` to `hdmi4`, which LG starts again when an
  input is opened. `MemAvailable` then rose from 229 to over 500 MB.

## Closing LG's input apps in the background (OLED65B8SLC, webOS 4.4.3)

- `livetv` and `hdmi1` to `hdmi4` are each a `com.webos.app.inputcommon`
  process of about 45 MB. None is in LG's lists of apps to load at start, but
  each stays loaded after it is first opened.
- With Glasshouse's IPTV app in front and all five loaded, `MemAvailable` was
  176 MB. Closing `hdmi1`, `hdmi3` and `hdmi4` with `closeByAppId` brought it to
  364 MB, and the other two to 452 MB.
- None came back by itself. Opened again, each window showed 0.3 to 0.5 s after
  the launch, against 0.02 to 0.03 s for one still loaded. HDMI 2 was closed and
  opened three times.
- A satellite channel played through `utp.broadcast` in a page with `livetv` closed.
- **On an OLED42C24LA (webOS 9.2.2) it does not last.** `getPreloadPolicy` there
  lists `livetv` and `hdmi1` to `hdmi4` as `periodic`, and the preload manager
  launched `hdmi1`, `hdmi2` and `hdmi3` again 6, 14 and 23 s after they were
  closed. The B8's list names none of them.

## Memory set aside for video (OLED65B8SLC and OLED42C24LA)

The kernel command line's `hma=` regions, for video and graphics, add up to
1180 MB on the B8 (webOS 4.4.3) and 668 MB on the C2 (webOS 9.2.2), of about
2000 MB on each. The B8 had 833 MB of it in use (`CmaDeviceAlloc`) with an app
in front, and the C2 236 MB in standby. A B8 therefore reports far more memory
in use than a C2 with the same apps loaded.

## App jails and DNS (50NANO753PR, webOS 6.5.3)

Native apps run in a jail, `/var/palm/jail/<id>`, made by `/usr/bin/jailer`
from `/etc/jail_*.conf`. YouTube (`youtube.leanback.v4`, Cobalt, `"type":
"native"`, `"privilegedJail": true`) runs in one. `/var/palm/jail` also held
jails for Netflix, Amazon, the web browser, Jellyfin's service, LG's voice and
ThinQ adapters, and `wap`.

- **A chroot, not a container.** YouTube's process has the jail as its root
  (`/proc/<pid>/root`) and the same mount, network and UTS namespaces as PID 1,
  so a mount made on the TV under the jail is what the app sees, and it reaches
  connmand's relay at `127.0.0.1:53`.
- **resolv.conf and hosts are copies.** The jail's `etc/resolv.conf` and
  `etc/hosts` are plain files. `jail_native_builtin.conf` names
  `copy /etc/hosts`; nothing there names `resolv.conf`, yet it is copied too.
  Both are written each time the jailer resets the jail, which touches
  `jail-reset.6.5.3-47` in it: at every launch, including the preload
  manager's own relaunches in the background after the app was killed. The
  jail's other directories persist between launches.
- **The hosts copy can predate the ad blocker.** After a reboot, YouTube's jail
  was reset at 21:47:58 and Glasshouse mounted its table over `/etc/hosts` at
  21:48:17, so YouTube had LG's 237-byte file until its next launch, which
  copied the 5617-byte table.
- **Cobalt uses the jail's resolver.** Its binary calls `getaddrinfo` (glibc
  2.28 in the jail) and holds no DNS-over-HTTPS or fixed resolver names. With
  the jail's `resolv.conf` naming a logging relay on `127.0.0.53`, YouTube
  sent it `www.youtube.com`, `www.gstatic.com`, `i.ytimg.com`,
  `redirector.googlevideo.com` and others, and played normally.
- **Only a write after the copy holds.** A writable bind mount over the jail's
  `resolv.conf` stays mounted, but the next launch copies the TV's file through
  it. A read-only one makes the copy fail: YouTube did not start, its
  `jail-reset` marker was gone, and a launch sent after the mount came off was
  not logged by sam; the next one, 2 minutes 47 seconds after the failed
  launch, started it normally. Writing the file again right after the copy worked: the copy
  came 1.5 s before YouTube's first lookup. Rewriting it while YouTube ran
  brought no lookups to the new server in 70 s, so a running app is not
  counted on to read it again.
- **An app can open before the server.** In one boot, Glasshouse's boot hook
  ran 34 s in, YouTube was opened from Home at 36 s (its jail reset then), and
  the server was listening at 48 s. That YouTube kept the TV's DNS until it
  left the screen 7 minutes later and a new YouTube process started.
- **Web apps share the browser's DNS environment.** WebAppMgr's browser
  runs outside the per-app jails. Individual renderers have their own PIDs.

The compositor (surface-manager) runs every remote key through a chain of
JavaScript filters named in the configd key
`com.webos.surfacemanager.keyFilters`: `{ file, handler }` pairs, LG's from
`/usr/lib/qt5/qml/KeyFilters/` (`appLaunch.js`, `systemUi.js` and others; 12
entries on a B8, 18 on a C2). Each handler returns `KeyPolicy.NextPolicy` to
hand the key on, `Accepted` to consume it, or `NotAccepted` to pass it to the
app in front. Remote Keys puts its own filter first.

- **Rebuilt on a change.** Writing a new value to the key makes the compositor
  load its filters again at once. configd does not report a value written
  unchanged, so a filter file changed in place needs the entry taken out and
  put back.
- **Read at boot.** configd keeps the value, and the compositor loads the chain
  before Glasshouse starts: after a reboot, a key mapped there opened its app
  35 s (C2) and 40 s (B8) in, with the server not yet running.
- **A missing file is skipped.** With the first entry naming a deleted file,
  after a reboot the next filters still ran: the TV key opened Live TV through
  LG's filter on both TVs.
- **Keys sent over the network go through it.**
  `com.webos.service.networkinput/test/sendKeyCode` with a Linux key code (the
  `IR_KEY_*` value in `/usr/share/X11/xkb/keycodes/lg` less 8: Blue 401, TV 377)
  reached a mapped key's filter like the remote's own press.
  Without a source check, a paired SSAP WebSocket controller's input socket
  also triggered a Blue screenshot mapping with `type:button` / `name:BLUE`,
  producing a complete 960×540 PNG without calling a capture API.
- **LG's filters can check the input source.** The inspected compositor passes
  a fourth `deviceId` argument. LG's `preProcess.js` calls
  `global.getDeviceType(deviceId)` and permits long-press handling only for
  `RCU` and `MRCU`, rejecting device ID `-1`. IR Blue presses reported `RCU`
  (device ID `1`); Magic Remote presses reported `MRCU` (device ID `2`). Each
  of two IR and two Magic Remote Blue presses produced a complete 960×540 PNG
  through the deployed filter. Four paired WebSocket presses (empty device
  type, device ID `10`) reached the TV's button listener but produced no
  screenshots. Device IDs are observations, not constants to match. Older
  compositor versions remain untested.
- **Evdev distinguishes the three Blue inputs on webOS 10.** Two presses each
  from the IR remote, Magic Remote and a paired WebSocket controller all sent
  code `401`. The devices were `LGE RCU`, `LGE M-RCU - Builtin [0]` and
  `Smart Remote RCU Input`, respectively. All three appeared under the virtual
  input tree in sysfs. The paired controller's events appeared only on its own
  device.
- **`sendKeyCode` refuses the streaming buttons.** On an OLED65B8SLC (webOS
  4.4.3) it answered `errorCode -1000, "invalid key"` for 1037 (Netflix),
  whether the button was set or not. The same code written to `LGE RCU` (a
  press, a sync, a release 60 ms later) went through the filters, and with
  Netflix left to LG opened its page. Written to `Smart Remote RCU Input` it
  did nothing. `LGE RCU` there and on an OLED42C24LA (webOS 9.2.2) declares
  every code in LG's key table (`/sys/class/input/event1/device/capabilities/key`)
  but `IR_VIRKEY_TEXTHOLD`.
- **A filter's timer can launch an app on webOS 4.** On the same B8 a
  `genericTimer` callback set from a key handler reached `applicationManager`
  and opened an input while the key was still down.
- **The second 4K capture sampled a later frame.** On webOS 10.3.1, two
  `executeOneShot` requests for 3840×2160 `DISPLAY` PNGs started 53 ms apart.
  The clock drawn on the second captured frame was 96 ms later than the first
  request's successful reply. Both PNGs were complete.
- **A filter can send keys over the network.** On a C3 (webOS 10.2.2) the
  filter's own `lunaCall.send` to `networkinput/test/sendKeyCode` with play
  207, pause 119, stop 128, rewind 168, fast forward 208, volume up 115, volume
  down 114 and mute 113 acted as the remote's keys. A play/pause toggle that
  first asked `com.webos.service.acb/getForegroundAppInfo` (then
  `com.webos.media`'s) and sent pause or play did nothing.
- **A mapped microphone button can switch the TV off.** Power off in Remote
  keys was tested with the microphone button on an OLED65C43LA, webOS 10.3.1,
  firmware 33.31.61. The filter requests standby through tvpower on release.
- **A rebuild re-runs LG's `init()`s.** In Game mode each write of the key
  opened the Game Dashboard (`NL_GAMEDASHBOARD_ENTERED`,
  `"entered_by":"HotKey"` in `/var/log/messages`) on the C2. Launching an app
  the same way does not.
- **Filters can subscribe over luna.** LG's use the global `lunaCall.subscribe(
  service, method, payload, callback, true)`. A filter subscribed to
  `com.webos.service.config/getConfigs` gets a changed value about 0.1 s after
  `setConfigs`, on the B8 and the C2, so its behaviour can change with no
  rebuild.
- **The voice assistants' buttons are ordinary hotkeys.** On a C2 (webOS 9.2.2)
  `appLaunch.js` handles `Key_webOS_ALEXA` (IR 1094) and
  `Key_webOS_GoogleVoice` (IR 1125) like the streaming buttons, launching the
  assistant's app on a press, while the microphone button
  (`Key_webOS_Voice`, RF 436) goes to voice control. The same file names about
  20 regional streaming buttons (Hotstar, Stan, Wavve, U-Next, TVer and others).
  A 55QNED70A (webOS 10.3.1, Brazil) names the same set, among them
  `Key_webOS_Globoplay`, which opens `globoplaywebos` and is on Brazilian
  remotes. An OLED77B46LA (webOS 10.3.2, United Arab Emirates) names
  `Key_webOS_Shahid` (IR 1092, Qt 18874462), which opens `net.mbc.shahid-lgapp`
  and is on Middle East remotes (#1348).
  On a CX (webOS 5.5), the microphone button set to an app through the filter
  opened it on a press and on a hold alike, and set back to LG's own it started
  voice control again (#1034).
- **Red and Green pass straight through on webOS 4.** On a B8 (webOS 4.4.3),
  `/usr/lib/qt5/qml/KeyFilters/` matches `WebOS.Key_webOS_Yellow`
  (`appLaunch.js`, a 5 s hold calling `global.launchAGP`) and
  `WebOS.Key_webOS_Blue` (`systemUi.js`, `magnifier.blueReleased()`), while
  `WebOS.Key_webOS_Red` and `WebOS.Key_webOS_Green` have no filter case and
  reach the foreground app directly, though `libwebosglobalplugin.so` and
  `/usr/share/X11/xkb/keycodes/lg` (`IR_KEY_RED`..`IR_KEY_BLUE`, 406–409)
  define all four.
- **Filters get the compositor's timers.** `StarfishKeyFilter.qml` hands every
  filter `genericTimer` (`set(ms, callback)`, `cancel`, `isRunning`), as LG's
  `appLaunch.js` uses it. On a change to the key it cancels every
  `genericTimer`, destroys the filters and loads them again, running each
  `init()`. On a G3 (webOS 9.2.2), a 90 s timer set in Glasshouse's `init()`
  ended its hold on Home: with `starting` set and nothing mounted, Home 5 s
  and 30 s after a reload showed the toast and stayed where it was, and 96 s
  after it opened LG's Home. `Date.now()` cannot time this: the system log starts at
  2023-01-01 and jumps when the TV sets its clock.
- **Home sent over the network does nothing.** On the G3, `sendKeyCode` with
  773 (`IR_KEY_HOME` 781 less 8) neither opened Home nor reached the hold,
  while Search (217) and Settings (139) did. Writing 773 to the remote's own
  input device (`LGE RCU` in `/proc/bus/input/devices`, `event0`) acted like
  the remote's Home.
- **configd takes any name and cannot forget one.** `setConfigs` stores a key
  it has never heard of (`glasshouse.remoteKeys`) in
  `/mnt/lg/cmn_data/var/preferences/configd_factory_db.json`, kept across
  reboots. There is no delete method, and setting `null` is ignored.

## The microphone and Google Assistant on the evdev device (C2, webOS 9.2.2)

Read on 28 October 2026 for #1088, with an MR22 Magic Remote. Both buttons
arrive on the remote's own input device (`LGE M-RCU - Builtin [0]`) as key
codes 428 (the microphone) and 1117 (Google Assistant), LG's xkb codes 436 and
1125 less 8, while `lginput2` logs `KEY_VOICE` and `KEY_GOOGLEVOICE`. A C9 on
webOS 4.10.2 reports 428 for the microphone too. With either set in Remote keys,
the compositor's filter keeps the press from LG and the device still delivers it.

## Typing into apps that ignore LG's input method (55UM7290PTD, webOS 4.10.2, Glasshouse 0.132.0)

The dashboard's keyboard box types through `com.webos.service.ime`
(`insertText`, `deleteCharacters`, `sendEnterKey`), which only reaches LG's own
text fields. `ime/registerRemoteKeyboard` with `{"subscribe":true}` answers at
once with `currentWidget`; on a screen with no LG field it was
`{"currentWidget":{"focus":false}}`. The answer on a focused LG field was not
read on this TV.

- **Native apps (Nuvio Legacy 2.0.8, SDL).** `networkinput/test/sendKeyCode`
  with Linux evdev codes typed letters, space and backspace into its search
  (`KEY_B` 48, `KEY_H` 35, `KEY_I` 23, `KEY_SPACE` 57, `KEY_M` 50,
  `KEY_BACKSPACE` 14). The call takes one code and no modifier, so there is no
  shift. Digits and unshifted punctuation were not tried. Nuvio treats `s`
  as a shortcut for its Saved panel even while its search has focus, so `s`
  cannot be typed this way; pressing OK on its search box opens LG's keyboard,
  where the input method types everything. Back to back, a letter was
  sometimes lost, so the keys go about 60 ms apart.
- **YouTube (`youtube.leanback.v4`), a web app.** IME, `sendKeyCode`, writes to
  the remote's evdev node and a uinput keyboard did nothing in its own
  on-screen-keyboard search. The web app debugger on 127.0.0.1:9998 lists its
  page in `/json` as type `page`, title "YouTube on TV", URL
  `https://www.youtube.com/tv?...`. Chrome DevTools Protocol over the page's
  `webSocketDebuggerUrl`, `Input.dispatchKeyEvent` with `{type: "keyDown",
  key: "a", code: "KeyA", text: "a", unmodifiedText: "a",
  windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65}` then the same as
  `keyUp`, typed "a" into the search. Sent back to back, the results matched the
  query but the box showed some letters missing; about 60 ms between keys
  keeps them. Backspace (`rawKeyDown`, code 8) deletes, and on an empty box it
  acts as Back. Chromium is 53 (WebKit 537.36), protocol
  1.1. `devtools.js` only drops port 9998 for traffic that is not on loopback,
  so this is not affected by closing the debugger to the network.

Glasshouse picks between these by the app in front; docs/IMPLEMENTATION.md has
the order.

## A refused start copy of Home (OLED65C66LB, webOS 11.0.0)

- With Glasshouse Home's copy in `/media/system/apps/usr/palm/applications/com.webos.app.home`, `sam` ran it as Home, but every launch stopped at prelaunch: `APP_LAUNCH_ERR ... "where":"handle_drm_status"`, `-302 Failed to identify a proper DRM file` (#2242).
- While it ran the copy, `sam` refused the reread: `blockSystemApp` answered "this app is not system app: com.webos.app.home". The copy's type is `web`, as Glasshouse Home's is, so a check by type alone passes. `getAppInfo` kept `folderPath` at the copy and `version` `99.0.0` after the copy was retired and the bind mount was in place, and Home still answered `-302` until the TV restarted.
- At the next start, `getAppInfo` gave `/usr/palm/applications/com.webos.app.home`, `1.0.0`, `vendor: tvweb`, and Home opened.
- A 55QNED82B (webOS 11.0.0, firmware 43.02.94) refused it the same way on Glasshouse 0.180.0 and on a 0.196.0 test build (#2310): first at 29 s, from bootd's own launch, then at every launch checked in that start. The screen stayed black until Live TV opened at about 120 s. So the setting is not offered on 11.0.0. A G4 on webOS 11.2 opens the copy.
- There the first refusal was missed: by the file times, `/var/log/messages` had rotated twice before the server read it at about 45 s, and the refusal at 68 s was acted on instead. Older lines are in `messages.*.gz`. Reading them would not have saved that start, as `sam` keeps the copy until a restart.

## Glasshouse Home opened while LG's Home closes (55QNED82B, webOS 11.0.0)

From the system log of one cold start, firmware 43.02.94, reported by rp1231 in
#2310. Times are seconds since power-on.

- LG's Home was open from a Home press. The boot hook sent it SIGTERM and
  launched `com.webos.app.home`, by then the web app, at 51.73. sam logged
  `unexpected transition`.
- LG's process went at 53.06: `Exiting loop` at 52.0, `Terminator thread:
  reached timeout!` at 52.98. sam then logged `APP_CLOSED` for
  `com.webos.app.home`, although WebAppMgr was running its page (pid 5673).
- WebAppMgr's `showWindow()` came at 53.23, and no window was mapped for it up to
  96 s. Each later launch was an `APP_RELAUNCH` that only raised the page.
- `closeByAppId` answered "app is not running", and sam's `running` list had no
  Home about three minutes in, with the page's process still there.
- "Hide LG's Home while the TV starts" failed there on 0.180.0 with
  `handle_drm_status` -302, as on a C6 (above).
- **Not tried:** whether WebAppMgr's `killApp` ends such a page on webOS 11.

## LG's Home started again behind Glasshouse Home (G3, webOS 11.2.0)

Reported in #1042 by BlueSink from an OLED77G3PUA, firmware 43.21.71. A minute
or two after the takeover stopped LG's Home, with sam already reporting
`com.webos.app.home` as `web` in the `home` category, new `flutter-client -i
com.webos.app.home` processes appeared, launched by
`com.webos.service.preloadmanager`. Home presses then logged five or six `SAM
NL_APP_LAUNCH_BEGIN` for `com.webos.app.home` (caller
`com.webos.starfish.keyfilters`) with no `LSM NL_VSC` after them, while launches
by luna-send still drew the view. Stopping LG's Home every few seconds and
`preloadmanager/setPreloadPolicy` with `{"application":{"id":"com.webos.app.home",
"isEnabled":false}}`, sent again about once a minute, kept Home opening through
reboots.

## The preload manager launching Home during playback (B4, webOS 10.3.2)

Reported in #1372 from an OLED77B46LA, with Glasshouse Home in LG's Home's
place. While Jellyfin played a 4K Dolby Vision file at 94 Mbps, with
`MemAvailable` under 200 MB, `com.webos.service.preloadmanager` launched
`com.webos.app.home` three times in 90 s (`preloadType` `periodic`,
`preloadMode` `criu`). After the third, surface-manager hid Jellyfin's window
and showed Home's, and under four minutes later Jellyfin was no longer running.
With `setPreloadPolicy` `isEnabled: false` for `com.webos.app.home` the preload
manager launched only HDMI 4 in nine minutes of the same file, and set back to
`true` it launched Home 8 s later.

## `setPreloadPolicy` holds calls without replying outside `ACTIVE` (C4, webOS 11.2.0)

In `/usr/bin/webos-preload-manager` on an OLED65C45LA (webOS 11.2.0, firmware
43.21.96), `PreloadManager` subscribes to
`luna://com.webos.service.tvpower/power2/getPowerState` with
`{"subscribe":true,"names":["preloadApp"]}` and keeps a readiness flag
(initialized to `false`). `onPowerStatusChange` sets it to `true` on `"ACTIVE"`,
replaying any queued calls, and back to `false` on `"POWER OFF"` (which
`power2/getPowerState` reports during `Active Standby`). While the flag is
`false`, `setPreloadPolicy` logs `Pending-setPreloadPolicy`, queues the
`LSMessage`, and sends no reply — so `luna-send -w 2000` times out after 2 s.
Once `"ACTIVE"`, the same call answers `{"returnValue":true}` in ~20 ms.
`/etc/systemd/system/preload-manager.service` also runs as `Type=idle` with
`Requires=surface-manager.service` and `After=surface-manager.service`, so it
starts late in boot and restarts whenever the compositor restarts, resetting
the flag and its in-memory policy until `"ACTIVE"` arrives again.

## Streaming buttons with the screen off open LG's apps (OLED48C56LB, webOS 10.3.0)

With the screen off (`tvpowerd`: `Screen Off`, from `power/turnOffScreen`) a press of
a streaming button never reaches the JavaScript key filter. About 200 to 260 ms
after the press sam logs `NL_APP_LAUNCH_BEGIN` for the button's app, with
`caller_id: com.webos.platformstarfish` and `mode: hotKey`, in the same millisecond
as `tvpowerd` moves `Screen Off` to `Active`. A launch from the filter has
`com.webos.surfacemanager` as its caller. Netflix (`netflix`), Prime Video
(`amazon`), Disney+ (`com.disney.disneyplus-prod`), LG Channels
(`com.webos.app.lgchannels`) and Rakuten TV (`ui30`) all did it, with Glasshouse
holding the key as Nothing or as Screen off; with the screen on the same keys
opened nothing. The Alexa button (`KEY_ALEXAVOICE`) only woke the screen.

The apps are the ones in the settings service's `other.mapping_info`, LG's list of
streaming buttons (35 entries on this TV, each `{ name: { app_id, launch_param,
isActive } }`; the list webOS 11's key filters read). With the `lgchannels` entry
set to `isActive: false` (the rest of the list as it was), the press of LG
Channels with the screen off woke the TV and opened nothing, and no toast window
opened; with the entry as LG has it, the same press opened LG Channels five times
out of five. LG did not write the list back while the screen was off or when it
woke.

### The TV button of a standard remote

On a 32LM637BPLA the button marked TV, beside Netflix and Prime Video, sends Linux
1116 (#1471). LG's key table on an OLED42C24LA (webOS 9.2.2) has that as 1124,
`IR_KEY_NEW`, `Key_webOS_New`. The same TV's `appLaunch.js` handles it as a streaming
button, and `other.mapping_info` has an entry for it, `new`, which opens
`com.webos.app.lgchannels` and is active. `IR_KEY_TV` (385, `Key_webOS_InputTV`) is
another button, so setting that one does not change this one. A 55UT7570PUB
(webOS 10.2.1) with an AKB76040302 behaves the same way
(rorygallagher2024/glasshouse-android#36), its code not read.

## Drawing in the compositor from a key filter (C5, webOS 10.3.0)

A JavaScript key filter is loaded by `controllers/base/StarfishKeyFilterLoader.qml`
into `StarfishKeyFilterShell.js` with `Qt.include`, and is handed only wrapper
objects (`volume`, `overlayView` and the rest hold selected properties and bound
functions, never a view). The compositor's views are still reachable by name:
`views` is a property of the `StarfishKeyFilter.qml` item, the loader is made in
that file's context, and QML name lookup walks up to it. `views.starfishVolume`
is LG's volume view (`StarfishVolumeView.qml`), made once with
`StarfishViewsRoot.qml` and only shown and hidden; its `parent` is the layer the
system UI views share. `Qt.createQmlObject(qml, views.starfishVolume.parent)`
from the filter puts an item there, drawn over apps and video like the volume
bar, with no app window or launch (no `NL_APP_LAUNCH_BEGIN` or `NL_VSC` in
`/var/log/messages`). The item outlives the filter: configd handing the
compositor a new chain destroys the loader, not what it made.

## Native key filters (C5, webOS 11.2.0)

- **No JavaScript filters.** `surface-manager` runs on Weston
  (`/usr/share/weston/weston.ini` loads `starfish-keyfilters.so`), and the
  filter chain is `com.webos.surfacemanager.keyFiltersCpp`: `{ file, handler }`
  pairs naming `/usr/lib/libpreProcess.so`, `libsystemUI.so` and
  `libappLaunch.so`. `/usr/lib/qt5/qml/KeyFilters/` does not exist, though
  `com.webos.surfacemanager.keyFilters` still names its files.
- **Streaming buttons come from `other.mapping_info`.** `handleCPHotkeys` reads
  the settings service's `other.mapping_info` (37 entries, Netflix to YouTube,
  each `{ app_id, launch_param, isActive }`) at each press; LG's server sends it,
  and `libappLaunch.so` also keeps a copy in the microcontroller's database.
  With `netflix.app_id` changed, the next Netflix press (IR 1045, written to the
  remote's input device as 1037) launched the new app, caller
  `com.webos.starfish.keyfilters`, mode `hotKey`; a real press on an MR25GA did
  the same. With `isActive: false` it launched nothing and showed a toast.
- **Some keys come from `com.webos.keyaction.*`.** `libappLaunch.so` reads
  `tvGuide`, `inputHub`, `voice`, `muteX3`, `sleep`, `aspectRatio`,
  `pictureMode` and `localEnter`, at each press. Guide (IR 370) set to
  `{ action: "launch", id }` launched that app from Home; on HDMI 2 the input
  app took the key and opened its own guide, with or without
  `fgAppIdsForByPass`. Input Hub (IR 1031) followed its value on HDMI 2 too.
  Input (IR 249) opened `com.webos.app.quickinputpicker` and Red (IR 406) did
  nothing new, whatever `inputHub` and `colorRed` held.
- **Keys sent over the network still reach them.** `sendKeyCode` with 362
  (Guide) opened `com.webos.app.livemenu`, launched by
  `com.webos.starfish.keyfilters`. Codes above the remote's own input
  devices' range (Alexa 1086, the ? button 1124, 123 994) reached nothing,
  written to any of them.
- **`lginput2` logs every press by name.** `NL_BUTTON_CLICK` in
  `/var/log/messages` gives `remote_type` and `button_type`. On an MR25GA:
  `KEY_HOMEDASHBOARD` (the house in a circle; opens
  `com.webos.app.homeconnect-overlay` through `keyaction.inputHub`),
  `KEY_MULTIKEY` (?), `KEY_GUIDE`, `KEY_VOICE` (AI), `KEY_HOME`,
  `KEY_SCREEN_REMOTE` (123), `KEY_ALEXAVOICE`, `KEY_NETFLIX`, `KEY_AMAZON`.
  The line comes as the button goes down, not up: with Screen off on the
  Netflix button, 2 presses in 6 on a C5 (webOS 11.2.0) had the screen off
  and back to Active 21 and 92 ms later, a black blink, where the screen
  went off before the button was let go and its release woke the TV (#1143).
- **The ? button is LG's custom button.** A press launches
  `other.customShortPress` (`{ id, type: "app", params }`, LG's default the
  input picker) with mode `customkey`, a hold `other.customLongPress`
  (Accessibility). A change applies at the next press. With `type: "None"` a
  press opened `com.webos.app.accessibility`.
- **AI, Home, 123 and Alexa read no value.** AI goes to
  `com.webos.service.voiceconductor` whatever `keyaction.voice` holds; Home
  launches `com.webos.app.home` from the filter; 123 stays in the compositor
  (`NL_SCREEN_REMOTE_APP_USE`); Alexa is launched by
  `amazon.alexa.adapter.plugin`.
- **The AI button goes to the voice assistant alone.** `voiceconductor` reads
  no value for it: its `voiceframework` settings name none, and
  `keyaction.voice` did not change it. Raw events are not readable: a reader
  on every `/dev/input/event*` that opened saw none of the MR25GA's presses, as
  `lginput2` holds them. `mrcu/getButtonHistory` lists presses but sends no
  updates to a subscriber, and `voiceconductor/getVoiceUiEvents` answers
  `subscribed: false`. With `voiceconductor.service` stopped, presses were
  still logged as `NL_BUTTON_CLICK` and nothing started the service again; an
  app launched from that log line was in front 0.6 to 1 s after the press,
  with nothing of LG's on screen, before and after a switch off and on.
- **The Alexa button goes to Amazon's adapter.** `libappLaunch.so` names
  `amazon.alexa.adapter.plugin` and `cb_launchAlexaHotkey`; the adapter, a
  dynamic service (`Type=dynamic`, run through `jailer`), showed "Amazon Alexa
  est en cours de chargement" 1 to 1.5 s after the press and launched
  `amazon.alexa.view` 2.5 s after it, then the terms, with `voiceconductor`
  stopped as well as running. With the view blocked by
  `blockSystemApp { id, forceBlockSystemApp: false }`, sam logged the launch
  and nothing opened; `getAppInfo` on a blocked app returns `returnValue:
  false`, a second block `errorCode` 1 "already blocked: <id>", and a release
  of an app not blocked `returnValue: true`. The adapter launched the view up
  to 13 s after a press. A C3 (webOS 11.2.0) refused the block outright,
  `errorCode` 1 "exist in listLaunchPoint: amazon.alexa.view": the view has a
  launch point there (`hidden: false`), and sam will not block an app that
  has one (#1498). A G5 (OLED65G55LW, webOS 11.2.0, firmware 43.21.96) gave
  the same answer for a hidden launch point (`hidden: true`); its sam lists
  `amazon.alexa.view` in `DefaultBlockedAppList` in `/etc/palm/sam-conf-tv.json`.
  The same block with `forceBlockSystemApp: true` returned true, `getAppInfo`
  then answered "Invalid appId", and the launch point was gone from
  `listLaunchPoints`. `releaseBlockSystemApp` brought both back, the launch
  point with `hidden: false`; `updateLaunchPoint` with `hidden: true` hid it
  again.
- **Toasts can be refused, not closed.** `notification/closeToast` with a
  toast's id returned true and the toast stayed its 5 s. After
  `notification/disable` (`exceptions` optional), `createToast` was answered
  "Toast is blocked by [<caller>]" and nothing was shown, then or after
  `enable`. A subscriber to `getToastNotification` gets each toast with its
  `sourceId`.
- **`mapping_info` is written back at each switch off and on.** At Active
  Standby, 60 ms after `NL_POWER_STATE`, and twice more on power-on, the
  settings service's subscribers got LG's entries again, from the copy kept
  for the microcontroller (`com.webos.service.lowlevelstorage`, dbid `micom`).
  configd's key actions and the custom button kept their values. Not every
  write is announced: around another switch off and on the list was written
  back nine times, five of them with no message to the subscriber, the last
  60 s after power-on.

## The Guide key's launch, native key filters (OLED48C31LA, webOS 11.2.0, firmware 44.00.92)

- **The key's value is read for `id` and `fgAppIdsForByPass` alone.** With
  `com.webos.keyaction.tvGuide` set to `com.webos.app.livetv` the key opened Live
  TV at once, with no restart of anything. Set to `com.webos.app.home` with
  `params` `{ glasshouse: "guide" }`, or to `com.webos.app.tvhotkey` with
  `params` `{ activateType: "sleep" }` (the form LG's own entries for `sleep`,
  `aspectRatio` and `muteX3` take, whose handlers do read `params`), it opened the
  app and nothing of the parameters reached it.
- **The launch passes a fixed `{}`.** In `libappLaunch.so` (388,132 bytes, 32-bit
  ARM, Thumb-2, run by `surface-manager` as `surface-manager-daemon.service`) the
  Guide branch of `handleHotkeys`, which logs "handle TVGUide", reads `action` and
  `id` from the value kept for `tvGuide` and calls the launcher with the launch
  parameters as a literal `{}`, a string 57 places share, each through a literal
  of its own.
- **An app already in front is not launched again.** The same branch asks
  `isForegroundApp` for the app it opens and ends the key if it is in front, so
  with Glasshouse Home in front the key did nothing at all.
- **Two changes make the key work.** The literal of the Guide branch pointing at
  `{"glasshouse":"guide"}` in padding at the end of `.rodata` instead of `{}`, and
  the `bne` after `isForegroundApp` a `nop`. Glasshouse Home reads the parameter
  from `PalmSystem.launchParams` at a relaunch, closes its player, and opens its
  guide. A change to the file on disk is not needed: the library is read when
  `surface-manager` starts, and a copy bind mounted over it, with the service
  restarted, was in use after, and was gone after a restart of the TV.
- **The rootfs is read only.** `/` is squashfs `ro` and `/usr` an `ro` overlay.
  `mount --bind` of a file over `/usr/lib/libappLaunch.so.1` (a link to
  `libappLaunch.so.1.0.0`) worked, and a second one over the first, while an
  `umount` of the first answered "target is busy".
- **After the restart the screen shows LG's Home first.** Glasshouse Home had the
  place again 33 to 37 s after each of two restarts of the service.

## The Guide key on another build (OLED65C35LA, webOS 11.2.0, firmware 43.21.71)

- **The same code, 0x7c8 on.** `libappLaunch.so` is 392,300 bytes here. The
  `bne` after `isForegroundApp` is at 0x2fa6e and the Guide launch's `{}`
  literal at 0x30264, both with the same bytes as on the C3. `.rodata` ends
  with 11 zero bytes, too few for `{"glasshouse":"guide"}`, so the text is put
  in the 780 zero bytes after `.eh_frame` (0x5d3c8), which the first `PT_LOAD`
  maps with the rest of its last page (r-x up to 0x5e000).
- **An input in front takes the key.** The branch logs "handle TVGUide:
  fullscreen appId, activeFocus, keyfilter, isInput" and, where the app in
  front is an input, hands the key to it: on HDMI 3 `com.webos.app.hdmi3`
  launched `com.webos.app.livemenu`, which opened LG's guide, and the key
  handler launched nothing. The `bne` on `isInput` (0x2fa2c) made a `nop`, the
  key launched Glasshouse Home's guide from HDMI as well.
- **The guide opened only with a starred channel.** Home's guide asked for by
  the key needed a channel in Home's row; with a lineup and no favourite it
  launched Home and stayed on it.
- **The first compositor of a boot crashed as it was restarted.** A
  segmentation fault in `libweston-10.so.0` (`surface-manager`, the boot's pid)
  was in `/var/log/reports/librdx` after the restart that loaded the copy; the
  compositor came back and kept running.

## The Guide key on a C2 (webOS 11.2.0, firmware 11.2.0-3704)

- **The OLED65C35LA's code, 0x13c on.** From a copy of `libappLaunch.so.1`
  an owner shared (#1615), 392,300 bytes, SHA-256 `a4ebfa7d…`. The `bne` after
  `isForegroundApp` is at 0x2fbaa, the `bne` on `isInputAppId` at 0x2fb68 and
  the Guide launch's literal at 0x303a0, read by an `add r1, pc` at 0x2fc82, all
  with the C35's bytes. `.eh_frame` ends at 0x5d538, where the first `PT_LOAD`
  ends too, and the rest of its last page is zeros, so the text goes there.
- **Not yet tried on the TV.** The four changes are the C35's, found by its
  bytes and checked by disassembly, not run.

## The Input key's launch, native key filters (OLED48C31LA, webOS 11.2.0, firmware 44.00.92)

- **The Input key reads no value.** In `libappLaunch.so` its handler
  (`IR_KEY_INPUT_HUB`, then `showInputPicker`, and `IR_FRONTKEY_INPUT_SELECT` for
  the key on the TV) launches `com.webos.app.quickinputpicker` through
  `applicationManager/launch` with a text kept in `.rodata`,
  `{"id": "com.webos.app.quickinputpicker"}`, which only two places in
  `handleHotkeys` use. Nothing in configd or `other.mapping_info` names the key.
- **One text, both launches.** The text replaced, in a copy of the library, by
  `{"id": "com.tvweb.inputbar"}` (shorter, with zeros after it) made the Input key
  open Glasshouse's input bar, with the bar's app installed and nothing else
  changed. The text is 41 bytes with its end, so an id of up to 30 characters
  fits, which takes all but two of the 30 apps and inputs a C5 offers.
- **It is the picker's id, not the key's.** With the text changed the picker also
  opens the bar from the key on the TV and wherever else LG's code opens it, so the
  change is made only while the Input key is set to the bar.

## The Home key's launch, native key filters (OLED48C31LA, webOS 11.2.0, firmware 44.00.92)

- **Settings and category do not choose the app.** `general.defaultApps.home`
  set with `applicationManager/setDefaultApp` to another app was accepted and
  read back, an app declaring `appCategory: ["home"]` was installed, and the
  Home key still opened `com.webos.app.home` each time. sam keeps the default
  apps in the system profile (`OnSystemProfileDefaultAppsChanged`), whose
  `defaultApps.categories.home` is `com.webos.app.home` in
  `/etc/webos-profile/platform/dynamic/senior_normal/profile.json`. A profile of
  its own in that folder (a copy of the folder mounted over it, with
  `debug/rescan` and `enableProfile`, which answered true) was not found by
  `getProfiles` and changed nothing.
- **The id is not in the library.** `libsystemUI.so`'s `handleHomeKeys` calls
  `launchHomeApp`, which builds `{"launchType":"homeKey","activateType":...,
  "category":"home","params":...}` and passes it to the launcher's
  `launchDefaultApp`, slot 0x5c of an object's table. No text there names
  `com.webos.app.home`, and `ls-monitor` on the public bus shows nothing of the
  call.
- **A call that launches by id sits next to it.** The function after
  `launchHomeApp` launches LG's settings for an always-on display, through slot
  0xc0 with an id (`com.palm.app.settings`, 21 characters) and parameters
  (`{"target":"LightingSettings"}`, 29) it builds from literals. With the id and
  parameters made `com.tvweb.homebar` and `{"glasshouse":"bar"}` (their lengths
  set in the code and the literals pointed at padding after `.eh_frame`) and
  `launchHomeApp` made to call it and return, the Home key opened Glasshouse
  Bar from an app, and LG's Home showed when the app closed.
- **With the home app in front the key is not launched.** `handleHomeKeys`
  compares the id of the app in front with the home app's, and where they are
  the same sends the key to that app (LG's Home scrolled to the top) and does
  not call `launchHomeApp`. The branch is a `beq.w` after a `memcmp`, 4 bytes
  that a `nop.w` makes fall through, and then the Home key from LG's Home opens
  the bar too, 57 bytes changed in all. With Glasshouse Home in front the bar's
  own check closes it unseen.
- **The compositor's restart leaves no app.** With Glasshouse Home off nothing
  opens LG's Home after it, and the screen stays black until an app is launched.

## The Home key on another build (OLED65G33LA, webOS 11.2.0, firmware 43.21.71)

- **The same code, laid out differently.** `libsystemUI.so` is 192,228 bytes
  here, SHA-256 `5deaf102…`. The function that launches LG's settings for an
  always-on display is at 0xcdc0, before `launchHomeApp` (0xd594) and not after
  it, so the call that replaces the launch, at 0xd76e, goes backwards. Its jump
  to the end of `launchHomeApp` is as long as on the C3 (0xd772 to 0xd816).
- **The rest is the C3's.** The lengths of the id and the parameters are at
  0xcdee, 0xcdf9 and 0xce26, the literals that point at the text at 0xcf0c, and
  the `beq.w` for the home app in front at 0x193d2. `.eh_frame` ends at 0x2cd60,
  where the first `PT_LOAD` ends, and the rest of its last page is zeros, so the
  text goes at 0x2cd70 and 0x2cd90. 57 bytes change, as on the C3.
- **Run in a CPU emulator.** From the changed place in `launchHomeApp` the code
  called the launcher's slot 0xc0 with `com.tvweb.homebar` and
  `{"glasshouse":"bar"}` and returned with the stack and registers as it found
  them. LG's own function, run the same way, passed `com.palm.app.settings`.
- **An OLED65C45LA has the same file.** On webOS 11.2.0, firmware 43.21.96, its
  `libsystemUI.so.1` has the same SHA-256, `libappLaunch.so.1` is the
  OLED65C35LA's (firmware 43.21.71) and `libpreProcess.so.1` the OLED48C54LA's
  (firmware 43.21.77). The same change, with the text 16 bytes further on, opened
  Glasshouse Bar there from HDMI, from LG's Apps store and from LG's Home, with a
  black screen behind it on LG's Home. Choosing Glasshouse Home again put the
  Home key back. On the same TV and firmware, `libappLaunch.so.1` (`input` for
  Glasshouse Input bar and `guide` for the IPTV guide), `libpreProcess.so.1`
  (`channel` for Ch+/Ch-), and Glasshouse Settings (via a held button) all worked
  over HDMI and inside apps.
- **Settings key in `libappLaunch.so.1` (OLED65C45LA, 43.21.96; same SHA-256 as OLED65C35LA, 43.21.71).** `handleHotkeys` routes short-press Settings (`KEY_MENU` / `0x8b`, `0x2d1da` → `0x2eb56` → `0x2f246`) to `openSettings()` (`0x1273c`), which calls `com.webos.applicationManager/launch` with the fixed 36-byte (`0x24`) literal `{"id":"com.webos.app.quicksettings"}` at `0x4cfe0`. Replacing those 36 bytes with `{"id":      "com.tvweb.settingsbar"}` redirects short-press Settings to Glasshouse Settings with no code edits, while long-press Settings (`KEY_ADVANCE_SETTING`, `0x3fe`, `tbh` at `0x2d108` → `0x2e6b0`) still launches `com.palm.app.settings` (`0x4cfa8`) directly without calling `openSettings()`.
- **The same on an OLED48C31LA (firmware 44.00.92, SHA-256 `6a409d5c...`).** The `{"id":"com.webos.app.quicksettings"}` literal is at `0x4b9b4`, used only by `openSettings()` (`0x12b2c`), and `handleHotkeys` launches `com.palm.app.settings` (`0x4b97c`) itself without calling it.
- **Compositor restart during streaming playback (#2422).** On the same
  OLED65C45LA (43.21.96), restarting `surface-manager-daemon` while a streaming
  app (`ipla`, `connectedSource: "VDEC"` in `videooutput/getStatus`) or
  Glasshouse IPTV was playing left `lgadec` reporting `audio device is not
  opened` (`lgadec_stop` / `lgadec_decoder_close`), causing GStreamer
  (`lgaudiodec` / `lxvideodec`) to abort all subsequent video playback until a
  reboot. Deferring `guidepatch` restarts whenever `videooutput/getStatus`
  reports an active `VDEC` connection avoids this alongside the existing
  `com.webos.app.livetv` check.

## The channel keys, native key filters (OLED48C54LA, webOS 11.2.0, firmware 43.21.77)

- **Volume and channel reach the key filters.** `libsystemUI.so`'s
  `handleSystemKeys` names `KEY_CHANNELUP`, `KEY_CHANNELDOWN` and calls
  `master/volumeUp` itself. Nothing in `com.webos.keyaction.*` names the channel
  keys; `com.webos.keyaction.volume` is `{ action: "ignore" }`.
- **The first filter blocks what the profile lists.** `handleKeyBlockByApp`
  (`libpreProcess.so`, first in `keyFiltersCpp`) asks
  `systemprofile/getProfiles` for `blockedKeys` once, as it loads, and accepts
  every event of a key whose code is in it, after `createToast(0x2b)`, LG's
  "This button is not available" notice. The list is empty on this TV.
- **`blockedKeys` cannot be set from outside.** `profile_generator` reads each
  JSON file in `/var/webos-profile/override/` (`[override_directory] file:`)
  and copies a value it does not know into
  `/var/webos-profile/platform/profile.json` as it is, an array included, but
  recomputes `blockedKeys`, `blockedOrgKeys` and `blockedApps` from the feature
  files in `/etc/webos-profile/platform/configuration/` (`[process] ignore
  feature : blockedKeys`), each a list of key names that `profile_keymap.json`
  turns into codes (`IR_KEY_CH_UP` 402). No feature lists the channel keys, and
  a feature named only in an override is ignored too. `debug/rescan` runs the
  generator again; `getProfiles` returns the new value within a few seconds.
- **Two 11-character names make the list Glasshouse's.** The filter's request
  `{"names":["blockedKeys"]}` (at 0x1533f) and the name it reads in the answer
  (0x152a8, only used there) both made `tvwebBlocks`, an override value, and
  the filter took 402 and 403, nothing of LG's acting on them, Live TV
  included. The toast call (`blx` at 0xb7b8) has no result anyone reads.
- **Only whitelisted log lines reach `/var/log/messages`.** PmLogDaemon passes
  the context and message id pairs in `/etc/PmLogDaemon/whitelist.txt`; even
  `PmLogCtl logkv LSM info ...` with another id is dropped, as are the filters'
  own `[KEY_HANDLER]` lines. `LSM NL_INPUT_KEYFILTER_USE` and `lginput2
  NL_NON_LIST_BUTTON_CLICK` are on it.
- **`lginput2` logs presses, not holds.** It logs each press of a channel key as
  `NL_NON_LIST_BUTTON_CLICK`, quick presses 160 ms apart included, but a key
  held for 3 s logged once and another twice. It holds the remote's
  `/dev/input/event*` devices: reading them gave nothing.
- **The filter sees every event.** Code written into the zeros after
  `.eh_frame` (0x18854 to 0x18a20, mapped executable with the segment's last
  page) and called in place of the toast logged, for a 3 s hold, a press (`ev`
  0), 61 repeats (`ev` 2) 50 ms apart from 0.5 s after it, and the release (`ev`
  1). The compositor ran on it without a restart.
- **A word past `.bss` is free and writable.** The library's `.bss` ends at
  0x1a2b4; the loader zeroes the rest of that page, which the library does not
  use. A repeat counter at 0x1a2c0 let the code log the first repeat and every
  fourth after it: a 2.5 s hold logged 11 repeats, 200 ms apart from 0.5 s.
- **The panel follows OLED Light written every 0.2 s,** read before each write
  or not, and with a key held: five steps of 10 in a second were each seen.
- **After a restart of the compositor nothing is in front** until Home is
  pressed or an app opened: the screen stayed black after one, LG's Home showed
  after another.

## Promoted stub apps (G3, webOS 9.2.2; C2, webOS 9.2)

On 18 October 2026, with a network-wide ad blocker in the house switched off,
two apps appeared within 3 s of each other: `webos.day` (LG Streaming Week)
and `com.miniclip.eightballpool` (8 Ball Pool). Both have `type: "stub"`,
`internalInstallationOnly: true`, `requiredEULA: "generalTerms"` and vendor
`lgmtv.app@lgepartner.com`, are removable, and are in
`/media/cryptofs/apps/usr/palm/applications`. Their image files were dated
14 September and 6 October, their `appinfo.json` the minute they arrived. The
notification list showed "Some apps are available for update" the same
minute. Neither name is on Glasshouse's ad-blocking list.

On 4 December 2026 at 16:45:09 UTC, during a background `rebootByOnRegular`
reboot on an OLED42C24LA (webOS 9.2, fw 23.25.55), LG pushed `com.fvp.uktv`
(`U`, `type: "stub"`, `internalInstallationOnly: true`, `removable: true`,
vendor `tech-smart@digitaluk.co.uk`) into
`/media/cryptofs/apps/usr/palm/applications/com.fvp.uktv` even though
`appUpdateMode` was `"manual"` and `contentminer.service` was inactive;
`appinstalld` downloads and installs stubs from the configured SDP server
(`GB.nextlgsdp.com` in `/var/palm/data/com.webos.appInstallService/serverInfo`,
`&stub=Y`). Calling `com.webos.appInstallService/remove` removed
`com.fvp.uktv` cleanly from both `listApps` and disk.

## LG's placeholder for YouTube (UM7290, webOS 4.10.2)

A 55UM7290PTD has `/mnt/otncabi/usr/palm/applications/youtube.leanback.v4`:
an `appinfo.json` with `type: "stub"`, version 0.0.1 and vendor `LG Electronics,
Inc.`, the placeholder for the store's YouTube. The installer's check for an
id that is already part of the TV system found it, so YouTube Foxtended
(`youtube.leanback.v4`, a Homebrew Channel app that replaces YouTube on these
TVs) was refused with "already part of the TV system". Installing it with
`com.webos.appInstallService/dev/install` works, and puts the real app under
`/media/developer/apps`, next to the placeholder. The installer now skips an
id whose folder holds only a stub.

## Home screen (webOS 10 and 11)

From layout dumps in #612 (a C2 on 10.3.1, a B4 on 10.3.2, a C4 on 11.2.0)
and others' work on webOS 10
(github.com/mareklarek/webos10-homescreen-customization and its issue 2).

- **The home app is Flutter.** Its layout is
  `/usr/palm/applications/com.webos.app.home/data/flutter_assets/assets/home.xml`,
  a vertical list of items by `id`: `margin` (spacing, with a height),
  `container` holding `globalline` (the side buttons) and `herobanner`,
  `qcardList`, `appList` and `recommendedShelf`. The files were identical on
  the two webOS 10 TVs, US and EU.
- **webOS 11 differs**: `home.xml` has two pages (`pageCount="2"
  defaultPage="1"`), page 0 holding a full-screen `mypage` item (with a new
  `home_widget_template.xml`) and page 1 holding `herobanner` (`3840x936`),
  `margin` (`60`), `qcardList` (`180`), `margin` (`72`), `appList` (`252`),
  `margin` (`72`), and `recommendedShelf` (`531`, `autoFocus="true"`). It drops
  `globalline` and `container`. The banner images are ASTC textures
  (`images/{hd,2k,4k}/bg_banner_img*.astc`, 4K header `5x4` block, `3492x900`).
  Verified on an OLED65C45LA (webOS 11.2.0, `43.21.96`): removing `qcardList`
  (+ its top margin) and `recommendedShelf` while growing `herobanner` to 1707
  and moving `autoFocus="true"` onto `appList`, dropping page 0 (`pageCount="1"
  defaultPage="0"`), blanking the two banner strings in `i18n`, replacing the
  `.astc` files with a 32-byte 5×4 solid-black ASTC block, and replacing them
  with a plain JPEG all rendered cleanly without crashes or artefacts.
- **No writable layout path.** On the 11.2.0 C4, `lib/libapp.so` names
  `home.xml`, `home_layoutShelfView.xml` and `home_wee.xml`, and the only
  `/mnt/lg/` path in it is the Gallery's AI Art folder. So unlike webOS 9 the
  layout can only be changed by mounting over the folder.
- **What works, from others on webOS 10:** taking out `qcardList` and
  `recommendedShelf`; replacing the banner image (`images/{hd,2k,4k}/bg_banner_img.png`)
  and its text (in `i18n`, a symlink to `/mnt/lg/wee/ui_l10n/...`); shrinking
  `globalline` to 0 by 0, placed after `herobanner`. Taking `globalline` out
  left the screen black. Icon size is in `libapp.so` and the clock item works
  only in the senior layout.
- **The home app runs as `flutter-client`.** On a C2 (webOS 10.3.1) its
  command line is `/usr/bin/flutter-client -i com.webos.app.home`, so
  `pidof com.webos.app.home` finds nothing. Other Flutter apps run as
  `flutter-client` too; the `-i` argument names the app. Killed with SIGTERM,
  the TV started it again with the changed layout.
- **Rows are stacked from their heights.** With `qcardList` and
  `recommendedShelf` only taken out, the apps row sat in the middle of the
  screen on a C2 (webOS 10). mareklarek's layout keeps it at the bottom by
  growing `container` and `herobanner` to 1803 (from 900), so the removed
  height has to go to the banner.
- **An overlay mount is enough.** The kernel has overlayfs: LG's folder as
  `lowerdir` and a small folder with the changed files as `upperdir` applied
  in 0.08 s on a G5 (10.3.1), against 0.54 s for copying the whole folder
  (28.7 MB, 525 files) and bind-mounting the copy. Restarting the home app
  (killing it) reads the new layout; no black picture was reported from it.
  Mounted from a webosbrew `init.d` hook, the home app was running with the
  changed layout about 29 s after power-on.

## The apps' recommendations (50QNED87T6B, webOS 10.2.2)

- **The cards come from the apps, not LG's servers.** Netflix, Prime Video,
  Disney+, HBO Max and YouTube each give the application manager a list of
  titles. `luna://com.webos.service.applicationmanager/getAllContents` with
  `{}` answers with all of them, read on the TV: `allContents`, one entry per
  launch point (`netflix_default`), each with `contents`. A `type: 'title'`
  entry heads each list and is empty; the cards are `type: 'content'` with
  `titleText`, `category` (Netflix: "Continue watching for …", "Top picks
  for you today"), `image.url` (480 x 270, on the app's own servers) and
  `onClick: { targetAppId, contentId, launchParam }`. 70 cards across the five
  apps on this TV; the browser's list was empty.
- **LG's Home reads them as its `NowStreamingProvider`.** `libapp.so` names
  `applicationmanager/getAllContents` there, and `applicationManager/getContents`
  (which refuses `{}` as invalid parameters). The `recommendedShelf` itself is
  LG's: `[SDP Shelf Data]` and `[ContentMinorShelf]` ask
  `com.webos.service.admanager/requestBannerInfoWithoutContextIndex` and
  `com.webos.service.sdx`.
- **A card opens through `contentTarget`.** `contentId` is the app's
  `contentTarget` launch parameter, the convention `libapp.so` names beside
  `targetAppId`. Each card also has an `onShow` (`{ method: 'invoke', service:
  'amazon.service', contentId }`) that tells the app it was seen.
- `com.webos.service.discovery/getRecommendationData` and
  `com.webos.service.prs/listRecommendations` gave no answer within 10 s.

### On webOS 4.10.2 (43UM7100PLB, webOS TV Lite)

- `getAllContents` answers in the same shape under both
  `com.webos.service.applicationmanager` and `com.webos.applicationManager`:
  54 cards, from Prime Video and YouTube (16 each), Netflix and Disney+ (11
  each). Pictures are 390 x 219 to 480 x 270, with an `image_4k` of 960 x 540
  except on Netflix. Only Netflix's cards carry `onShow`.
- **LG's Home here is `com.webos.app.fullhome`**, the one running.
  `PreviewInterfaces.qml` reads `getAllContents`, keeps at most 16 cards an app,
  and shows only the apps in `contentPreviewMenu`, which `ShelfList.js` takes
  from the shelf data's `parameter.appId`. `com.webos.app.home` is on the TV too
  and not running; it asks `getContents` per `launchPointId`.
- **Opening a card:** LG's Home uses `onClick.launchParam` if set, otherwise the
  app's `deeplinkingParams` with `$CONTENTID` replaced, and bare `contentTarget`
  for a stub app. No card here set `launchParam`. Netflix, Prime Video and
  YouTube's `deeplinkingParams` are `{"contentTarget":"$CONTENTID"}`; Disney+
  adds `"handledBy":"app"`.
- Launched with only `contentTarget`, as Glasshouse Home does, a Netflix card
  opens that title's page and a YouTube card plays that video, after YouTube's
  account picker where it shows one. The cards are listed with no account signed
  in to YouTube, Prime Video or Disney+.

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

## luna-send over SSH (webOS 9.2.2, C2)

Run over `ssh` without a terminal, `luna-send -n 1` exits 0 at once and
prints nothing, for any service; with `ssh -tt` it prints the reply, with
`\r\n` line ends. `getForegroundAppInfo` answers an empty `appId` while LG's
Home or Glasshouse Home is in front and in standby, and the input's app
(`com.webos.app.hdmi2`) while an input is.

On the office G3 (webOS 9.2.2, 26 November 2026) the call itself was not
always made either: `applicationManager/launch` for the web browser, Live TV,
Glasshouse Home with launch parameters, and `tvpower/turnOnScreenSaver`, sent
without a terminal, each left the TV as it was on some tries and worked on
others, with no error. The same calls with `ssh -tt` worked every time, with
the app named in front within a few seconds. A script that launches over SSH
uses a terminal and checks the app in front afterwards.

## Services a TV does not have (webOS 3.9.3, 43UJ750V; webOS 9.2.2, C2)

ls-hubd routes a call only to a service named on a `Name=` line of its
service files (`/usr/share/luna-service2/services.d`,
`/usr/share/dbus-1/system-services`); one line can name several, separated by
`;`. On a C2 a call to an unlisted service, such as `com.webos.service.acb`,
answers "Service does not exist" at once. On a 43UJ750V (webOS 3.9.3) a call
to an unlisted one, such as `com.webos.service.audio` or
`com.webos.service.videooutput`, gets no answer: luna-send waits out `-w` and
logs "Shutting down with unsent QueryName message", and ls-hubd logs
`LSHUB_NOT_LSTED` "Service not listed in service files" as an error (#1112).
A 55SJ800V-ZB (webOS 3.9.3) answered the same way, with nothing, for
`com.webos.service.settings`, where it lists only `com.webos.settingsservice`
(#1137), so a TV that old never says "Service does not exist" for a renamed one.

## LG's device scans (webOS 9.2.2, C2; #244)

On 13 November 2026, an OLED65C43LA owner (webOS 10.3.1, firmware 33.31.61)
reported periodic scans despite **Network device scans** being off, separately
from Auto device detection and Privacy's Everything tier. This is an unresolved
enforcement report, not a verified capture identifying the scanner. The switch
in stats reflects the saved disabled-services list, not the process or stub's
current state. `services.isStubbed()` checks for a mount at the executable's
path without checking its contents; enforcement retries after 30 s and every
five minutes. The report alone cannot distinguish a missing or ineffective
stub from another scanning process.

The owner's later Pi-hole log recorded 253 PTR queries at 11:40:17–18 CET on
13 November. The TV's boot-hook log started at 11:40:14, the server listened at
11:40:24 and its clock gate closed at 11:40:25. A later read-only check found
the scanner executable byte-for-byte equal to Glasshouse's stub. That snapshot
does not identify the process responsible for the earlier sweep. A
`de.nextlgsdp.com` query at 11:41:17 was after the gate closed; its originating
process and resolver path remain unidentified.

`iconnectivity` (UEI QuickSet) reverse-looks-up every address on the TV's
/24. On a C2 with `other.ueiEnable` off, opening the Home Hub's page for
connecting other devices sent 759 PTR queries in two minutes (three passes),
and nothing periodic followed. A reporter's TV sent all 253 every 5 minutes
(1.6 s each pass) alongside `www.ueiwsp.com`, and `discovery.meethue.com`
every 1.5 to 3.5 minutes; the C2 asks for the latter too. Other C1 (webOS
6.5.3) and C3 owners report the same with Auto device detection off.
Its state is in `/mnt/lg/cmn_data/iconnectivity` (`environ.conf` holds
`ueiEnable`; `qs_data/discovered_devices.db` is a SQLite table of the devices
it found).

- **A sweep is asked for.** One `luna://com.webos.service.ics/iot/getAllIoTDevices`
  call, the Home Hub's, started a pass of all 253 addresses within 5 s, with
  the stored device list intact, and nothing followed for 6.5 minutes. With
  no such call, 12 minutes with the device list emptied and 12 minutes with
  `ueiEnable` on each sent none; the emptied list refilled to 17 devices
  from other discovery. A TV that sweeps every 5 minutes has something
  asking every 5 minutes. `ls-monitor` shows the caller: the `TX call` lines
  to `com.webos.service.ics` name the sender and the app it acts for.
- **`/etc/hosts` does not answer them.** With the table naming all 253
  addresses as themselves, mounted where `iconnectivity` sees it, and
  `gethostbyaddr` answering from it, a sweep still sent 252 PTR queries.
  `iconnectivity` sends them to the DNS relay in `/etc/resolv.conf`
  (`connmand`, at `127.0.0.1` and `::1`), one socket per query, without the
  name service lookup that reads `/etc/hosts`, and `connmand` forwards them.
  Answer device scans on the TV (#1146) was built on the opposite reading,
  and was taken out.
- **The firewall cannot pick them out.** The C2's kernel offers only the
  `icmp`, `udp`, `tcp` and similar matches, no `string`, `u32`, `owner` or
  `bpf`, so a rule cannot tell a PTR query from any other DNS query, and
  `iconnectivity` runs as root like the rest. Sending all DNS through a relay
  on the TV would make every lookup depend on it.
- **Its own controls.** `com.webos.service.ics/debug/setDebugCmd`
  (`{ "debugCmd": "showTimerList" }` and others) answers `returnValue: true`
  and logs nothing, even with the `ICS` log contexts at `debug`; its strings name IP discovery
  methods (SubnetScan, Reverse DNS, mDNS, UPnP) and a device polling
  interval, with no luna method found that switches one off.
- **A stub holds it down.** `ls-hubd` starts it from
  `/usr/share/dbus-1/system-services/com.webos.service.ics.service`
  (`Type=dynamic`, `Exec=/usr/sbin/iconnectivity`) at each call, so killing
  it lasts until the next one. With a script that exits at once bind-mounted
  over `/usr/sbin/iconnectivity`, calls got no reply and nothing ran; the
  mount reached the app jails' copies too, and one `umount` took them all
  away, after which the next call started it again. `ps` and `pidof` do not
  list it: its executable link in `/proc` does.
- **What asks on webOS 11.** On an OLED65C2PUA (webOS 11.2.0, firmware
  43.21.74), `com.webos.iotframework` called `/iot/getAllIoTDevices` every
  300 s. It is started the same way (`Type=dynamic`,
  `/usr/palm/services/com.webos.iotframework/com.webos.iotframework`). The
  C2 on webOS 9.2.2 does not have it.
- **An hourly sweep is left.** On an OLED65C34LA (webOS 11.2.0, firmware
  43.21.71), with `iotframework` held down by a bind-mounted stub, the
  5-minute sweeps stopped and a full one came an hour later, then none for
  15 minutes. What asks for it, or whether `iconnectivity` keeps a timer of its
  own, was not found. Holding `iconnectivity` down stops it as well.
- **It is also universal control's IR blaster.** LG's settings and
  connection apps ask `com.webos.service.ics/blaster/` (`getURLforUEIDevices`,
  `deleteIPConnectionHistory`), and the input app reads a set-top box's set-up
  from it. On the C2, `blaster/getURLforUEIDevices {}` answered at once with
  QuickSet running (error 322, with no box set up) and not at all with it held
  down. Two owners with it held down had a set-top box stop answering the
  Magic Remote a few seconds after the TV started, and LG's Universal Remote
  settings spin and fail, until it was back (an A1 on webOS 6.3.1, a C2;
  #1266).

## Boot and app state (webOS 9.2.2, C2)

- The kernel command line has `snapshot resume=/dev/mmcblk0p51 criu_enabled`.
  Apps such as the home app and `com.webos.app.inputcommon` are checkpointed
  with CRIU and restored from it when killed; at boot the home app's copy in
  flash was rejected and it started fresh.
- `/usr/sbin/snapshot-boot-manager --remove` discards the memory image; the next
  boot is a slower "making" boot (`/sys/power/mode` reads `making`) that remakes
  it, and clears the CRIU copies in flash.
- `com.webos.service.capture/executeOneShot` with `{ path, method: "DISPLAY",
  width: 1920, height: 1080, format: "JPEG" }` saves what is on screen,
  including the home app.
- On a B8 (webOS 4.4.3) there is no `com.webos.service.capture`;
  `com.webos.service.tv.capture/executeOneShot` takes the same payload,
  answers `capturedWidth: 0` and still writes the file, and its picture
  includes the HDMI video, which the C2's leaves black.
- On a C9 (webOS 4.10.0) with LG Input Hook (`org.webosbrew.inputhook`, 1.5.1)
  started by its boot script, which injects `libinputhookpp.so` into
  `tvservice` with `ezinject`, `tv.capture/executeOneShot` answered "Device
  or resource busy" for every method from the first call after a boot, then
  stopped answering, through restarts and a power cut; `isLocked` said
  `false` and no other client called it. With the boot script moved aside and
  a restart, the same call worked.
- `luna-send` run from an SSH shell can print nothing for
  `com.webos.applicationManager` calls, while the same call from a node child
  process answers.
- The Web Browser (`com.webos.app.browser`, 2.0.7) hidden with `visible: false`
  bound over its `appinfo.json` no longer starts: `launch`, with or without a
  saved page's `params.target`, returns true and the system log has
  `NL_APP_LAUNCH_BEGIN` and nothing after it. Shown again, the same launch
  opens it. Other hidden LG apps (LG Channels, Media Discovery) still open.

## Screen saver timing (webOS 5.6.2, CX; webOS 10.3.1, C5)

Both TVs were timed from the last key press to tvpower's `Screen Saver`
state, with a blank browser page (`com.webos.app.browser`, `target:
about:blank`) in front.

- **The idle time is screenmanager's**, not the compositor's.
  `com.webos.surfacemanager.userActivityTimeout` (120000 ms) runs a timer in
  `StarfishScreenSaverView.qml`; when it ends, `StarfishViewStateController.qml`
  closes overlays, alerts, the keyboard, PIN prompts and the spinner. It does
  not start the screen saver.
- **An overlay showing live video is closed too** (webOS 10): the close's
  reason is `userTimeout` (`onUserActivityExpired`). The limit is read and
  written through `com.webos.service.config`'s `getConfigs` and `setConfigs`,
  and a written value is kept over a restart.
- **CX:** `/usr/sbin/screenmanager` reads configd's
  `com.webos.service.nop.screenSaverTimeout`, in seconds. The base layer has
  1800; the `tvoverlay` layer sets 130 for OLED, and the screen saver came on
  123 s after the blank page opened. Whether a value written there is used
  was not tried on the CX.
- **C2 (webOS 9.2.2):** `option.screenSaverTimer` is absent (`There is no
  matched result from DB`). `com.webos.service.nop.screenSaverTimeout` reads
  `180`, and `screenmanager` queries it once via `config/getConfigs` without
  `subscribe`. Writing `30` via `com.webos.service.config/setConfigs` returned
  `returnValue: true` and read back `30`, but with `com.tvweb.dashboard` in
  front no screen saver started within 40 s either live or after
  `systemctl restart screenmanager`.
- **C5:** screenmanager does not read that key (its value there is 180, and
  60 written to it changed nothing, live or after a reboot). It subscribes to
  settings `option.screenSaverTimer`, in minutes, with
  `checkChangedScreenSaverTimerByUser` beside it (`default`, or `user` once
  LG's menu has set it). The allowed values are 3, 10, 20 and 30, and 3 timed
  at 176 to 181 s. 2 and 4 were stored (with `valueCheck: false`, and again
  after adding them to the allowed list with `setSystemSettingDesc`), but with
  either one stored no screen saver came at all, live, after
  `systemctl restart screenmanager`, or after a reboot. So only LG's four
  values work, and anything else switches the screen saver off.
  `resetSystemSettingDesc` puts LG's list back.
- **`com.webos.service.screenmanager.screenSaverProperties`** (OLED layer:
  `preferredType` 2 and 3, `screenSaverDelay` 30) is per kind of screen saver
  request, not the idle time.
- **An input with no signal blocks it.** Over HDMI 1 with nothing connected
  (CX), or Live TV with no antenna (C5), no screen saver came in over 200 s.
  On the CX the input shows its own No Signal picture instead, LG's No Signal
  Image (settings `general.noSignalScreenSaver`, on on that CX, off on the
  C5).
- **On the C5 the TV falls back to Live TV** after a reboot, and when the
  compositor's 120 s timer closes a Home window with nothing under it, sam
  launches the last app (`LAUNCH_LASTAPP on_foreground_null`). A Home that
  comes back that way closes the screen saver as it opens.
- **G3 (webOS 10.3):** with `option.screenSaverTimer` at 10, Glasshouse
  Home's video background let go 5 s before 10 minutes after the last key
  brought no screen saver in the minute after: the timer had not run while
  the video played. Started from Home at that time instead, the screen saver
  came at once.
- **G3 (webOS 10.3): a video screen saver started by tvpower is ended as
  its video starts.** tvpower went from Screen Saver back to Active 2.4 to
  2.6 s after `turnOnScreenSaver`, in the same millisecond as the Video
  screen saver's first clip (4K Dolby Vision) reached the media pipeline,
  from Home and from the Homebrew Channel alike, and with screenmanager's
  `setScreenSaverMode` `manual` sent just before. The same app launched
  through sam, with tvpower left Active, played on until a key.

## sam losing the screen saver app (webOS 9.2.2, C2)

On 2026-10-17 a C2 with a custom screen saver mounted over
`com.webos.app.screensaver` stopped starting it: tvpower's
`turnOnScreenSaver` returned true, nothing came up, and sam's `getAppInfo` for
the app answered `errorCode` 1, "Invalid appId specified OR Unsupported
Application Type", although its `appinfo.json` (QML) and files were in place,
nothing in `profile.blockedAppList` or `blockedSystemAppList` named it, and
`listApps` left it out. One configd nudge (`profile.blockedAppList`) brought it
back at once, and the screen saver then started. That morning had several
deploys, sam rereads after hiding and showing tiles, a remote keys filter
reload and a screen saver switch; none of these, repeated, lost it again, so
the cause is not known. Start screensaver now checks `getAppInfo` first and
rereads the apps where sam has lost it.

## tvpower dropping a screen saver request (webOS 9.2.2, G3)

On 18 October 2026 a G3 answered `turnOnScreenSaver` with `returnValue` true and
started nothing. A `getPowerState` subscription showed `processing: "Request
Screen Saver"` and then `"Screen On"` 10 to 30 ms later, back to plain Active.
LG's own idle screen saver was refused the same way, at 180 s and again at
360 s with no key pressed. tvpower asks the clients in `getClientList`'s
`ListScreenSaverRequests` before it starts one; on that G3 they were
`com.webos.service.oledepl` and `com.webos.app.browser` on `/power`, and
`com.webos.service.screenmanager` and `netflix` on `/power2`. A C2 on the same
webOS, where the request works, has the same list without Netflix, which it
does not have installed.

It was still refused with the browser and Netflix closed and gone from that
list, leaving only oledepl and screenmanager, and with:

- every other app closed and nothing in `com.webos.media/getActivePipelines`
  or `getForegroundVideoWindow`,
- screenmanager restarted (`systemctl restart screenmanager`),
- LG's own Home back in its place and Glasshouse stopped,
- Glasshouse's ad blocking off and screenmanager restarted after it,
- settings `general.screenSaverEnabled` written off and on again,
- oledepl's `setPcScreenSaverResponse` set to `ack: true` (its
  `getPcScreenSaverResponse` had read false).

screenmanager's strings name a server-sent app blacklist, full-screen playback,
a per-app manual mode (`setScreenSaverMode`), store mode, an unfinished first
use and a Hall sensor as reasons. Store mode was `home`,
`/var/luna/preferences/ran-firstuse` was in place, and nothing was playing.
Which client refused, and why, was not found: their debug logs do not reach
`/var/log/messages`, which PmLogDaemon filters by
`/etc/PmLogDaemon/whitelist.txt`, nor `/var/log/legacy-log`.
It was eplmanager: see the next section.

Launching `com.webos.app.screensaver` through sam still brought LG's screen
saver up, and `closeByAppId` closed it. tvpower stayed Active under it. The
app answers a key by calling tvpower's `turnOnScreen` and leaves closing it to
tvpower, which from Active refuses ("The current sub state must be 'screen
off'"), so the remote did not close it. Start screensaver launches the app
where tvpower drops the request, except over full-screen playback, tracks it
through sam's `running` list, and closes it on any key the remote-button
worker reads from `/dev/input`. On an LCD TV (or when Screen Saver is disabled
in LG's settings), tvpower refuses `turnOnScreenSaver` with `screenSaverEnabled value is off`;
falling back to launching the screensaver app directly allows the manual trigger to start it.

On an OLED65B8SLC (webOS 4.4.3), `tvpowerd` matches `responseScreenSaverRequest` against both `clientName` and the subscriber's own Luna bus connection (`clientID`). Subscribing with `luna-send -i` and replying with a separate `luna-send` process returns `returnValue: true` yet logs `clientID / clientName is not exist` and proceeds to `Screen Saver` (even when both pass the same `-a <appId>`). Subscribing and replying on the same `palmbus.Handle('', false)` vetoes the screen saver (`ack: false`) cleanly, and cancelling the subscription restores normal screen saver behaviour.

## Panel care holding the screen saver back (webOS 9.2.2, G3)

`ls-monitor -c` (`/usr/sbin/ls-monitor`, run as root with a terminal: over a
plain `ssh` command luna-send printed nothing) showed the answers to
tvpower's `responseScreenSaverRequest`: screenmanager and the browser `ack:
true`, `com.webos.service.oledepl` (`/usr/sbin/eplmanager`) `ack: false`.
From eplmanager's disassembly (32-bit Thumb, symbols exported):

- `PixelExtension::RequestScreenSaver` answers by a test policy (`1`
  always yes, `2` always no, set from its debug menu, "Set Screen Saver
  Policy (0:Default, 1:Forcely Enable, 2:Forcely Disable)"), and by default
  answers no while its screen saver timer runs.
- screenmanager calls `setEplAppInfo { appId, supportScreenSaverPolicy }` at
  each change of foreground app, with `false` for every app seen (Home, the
  browser, YouTube, Netflix). For those, on a TV where
  `mw_isSupportOSDCapture` is true, `applyEplAppPolicy` sets the delay to 30
  minutes (`movs r3, #0x1e`), starts the timer and the OSD capture dimming
  (the `com.webos.service.capture/executeOneShot` calls seen while idle).
  `onInputKey` (by `restoreEplCondition`, at most once per 3 s) starts it
  again on every key.
- With `supportScreenSaverPolicy: true`, `screenSaverDelay` (minutes) is the
  timer instead, and `createScreenSaverTimer` starts none at 3 or less; 0
  reads as not set. That path uses `brightnessDropRatio` and
  `brightnessDropPeriod` rather than the OSD capture dimming. screenmanager's
  `screenSaverProperties` in configd give 30 minutes for both kinds
  (`preferredType` 2 with a 33 % drop after 300 s, and 3).

Timed live: with Home handed over at a 4-minute delay, LG's idle requests at
0:36 and 3:36 were refused and the one at 6:36 started the screen saver. At a
1-minute delay a `turnOnScreenSaver` straight after started it, and handing
Home back with `false` made the next one refused again. screenmanager did not
call `setEplAppInfo` when the screen saver closed, only at the next change of
app. eplmanager has no getter for the app info it holds. The C2 on the same
webOS starts its screen saver; whether it reports no OSD capture support was
not checked.

A B4 (webOS 10.3.2) refused the same way, 3 minutes after an app was opened
from a custom launcher on Home and Home came back. Home handed over at a
1-minute delay, `turnOnScreenSaver` still left it Active 1.5 s later. With Home
in front and no app change logged, no screen saver came for the next 72
minutes; after a later app change, the idle request 3 minutes on (tvpower's
`[TIMER]ScreenSaver:180` expiring) went through. Why the lifted request and
the idle requests in between were refused was not found.

## Home's snapshot (webOS 5.6.2, CX)

The webOS 9 entries above describe the home app's CRIU checkpoint. On a CX:

- sam restores only apps listed in `CRIUSupportApps` in
  `/etc/palm/sam-conf-tv.json` (Home and fullhome among them), and only while
  `/tmp/criu_enable` exists. `criu.sh` creates that flag at boot; with it
  moved aside, a killed Home starts fresh. The flag is not per app, so the
  other snapshot apps (the inputs and Live TV) are not restored either until
  it is back.
- Deleting `/tmp/checkpoint/com.webos.app.home` is not enough: the next
  restore copies it again from `/mnt/lg/cmn_data/checkpoint`. An `invalid_img`
  marker in the tmpfs copy means "refresh from flash", not "skip".
- Setting Home's `preloadMode` to `full` in configd's preload list made no
  difference: Home was still restored (`parameters.snapshot: true`).
- With no image in either place, sam logs `criu dump image is not exist`,
  starts the app normally and dumps it about 0.25 s later. The dump comes
  after QML loads and before `appLaunched`, so a luna connection made at load
  time is dead after a restore (`Denied method call`).
- A restore whose saved pid is taken still worked: libcriu restored with a
  new pid (`enable_zygote:1`).
- `/etc` is a read-only overlay on a full squashfs, sam reads
  `sam-conf-tv.json` once about 5 s into boot, and `sam.service`'s
  `ExecStartPre` script kills every native app when sam is respawned, so the
  list cannot be changed without a mount and a sam restart at every boot.

## Which app the Home key opens (webOS 5.6.2, CX)

- `general.defaultApps.home` is `com.webos.app.fullhome`, LG's full-screen
  Home, a separate native app (`appCategory: ["home"]`, window type `home`)
  from `com.webos.app.home`. surfacemanager launches it for a Home press
  (`NL_APP_LAUNCH_BEGIN`, caller `com.webos.surfacemanager`, then `NL_VSC` with
  `_WEBOS_WINDOW_TYPE_HOME`). With Glasshouse Home in `com.webos.app.home`'s
  place, the first press showed LG's Home and only the second the view.
- Releasing the overlay to open `com.webos.app.home` again restarts sam, and
  about 1 s after the launch `last_input_handler` (mode `last_input`)
  launched the input, then eim again at 4.8 s; LG's Home was hidden under it
  (the LG Home tile, 01:33 UTC), and the same when Home was held. Launching
  `com.webos.app.fullhome` needs no release.
- Home was the same web process (pid unchanged) across both presses and
  `getForegroundAppInfo` kept naming the input, so a Home window is not
  visible in the foreground app; `/var/log/messages` shows which one is.
- Woken from Active Standby by the remote key, with Home opened 1.4 s in
  (`com.webos.app.home`, caller `lunasend`), Home showed for about 2 s: eim
  launched the input (`com.webos.app.hdmi2`) again 2.9 s after the wake, twice,
  and it came back in front.
- `homeAutoLaunch` and `checkHomeAutoLaunchValue` are in category `general`;
  asked for under `option` they come back as `errorKey`.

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

## Home's launch events (webOS 5.6.2, CX)

- At power-on, `com.webos.app.inputcommon` launches the default home app with
  `activateType: powerOn` when the TV was switched on by a key and
  `general.homeAutoLaunch` is on (it is the Home Auto Launch switch in LG's
  settings). LG's home app closes itself about 9 s later on its own timer;
  nothing in the system does it.
- Home gets `relaunch` with `launchType: homeKey` for a Home press and
  `activateType: recent` for a long press. The My Apps key sends the same
  launch as Home. Launching another app sends Home `pause` with reason
  `keepAlive`; it never gets `close`.
- Home is an overlay window (`_WEBOS_WINDOW_TYPE_HOME`), so the app beneath
  stays the foreground app and keeps playing. A Home window that sets
  `_WEBOS_WINDOW_TYPE_CARD` before it shows becomes the foreground app, and
  the app beneath gets `background` and gives up its media pipelines.

## The default home app (webOS 10.3.1, C5)

- Which app the Home key opens is settings `general.defaultApps` (`home`), set
  with `applicationManager/setDefaultApp { category: "home", appId }`. The
  surface manager calls `launchDefaultApp` with
  `{ activateType: "home"|"myapps", launchType: "homeKey" }`.
- If that app is gone, the Home key does nothing ("no default app is set for
  the category"), while power-on still opens LG's home.
- A developer-mode QML app runs under `qml-runner` with only `public`
  permissions, and its luna calls never reach the bus, so a separate app
  cannot stand in for Home.

## Glasshouse Home on webOS 10 (G5, webOS 10.3.1)

- LG's Home's `appinfo.json` declares `"appCategory": ["home"]`. sam answers
  `launchDefaultApp { category: "home" }` with the app that declares it, with
  `defaultApps.home` unset too. A web app mounted under the same id without
  it gets "no default app is set for the category", whatever
  `defaultApps.home` names, and the Home button does nothing: surface-manager
  logs the press (`NL_RCU_CONTROL_USE`, key 773) and launches nothing. With
  the field, Home from live TV had the app on screen 0.09 s after the press.
- `systemUi.js`'s `handleHomeKeys` keeps the press, sets a 2.5 s long-press
  timer, and on a release before it sends Home to the focused window again
  and launches the default home app on that pass. Held for the 2.5 s, it opens
  the screen magnifier (`KEY_SCREEN_MAGNIFICATION`, zoom 150) instead.
- sam took the changed manifest on a block and release of
  `com.webos.app.home` within the second; the blocked-app list nudge never
  took ("sam had not caught up").
- The TV has no `/etc/issue`. `/etc/starfish-release` has
  `Rockhopper release 10.3.1-3006`, and `/etc/os-release` `VERSION_ID=10.3.1`.

## The first Home press after a reboot (CX, webOS 5.6.2)

Reported on 26 October 2026 from an OLED55CXPUA (firmware 4.64.00), with
Glasshouse Home on behind `allowExperimentalHome`.

- **The view took up to 13 s to answer** the first Home press after a reboot,
  with WebAppMgr running: its page was loading from cold. A 5 s wait for its
  first heartbeat gave LG's Home the place every time, so Glasshouse Home
  never opened. With the wait at 20 s it opened.

## Glasshouse Home without the remote after a wake (C5, webOS 11.2.0)

On an OLED65C5PSA (firmware 43.21.77) with an MR25GA, after every wake from
standby Glasshouse Home was drawn and kept beating, but arrows, OK and the
pointer did nothing, while `lginput2` logged each press as `NL_BUTTON_CLICK`
(#1122). It happened after a full restart too. Stuck, surface-manager's
`getFocusedWindowInfo` named `com.webos.app.home` (`fullscreen`) and
`getForegroundWindowInfo` it alone as the card; LG's Flutter Home was not
running, WebAppMgr was, and `com.webos.app.starfish_flutter_systemui` was. So
the compositor gave the view the keys and they were lost in the web engine.
`closeByAppId` on `com.webos.app.home`, 2 s, then `launch` brought them back
every time. On that TV `preloadmanager/setPreloadPolicy` failed each time it
was asked.

The same wake on an OLED48C31LA (C3, webOS 11.2.0, firmware 44.00.92) kept the
remote working with Glasshouse Home left as it was, so the close and open
shown as Home going and coming back after each wake was only a cost there.
LG numbers firmware per model year, so no number tells which TVs need it.
The Home tab's Unresponsive remote control after a wake choice picks Refocus
Home, Reopen Home or Off.

On the C5, stuck that way, the Home Assistant bar (`com.tvweb.habar`),
launched and closed with `closeByAppId` about 2 s later, brought the keys
back without closing Home; `getFocusedWindowInfo` named it
(`overlaySurface`) while it was open. There a web app's first launch gave
sam's `NL_APP_LAUNCH_BEGIN` and no window, and a second launch while it ran
gave surface-manager's `NL_VSC` (`visible: true`,
`_WEBOS_WINDOW_TYPE_OVERLAY`). The bar is kept loaded with `preload: 'full'`,
so each launch of it is a second one. A blank overlay loaded the same way as
the TV goes to standby, launched 0.25 s after the wake and closed 0.25 s
later, brought the keys back too; its window showed 46 to 115 ms after the
launch.

## WebAppMgr stopped (G4, webOS 11.2.0)

Seen on 23 October 2026 on an OLED65G4KNA with Glasshouse Home switched on.

- **WebAppMgr can stop for good.** `webapp-mgr.service` (in
  `/etc/systemd/system`, `Type=simple`, `Restart=on-failure`,
  `OOMScoreAdjust=-1000`, `PartOf=surface-manager.service`) ended with
  `code=killed, signal=TERM`, `Result=success`, `NRestarts=0`, and stayed
  inactive. What sent the signal was not found: nothing in
  `/var/log/messages` at that second, no crash report, and the TV has no
  systemd journal.
- **Every web app then opens nothing.** Each Home press logged
  `NL_BUTTON_CLICK` `KEY_HOME` (`lginput2`, remote `LGE MR24N`) and sam's
  `NL_APP_LAUNCH_BEGIN` for `com.webos.app.home` (caller
  `com.webos.starfish.keyfilters`), with no `NL_VSC` window after it, for
  40 minutes. LG's own Flutter Home, put back in its place, did not show
  either: launched by the server and then by a Home press 21 s later, it got
  no window.
- **sam goes on naming the dead view in front.** With WebAppMgr stopped while
  the view was in front (under the screen saver), Glasshouse's foreground
  stayed `com.webos.app.home` through later presses, so only the view's
  heartbeat tells whether a press opened it.
- **`systemctl start webapp-mgr.service` brings it back** without a restart.
- **The remote's Home reaches `/dev/input` on this TV.** Unlike the C5's
  MR25GA (above), Glasshouse's reader saw Home go down on the MR24N and
  held it past its 1.2 s; LG's filter opened the screen magnifier at 2.5 s,
  as on webOS 10.

## Home's button does not change the foreground app (webOS 4.10.2, 55UM7100PLB)

`supported()` already refuses Glasshouse Home on webOS 4 and nothing here
changes that; this is what was found trying anyway, for whoever looks at
webOS 4 next.

- `com.webos.app.home`'s `appinfo.json` is laid out the same as on webOS 9:
  `"type": "native"`, `"main": "file:///usr/bin/com.webos.app.home"`,
  `"visible": false`, `"defaultWindowType": "home"`.
- Neither of `lib/samrescan.js`'s two rescan mechanisms exists here. configd
  has no `profile.blockedAppList` (`"no profile.blockedAppList on this TV, so
  sam cannot be nudged"`, matching the B8 the file's header already names),
  and `blockSystemApp`/`releaseBlockSystemApp` are not registered methods at
  all: `blockSystemApp for com.webos.app.home refused: Unknown method
  "blockSystemApp" for category "/" (-1)"`. `home-takeover.js`'s `reread()`
  has no third path for this - the project-wide retreat from restarting sam
  for a rescan (`#366`) was not re-added for Home specifically, so `take()`
  fails clean through `giveBack()`/`release()` rather than leaving anything
  mounted.
- **The Home button does not make `com.webos.app.home` (or anything else)
  foreground.** A real press, and a direct
  `applicationManager/launch {"id":"com.webos.app.home"}` (`returnValue:
  true`), both left `getForegroundAppInfo` answering whatever was in front
  before the press, unchanged, while the TV visibly showed a translucent
  overlay bar over the running app. Whatever draws that bar is not tracked as
  a foreground app on this firmware, so neither sam-level app-identity
  swapping nor foreground polling can detect it; any Home-button interception
  here has to watch the physical key itself (`remotebuttons.js`'s evdev
  `HOME_CODE` 773 route already does, for the hold-Home gesture) rather than
  app state.
- **`getForegroundAppInfo`'s `subscribe: true` only ever answers once here.**
  It returns its first reply and then never pushes a second one - the pipe
  does not close either, so a caller waiting on it (rather than on a
  timeout) blocks indefinitely. Confirmed over several minutes and across
  both a real press and a synthetic `launch`.
- **A second, heavier Home app exists:** `com.webos.app.fullhome`, already
  named `"Home"` at 40 MB in `lib/preload.js`'s own catalog, distinct from
  `com.webos.app.home` (the overlay). Not tried as a takeover target - it may
  be the more promising one for a pre-webOS-9 Home replacement, since it is
  apparently a real, substantial, separately-preloaded app rather than an
  overlay LG keeps out of the foreground-app API.
- Device: 55UM7100PLB (2019 LCD), webOS 4.10.2, firmware 05.40.97,
  `core_os_kernel_version` `4.4.84-p.649.grampians.k5lp.1`, `core_os_name`
  `Rockhopper`, `webos_imagename` `starfish-dvb-secured`.

## Glasshouse Home on webOS 4 (webOS 4.4.3, B8)

Tested on an OLED65B8SLC (webOS 4.4.3, firmware 05.50.70) in October 2026.

- **Standalone app rather than takeover:** On webOS 4 LG's launcher is an in-compositor ribbon rendered directly by LSM, triggered by Linux evdev 125 (`Qt.Key_Super_L`). Rather than mounting over an app, Glasshouse Home runs as a standalone web app `com.tvweb.home`.
- **Compositor key filter:** Directing the remote's Home button to Glasshouse Home sets `glasshouse.remoteKeys.home` in configd. LSM's key filter (`remotekeys-filter.js`) intercepts `Qt.Key_Super_L` and launches `com.tvweb.home`.
- **Escaping to LG ribbon:** Escaping to LG's native launcher (via the "LG Home" tile or holding Home) clears `glasshouse.remoteKeys.home` in configd and injects evdev key 125 after a 300 ms delay, and the ribbon opens over `com.tvweb.home`. If key 125 is injected while the filter is active, LSM catches it and relaunches `com.tvweb.home`. The app is not closed from outside: on 22 September 2026, closing the app in front from outside made this B8 relaunch the last input mid-teardown, after which HDMI opened no more until a reboot.
- **Rearming:** the ribbon opens over the view, so sam's foreground stays `com.tvweb.home` while it is open, and whatever is picked from it, an input included, comes to the front after it. That change rearms the key filter, so the next Home press opens Glasshouse Home.
- **Switching off:** the view closes itself with `window.close()` when its heartbeat answers `enabled: false`, as Back closes it.
- **Under the screen saver:** it opens over the standalone view without hiding it, so the page went on drawing its drifting wallpaper: the web app manager at 22% and the page at 12%, the screen saver's `qml-runner` at 2% and stuttering. With the page resting while covered (wallpaper hidden and paused), they read 0.7%, 0.3% and 9.2%. With the view in front and idle, the two took about 40% between them.
- **After a boot:** the remote key filter holds the Home key for 90 s while its `starting` notice is set, until `com.webos.app.home` is Glasshouse Home's web app, which on webOS 4 it never is; Home only showed the notice. The server then took the unanswered press for a stopped WebAppMgr, found no `systemctl` to start it with (webOS 4 runs upstart), and gave LG's ribbon the Home key. The notice is not set on webOS 4, and a press the view does not answer opens it once more before LG's ribbon is used. The boot hook opens the page before the server, which takes about a minute to answer on a B8 (4.4.3): the page's first load failed, it showed "not answering" and asked for LG's ribbon, which came up over it once the server did. On webOS 4 that request is ignored, and the page shows the fault only after a minute without the server.
- **Which ports are plugged in:** `eim/getAllInputStatus` gives each HDMI port `activate`, `chosen`, `subCount` and `lastUniqueId`, but neither `hdmiPlugIn` nor `connected`, so Glasshouse Home showed all four as Connected with only HDMI 2 in use. The Metrics tab's reading, a CEC device behind the port (`lastUniqueId` other than 255, or `subCount`) or a link on its receiver, is used instead.
- **Dismissal on Back:** `window.PalmSystem.platformBack()` is a no-op on standalone web apps on webOS 4; `window.close()` cleanly dismisses the app.
- **Chromium 53 ICU locale:** `Date#toLocaleDateString(undefined, ...)` defaults to Korean (`ko`) in Chromium 53 on webOS 4; passing `'en-US'` explicitly produces English date strings.

## A CSS animation with `steps()` draws every frame (webOS 11.2.0, C6)

Measured on an OLED55C6RLA (firmware 43.21.69) on 29 November 2026, with
Glasshouse Home in front and idle, each over 60 s from `/proc/<pid>/stat`.

- The wallpaper's drift was a CSS animation of `transform` with
  `steps(48)` over 180 s: the picture moves one pixel every 3.75 s. With it
  running, Home's renderer took 3.1% of a core and WebAppMgr's main process
  2.7%. With the drift switched off, 0.3% and 0.5%. So the web app manager
  draws the page at its full frame rate while a stepped animation runs,
  although the picture changes once in 225 frames.
- Stepped from a 3.75 s timer instead, setting the same `transform`, the
  two took 0.4% and 0.5%, and screen captures 4 s apart showed the picture
  one pixel along each time.
- The page is kept loaded: `closeByAppId` on `com.webos.app.home` answers
  `returnValue: true` and the renderer stays, and the Home key shows the
  page as it was. It is loaded afresh after a boot, an update or a crash,
  one to four times a day on this TV.

## What the TV opens as it starts (G5, webOS 10.3.1)

Measured on 19 October 2026 on an OLED55G56LS, Quick Start+ off.

- **Every power-on is a cold start with Quick Start+ off.** The kernel
  restores a prebuilt snapshot (`/proc/cmdline` has `snapshot resume=...`,
  `bootd.log` `--Snapshot=YES`), and `/proc/uptime` restarts at each power-on
  from standby. The power-on is handled about 10 s in.
- **bootd chooses the first app.** It reads `/etc/palm/action-condition.json`
  (`com.webos.bootManager.actionConditionConfPath` unset): the `Input App`
  action launches the last input (`physicalLastInputApp` in
  `/var/luna/preferences/general`, Live TV by default). With
  `general.homeAutoLaunch` `on` and a power-on reason in
  `com.webos.service.tvpower.fullHomeBootingPowerOnReasons` (`aiKey`,
  `lastPowerOn`, `localKey`, `remoteKey`, `seniorHelp`), it shows its boot
  logo (`com.webos.app.bootlogo`, 10.6 to 16.8 s) and launches
  `com.webos.app.home` with `{"boot": true}` at 14.2 s; LG's Home logged
  `NL_HOME_SHOWN` (`launch_type` `bootingHome`) at 15.5 s.
- **With it `off`, LG's Home never comes to the front.** On the remote, bootd
  logged `homeAutoLaunch(off)`, showed no boot logo and had Live TV in front
  at 14.2 s; nothing launched `com.webos.app.home` until
  `com.webos.service.preloadmanager` preloaded it at 67 s, after the boot hook
  had mounted Glasshouse Home over it.
- **A restart from the menu or `reboot` is `micomPower`.** Not in the list:
  with `homeAutoLaunch` `on`, bootd still put Live TV in front at 14.9 s.
- **Writing `homeAutoLaunch`** through the settings service turns
  `checkHomeAutoLaunchValue` from `default` to `user`.
- **bootd logs the app it put in front** as
  `BootSequencer) '<id>' is foreground` in `/var/log/bootd.log`, which is on
  tmpfs and holds the current boot only.
- **The boot hook ran 31 to 36 s in.** Mounting and rereading took 8 s with
  LG's Home running in front, 1 to 2 s with it never
  started, and 10 s once. sam's `last_input_handler` relaunched Home 1 s after
  the hook stopped LG's Home in front, with nothing in front in between.
- **Wake-on-LAN did not wake it** from `Power Off` after a `powerOff`, on
  either interface, with `network.wolwowlOnOff` `true`.
- **With Quick Start+ off it powers off 4 to 6 s after Active Standby**, so
  a `powerOn` 6 s after a `powerOff` found it gone.
- **With Quick Start+ on**, a `powerOff` went to Suspend 5 s after Active
  Standby (`PowerOffReason` `oslbSaving`). Woken by the remote from Suspend,
  uptime carried on and the mount was still in place; bootd logged
  `homeAutoLaunch(on)`, launched `com.webos.app.home`, and Glasshouse Home
  was in front 0.76 s later.

## What the TV opens as it starts (G3, webOS 9.2.2)

Measured on 19 October 2026 on an OLED55G36LA.

- **With Quick Start+ on, a wake runs bootd too.** Woken by the remote from
  Suspend, it logged `homeAutoLaunch(on)` and launched `com.webos.app.home`
  with `{"boot": true}`: Glasshouse Home, still mounted, in front 1.3 s later.
  With auto launch `off`, bootd put the last input (HDMI 4) in front instead.
- **Wake-on-LAN is `wakeOnLan`,** and bootd stayed on HDMI 4 with auto launch
  `on`.
- **`fullHomeBootingPowerOnReasons` is missing** (`missingConfigs`); bootd
  opened Home on `remoteKey` and not on `micomPower`.
- **A cold start logs the first app** as on the G5: `'com.webos.app.hdmi4' is
  foreground` at 13.4 s, after `remoteKey` at 9 s.
- **Off and on again 6 s apart** goes Active, Active Standby, Active, with no
  boot: bootd runs and puts the last input in front, and the boot hook does
  not run.
- **The settings service gave no `quickStartMode`** for a `getSystemSettings`
  `quickStartMode` sent as the TV woke from Active Standby, twice; read
  seconds later it answered.
- **`powerOn` with `{"reason": "remoteKey"}`,** sent over SSH in Active
  Standby, wakes it as the remote does: tvpower and bootd log `remoteKey`.
- **Writing `homeAutoLaunch`** left `checkHomeAutoLaunchValue` at `default`,
  unlike the G5.
- **With Glasshouse Home first, the boot hook** started 30 s in and had it in
  place at 34 to 39 s, the screen saver mount after it.

## What the TV opens as it starts (C4, webOS 10.3.1)

Measured on 20 and 21 October 2026 on an OLED65C4PSA (firmware 33.31.68),
Quick Start+ on, Always Ready on, `homeAutoLaunch` `on`
(`checkHomeAutoLaunchValue` `user`).

- **It powers off 4 h after its last boot.** tvweb.log had
  `Active Standby -> Power Off` at 14411 s of uptime on both days, so the
  first power-on after that is a cold start even with Quick Start+ on.
- **bootd started on the last input at every power-on by `remoteKey`.** At a
  cold start it logged `homeAutoLaunch(on)` at 10 s and
  `'com.webos.app.hdmi3' is foreground` at 15 s, and launched no
  `com.webos.app.home`. Woken after 8 s in Active Standby, it logged
  `auto_home_launch(on) homeAutoLaunch(on)` and again launched only HDMI 3.
- **The boot hook** started about 41 s into the cold start and had Glasshouse
  Home in place 3 s later.
- **Switched on by Always Ready** the power-on reason is `alwaysOn`, which is
  not in `fullHomeBootingPowerOnReasons`.

## What the TV opens as it starts (QNED72B6B, webOS 11.1.0)

Measured on 26 October 2026 on a 50QNED72B6B (43.11.85), Quick Start+ off.

- **bootd put Live TV in front at 22 s** (`'com.webos.app.livetv' is
  foreground`), with `general.homeAutoLaunch` `off` and the power-on reason
  `remoteKey`.
- **The boot hook ran 41 s in**, after `rest-boot-done` at 39.6 s, and had
  Glasshouse Home mounted 4 to 9 s later.
- **LG's Home's id is reported in front once the hook has stopped it.** At
  44 s, while the hook had sam reread the mounted app, bootd logged `'com.webos.app.home'
  is foreground`, and `getForegroundAppInfo` gave `com.webos.app.home`, with
  Live TV still on screen and nothing of Home drawn. A check that the input
  bootd started on is still in front then opens nothing. Launching
  `com.webos.app.home` from there brought Glasshouse Home to the front.
- **With Quick Start+ on**, a wake by the remote from Active Standby or
  Suspend had Glasshouse Home in front with no Live TV before it.

## What the TV opens after Wake-on-LAN (G3, webOS 10.3.0)

Measured on 19 November 2026 on an OLED65G39LA (firmware 33.31.24) on
Wi-Fi, Quick Start+ on, `homeAutoLaunch` `on`, a PS5 on HDMI 2 with
SIMPLINK on.

- **Woken from Suspend by a magic packet the reason is `wakeOnWiFi`.**
  bootd launched `com.webos.app.home` as its first app and, 0.03 s later,
  the last input (`com.webos.app.hdmi2`, caller `com.webos.bootManager`),
  which was in front 0.2 s in; the PS5 woke over HDMI-CEC. Its `Input App`
  action ran because `Last App Booting` stayed off. With the remote
  (`remoteKey`) the same TV woke on Home with no input launched.
- **`Last App Booting` follows `firstAppByPowerOnReason`.** With
  `/var/luna/preferences/bootd.json`, a copy of `/etc/palm/bootd.json` with
  `wakeOnWiFi` and `wakeOnLan` mapped to `com.webos.app.home`, read after a
  reboot, a wake from Suspend logged `Trigger 'Last App Booting'` and
  `doExtAppLaunching`, had `com.webos.app.home` in front 1.1 s in and
  launched no input.
- **bootd reads `fullHomeBootingPowerOnReasons` once, about 10 s into a
  boot.** `com.webos.service.config/setConfigs` adding `wakeOnWiFi` returned
  true and `getConfigs` gave the new list, but a wake still launched the
  input; after a reboot bootd's own request at 10.2 s still got LG's list,
  though `getConfigs` gave the new one later.
- **A magic packet sent to the TV's IP address does not wake it** from
  Suspend: the sender has no ARP answer for it. Sent to the network's
  broadcast address it woke in about 3 s.
- **Auto Power Sync (`simplinkAutoPowerOn`) is not what wakes the device.**
  The input put in front does.

## What the TV opens as it starts (C9, webOS 4.10.0)

Measured on 27 October 2026 on an OLED65C97LA, Quick Start+ on.

- **bootd takes the first app from its own config.** `/etc/palm/bootd.json`
  has `common.firstApp.firstAppInNormal` `{LAST_INPUT_APP}`, and
  `common.firstAppByPowerOnReason` maps reasons to apps: `netflix`,
  `amazon` and `ivi` to those apps, `remoteKey` and `localKey` to
  `{LAST_APP}`. A reason not listed takes `firstAppInNormal`. Both
  placeholders came out as the last input (`utp.externaldevice/getLastInput`,
  `HDMI_2`, kept in `/var/lib/eim/lastinput`), whatever app was in front at
  the switch off.
- **`/var/luna/preferences/bootd.json` replaces it.** bootd's constructor
  checks it with `access()` and parses it instead of the file in `/etc`, not
  on top of it, so it must be a whole config. It is read once, as bootd
  starts: a cold start is needed, and a Quick Start+ wake uses what was read.
- **An app as the first app.** With `firstAppInNormal`, `remoteKey`,
  `localKey` and `wakeOnWiFi` set to Luma (`com.ecklf.luma`) and `hdmiCec` to
  `{LAST_INPUT_APP}`, a Wake-on-LAN from Suspend opened Luma through
  `com.webos.coverUI/open` 0.34 s after Active, and the last input (HDMI 2,
  a PS5 woken by it over HDMI-CEC) was not opened at all. The TV closes
  Luma at each switch off, so this is a fresh start: its window was up 1.3 s
  after the launch.
- **A cold start is slow for an app installed in developer mode.** bootd
  launched Luma 15 s in, got no reply from sam within 5 s three times
  ("Fail to launch firstApp. Retry") and gave up; sam had its launch points
  at 45 s (bootd's `listLaunchPoints`), and Luma was in front at 52 s. LG's
  Home and `com.webos.app.inputcommon` were restored from snapshots at 3.8 s,
  and with the last input as the first app the input was in front at 15 s.
- **Writing the settings service's `general.lastInputApp` and
  `physicalLastInputApp`** to an app changed nothing: bootd still asked
  `getLastInput`, and the TV wrote HDMI 2 back.
- **The power-on reasons seen:** `remoteKey`, `wakeOnWiFi` (Wake-on-LAN over
  Wi-Fi), `micomPower` (a restart or the power cable), and `hdmiCec` among
  the names `tvpowerd` knows.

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

## The system log (webOS 5.6.2, CX; webOS 10.3.1, C5)

- On the CX, `/var/log/messages` gets only the `NL_*` messages named in
  `/etc/PmLogDaemon/whitelist.txt`. A context raised to debug with `PmLogCtl`
  writes nothing more there, and a native app's stdio is `/dev/null`.
- The C5 keeps its system log in `/var/log/dbg-log` as well as
  `/var/log/messages`; QML errors are in the first.

## `ls-monitor` restarts the TV (webOS 10.3.1, C5)

Running `ls-monitor` on the C5 made `ls-hubd` open a monitor socket per
service until it ran out of file handles (`Too many open files`, about 360 in
use normally, limit 1024). faultmanager recorded `fd leak is happened on
"process = ls-hubd"` in `/var/spool/faultmanager` and answered the next
suspend request with `rebootToSuspend`, so the TV restarted with
`PowerOnReason: rebootByFault` at its next standby. It happened both times
`ls-monitor` was run, and not without it.

## Consent flags on a CX and a C5 (webOS 5.6.2 and 10.3.1)

How the flags are rebuilt from the agreement documents is described in
IMPLEMENTATION.md; this is what two more firmwares showed.

- **Which flags exist.** Two CX on the same firmware and a C5 all have
  `acrAdAllowed`, `acrAllowed`, `acrGdprAllowed`, `acrOnAllowed`,
  `additional1Allowed`, `additionalDataAllowed`, `cookiesAllowed`,
  `customAdAllowed`, `customadsAllowed`, `generalTermsAllowed`,
  `marketingOnAllowed`, `networkAllowed`, `remoteDiagAllowed`,
  `thirdPartySharingAllowed`, `voiceAllowed` and `voice2Allowed`. Only the C5
  has `additional2Allowed` and `additional3Allowed`; only the CX have
  `takeOnAllowed`. `shoppingOnAllowed` was on the C5 and one of the two CX,
  so the same firmware can differ.
- **What rests on what.** `generalTermsAllowed` rests on `S_SVC` (Terms of
  Use) and `S_PRG` (Privacy Policy); on the C5 so does `additional3Allowed`.
  `networkAllowed` rests on no document.
- **A flag written off with its documents left accepted comes back at boot.**
  With every flag written off on its own, a reboot of all three put
  `generalTermsAllowed` back on, and `additional3Allowed` on the C5. All the
  others, `networkAllowed` among them, stayed off.
- **`networkAllowed` off** stops nothing visible: on a CX with it off, YouTube
  and Netflix opened to their profile screens and the Content Store listed
  apps, with some pictures missing. It held through a reboot on all three.
- **The Terms gate (CX).** With `S_SVC`, `S_PRG` or both withdrawn, the TV
  set `generalTermsAllowed` off at its next boot, and then YouTube, Netflix
  and the Content Store each opened `com.webos.app.eula` (LG's User
  Agreements screen) instead, on six of nine launches; the Home key on it
  asked whether to end User Agreements. With both accepted and the flag
  written off, launches were blocked at once. Accepting both again and
  setting the flag opened the apps without a restart. So the gate is the
  flag, which the TV sets at boot only when both documents are accepted.
  `chpAllowed` went off with the terms and stayed off after they came back.
- `general.launchEulaByHome` was already false on a CX and the C5; on the C5
  only the first-use app names it. Not tried.

## What `additional3Allowed` does (webOS 11.2.0, C6)

On an OLED55C6RLA (Russia, firmware 43.21.69), `additional3Allowed` is on and
the privacy tab had no description for it.

- `eulaInfoNetwork.json` maps the `additional3` group to `S_SVC` and `S_PRG`
  only, the same as `generalTermsAllowed` and `chpAllowed`.
- Of everything under `/usr` and `/etc`, only `/usr/sbin/sam` names it. It
  is one of `additional1Allowed` to `additional5Allowed`, which sam reads in
  its launch-time EULA check (`check_eula_from_cache`,
  `eula_is_not_allowed`). The check holds back an app whose `appinfo.json`
  names a group in `requiredEULA` that is off.
- No app asks for `additional3`. In `requiredEULA`, LG's apps in
  `/usr/palm/applications` and `/mnt/otncabi` name `generalTerms` (21) or
  `acrOn` (12). The store apps installed (Okko, VK Video, Kinopoisk,
  Rakuten TV, Deezer, Lampa) name `generalTerms`.

So on this firmware the flag allows and blocks nothing. Whether it comes back
on at boot here, as it did on the C5, was not tried.

## Privacy settings and what reads them (webOS 10.3.1, C5)

Readers were found by searching `/usr` and `/etc` for each key, so a reader
that builds the name at run time would be missed.

| Key | C5 value | Read by | Effect found |
|---|---|---|---|
| `option.dbgLogUpload` | true | `uploadd`, `PmLogDaemon` | Not in LG's menus (`ui.visible: false`). Once seen back on after a boot, with `uploadd` running 73 s in although its unit had been masked under `/run`. |
| `option.faultLogUpload` | false | `uploadd`, `remotediag`, `prosense`, `PmLogDaemon`, Settings, first use | Its description limits it to `KOR, USA`. |
| `option.usageCare` | true | Settings only | The Usage Care menu entry, which opens Family Care. Family Care's own code never reads it; its screen-time lock reads the `parentalControl` keys, and it has no network code. |
| `option.thirdPartyCookie` | `on` | the HbbTV plugin of WebAppMgr, Settings | HbbTV only. Values `on`, `off`, `onByUser`, `offByUser`. |
| `general.voiceLongDistance` | on | `voiceinput` | Off or on, no capture device was opened in Active or Active Standby; detection may run on the sound chip, so not settled. |
| `option.watchedListCollection` | `on` | none found (only `tvdataexchanger/spec.xml` names it) | Unknown. |

The CX has `voiceLongDistance` and `watchedListCollection` but none of the
other four. On both, `general.lmt` (Limit Ad Tracking) read on; the
advertising ID read `limitTracking: true` only after a reboot, while the
advertising service had not answered before it.

Others with no effect found:

- `option.webOSPromotionVideo` (on/off): nothing outside LG's settings
  definitions names it, on either TV.
- `general.homeAutoLaunchMode` (`full`) on the CX: no reader found.
- `general.powerOnScreen` takes only `todays` and `liveTv`, and only the
  broadcast service (`legacy-broadcast`) reads it.
- `hotelMode.enablePowerOnDefaultVolume` and `powerOnDefaultVolume` are set
  by LG's installation menu together with hotel mode itself. On the C5
  `audiod` reads the first; on the CX nothing outside that menu does. Not
  tried.

## LG host names in the firmware (webOS 5.6.2, CX; webOS 10.3.1, C5)

A search of `/usr` and `/etc` for names under `lgtvcommon`, `nextlgsdp`,
`lgtviot`, `lgthinq`, `ngfts`, `wiselg`, `lggalleryplus` and `lgsmartad`. None
of these was seen in a network capture; they are only what the firmware can
name.

- **Region prefixes.** Many names appear bare and with `aic.`, `eic.`,
  `eu.`, `kic.` and `us.` in front (`cdpbeacon`, `cdpsvc` and `wau` under
  `lgtvcommon.com`, `info.lgsmartad.com`), or as `aic-`, `eic-`, `kic-` and
  `qt2-` forms (`ngfts.lge.com`, the `lgthinq.com` services). A hosts entry
  blocks only the exact name, so the prefixed forms need their own lines.
- **Names held with a leading dot**: `.api.lgtviot.com` and `.lgtviot.com` on
  the CX, `.lgtviot.com`, `.buddy.lgtviot.com` and `.pnv.lgtvcommon.com` on the
  C5, which suggests the firmware puts a prefix in front at run time. Not
  confirmed.
- **CX only**: `fooddelivery`, `cpv` and `qt2-kic.imagesvc` under
  `lgtvcommon.com`. **C5 only**: the `nextlgsdp.com` names (`ibs`, `ibsstat`,
  `rdx2`, `qt2-US`), `dev-ruc-ngfts.tv.wiselg.com`, and `cpauth`,
  `qcardservice`, `rdl`, `wiseconfig`, `wiseresource` and `videoads` under
  `lgtvcommon.com`.
- **Both**: `nudge`, `recommend`, `rdx`, `homeprv`, `netflixvoice` and
  `videoacr` under `lgtvcommon.com`; `api`, `push` and `sports` under
  `lgtviot.com`; `ad`, `info` under `lgsmartad.com`.
- No `lggalleryplus.com` in either.

## Stale hosts copies across clock sync (C4, webOS 10.3.1)

On 12 November 2026, an OLED65C43LA running Glasshouse 0.143.1 with Everything
enabled held a correct 9,799-byte `/etc/hosts`. `getent hosts` answered `::`
for `de.nextlgsdp.com`, `eic.tv.wiselg.com` and `ngfts.tv.wiselg.com`.
Chromecast's running jail held an 8,104-byte ordinary copy, byte-for-byte the
pre-clock table, missing all 33 clock-delayed names. Its copy was dated six
seconds before the server reported the clock already valid and skipped the
grace period. A separate Python process chrooted into that jail resolved
`de.nextlgsdp.com` to public IPv4 addresses; the main hosts file blocked it.
This proves a resolver bypass through the stale copy, not which app caused
each earlier Pi-hole entry or that an HTTPS upload succeeded.

The running `lg.thinqai.adapter` and voice performer's jails held LG's
234-byte file with no blocker entries. YouTube's copy matched the current
table. Reboots can repeat the ordering: copying before the blocker starts
or the clock gate closes leaves a running app behind. Synchronization must
cover existing copies after each table change and the jailer's later resets,
including jails for background services.

Read-only owner checks of build `681736d5` on 13 November found all ten listed
jail hosts files equal to the TV's table, including Chromecast, ThinQ, voice,
YouTube and Netflix. `getent hosts` returned `::` for `www.ueiwsp.com`,
`de.lgeapi.com`, `de.nextlgsdp.com` and `eic.tv.wiselg.com`. These establish the
copies and the queried resolver's state at that time; they do not establish
that every running client consults them or prevent requests before startup.

## Regional service coverage

An owner's Pi-hole log reports `de.ibs.nextlgsdp.com`, `de.lgeapi.com`,
`eic.lgtviot.com` and `eic-connect-client.lgthinq.com` with Everything selected.
These are reported DNS lookups, not a project network capture or proof of a
successful connection. A hosts entry for `nextlgsdp.com` or `lgtviot.com`
cannot cover their subdomains.

The firmware string search above names `ibs`, `ibsstat`, the ThinQ API, push,
sports and buddy families, and LG's dotted and hyphenated regional prefixes.
[Own Your Glass's extracted SDX configuration](https://github.com/JulioFerrero/own-your-glass/blob/main/etc/blocklist-oyg.txt)
also identifies `ibs.nextlgsdp.com` and `ibsstat.nextlgsdp.com` as the
`ibis_secure` and `ibis_stat_secure` services, and names `common.lgthinq.com`
and `connect-client.lgthinq.com` for ThinQ. This establishes service names,
not the payloads sent by each regional endpoint.

Everything expands these service families with LG's known regional prefixes
and the TV's country; ThinQ Connect uses `aic-`, `eic-` and `kic-`. Generated
siblings are coverage derived from those patterns, not observed traffic on
every region's TVs. They remain in Everything because account, store and
ThinQ features may depend on them. New names under `nextlgsdp.com` keep the
existing wait for a valid clock. `lgtvonline.lge.com` remains the connectivity
check described below.

### Additional hostnames reported on the C4

On 13 November 2026 the same owner reported these names after updating main
and restarting the TV. DNS activity alone does not identify a request's
payload or prove that a connection succeeded. Post-startup checks of the
synchronization are described above; the earlier DNS activity does not identify
an individual app's resolver behavior.

| Names reviewed | Coverage and evidence |
| :--- | :--- |
| `de.nextlgsdp.com`, `de.lgeapi.com`, `eic.tv.wiselg.com` | Already in Everything. SDP and WiseLG names wait for the clock; stale jail copies can omit them after that wait ends. |
| `eic-ngfts.lge.com` | Added to Everything alongside `aic-ngfts.lge.com`; Home search's poster URLs above use this European host. |
| `www.ueiwsp.com` | Added to Everything alongside the bare domain; also observed alongside the device scans above. Blocking this cloud host does not stop the LAN PTR sweep. |
| `eic-ocp.lgtviot.com` | Added as an exact reported alias. A read-only string search on the C4 found `ocp.lgtviot.com` in `/usr/sbin/ocpservice`; this does not establish the regional endpoint's payload. |
| `eic-gfts.tv.wiselg.com` | Added as an exact reported alias, with the WiseLG clock gate. Its function has not been independently established. |
| `device-provisioning.googleapis.com` | Added to Everything: Google's FCM network documentation lists it alongside `mtalk.google.com`. The lookup does not identify which TV component used it. |
| `clients1.google.com` | Left out: Google lists certificate-revocation checks and app approval among its uses. No request path was captured on this TV. |
| `clients2.google.com` | Left out: Google documents both crash/WebRTC update logs and extension downloads here. No request path was captured on this TV. |
| `www.googleapis.com` | A later reported lookup; left out because Google documents shared APIs and connectivity probes here. The hostname alone does not establish telemetry. |
| `clients3.google.com`, `clients4.google.com` | Left out: shared Google services, including clock synchronization and crash reporting, rather than a dedicated LG tracking endpoint. |
| `tools.google.com` | Left out: Google documents update configuration for Omaha here. Its use on this TV is unverified. |
| `www.gstatic.com` | Left out: Google documents shared sign-in assets and connectivity probes here. |
| `clients3` | Left out: a bare label is a different query from `clients3.google.com`; its origin is unknown. |

[Google's FCM network requirements](https://firebase.google.com/docs/cloud-messaging/network-configuration)
identify the provisioning endpoint. Its
[Android Enterprise requirements](https://support.google.com/work/android/answer/10513641?hl=en)
describe the shared `clients` hosts, and the
[Chrome endpoint reference](https://support.google.com/chrome/a/answer/6334001?hl=en)
describes Omaha, static assets and connectivity checks. The
[Chrome proxy endpoint list](https://support.google.com/chrome/a/answer/14113552?hl=en)
also documents shared API, extension-download and logging uses. These describe Google's
platforms, not captured webOS request paths. Earlier reported
`connectivitycheck.gstatic.com` and `www.google.com` remain outside the list as
connectivity/shared service hosts. The earlier `lgtvonline.lge.com` exclusion
still applies. Owners can add exact names to a custom
list, with the risk of breaking services that share them; Everything is not a
firewall or a wildcard DNS policy.

### Content Store interface and recommendations

On 13 November 2026 the C4 owner also reported `de.app.lgwebostv.com`.
[Life's Good Without Spying's Content Store list](https://github.com/lewisdoesstuff/lifesgoodwithoutspying/blob/0057ce44d5b4494ad85cf5975d599c58d5f25871/app/init/blocklist.d/32-lgrecommends.txt)
identifies `app.lgwebostv.com` as the store interface and
`lgrecommends.lgappstv.com` as app recommendations. It lists both bare hosts
and 71 country variants of each, and reports store errors 202 or -102 when
blocked. This is that project's evidence; the C4 lookup does not establish
its request path or payload, and the other variants were not captured on it.

Both families are blocked only in Everything, using the bare host and saved
TV country, or the existing fallback countries before it is known. No LG
region prefixes are inferred for these families. They do not carry the known
SDP clock endpoints, so they are blocked before clock sync too. The store's
request-log family, `elastic.lgwebostv.com`, remains in Ads & telemetry.

### WiseLG names beyond the reported alias

The existing list generates `tv.wiselg.com`, LG's dotted regional names
(`aic.`, `eic.`, `kic.`, `eu.`) and the TV's country, and blocks
`ngfts.tv.wiselg.com`. The owner's `eic-gfts.tv.wiselg.com` is a separate
hyphenated name; neither the bare host nor `eic.tv.wiselg.com` covers it.
The firmware search above also found `dev-ruc-ngfts.tv.wiselg.com` on a C5
running webOS 10.3.1. It is now an exact Everything entry, with the same clock
gate. Its presence in firmware does not establish use on the owner's C4.
Other guessed `gfts` or `ngfts` regional and development combinations are not
added without a firmware name or traffic report. No exhaustive inventory of
all WiseLG subdomains has been established.

### Additional categorized domain coverage

[Life's Good Without Spying's domain lists at `0057ce44`](https://github.com/lewisdoesstuff/lifesgoodwithoutspying/tree/0057ce44d5b4494ad85cf5975d599c58d5f25871/app/init/blocklist.d)
identify additional SmartAd, ACR, APM, Home, ThinQ, SDP and LG Channels endpoints.
This is upstream classification and reported resolution testing, not a capture
establishing the payloads or users of every name on a Glasshouse test TV. The
upstream [MIT notice](../licenses/lifesgoodwithoutspying-MIT.txt) is retained.

Glasshouse adds SmartAd's country family, regional ad/video-ad and second beacon
families, the legacy `lgad.cjpowercast.com`, Alphonso's `ad-inserter` and
`config-overlay-ads`, `lgads.tv`, `tracking.lgtvsdp.com` and dedicated APM names
to Ads & telemetry. Home configuration/recommendations, additional ThinQ
services, OCP and common push remain Everything-only because they can carry
features as well as reporting. LG Channels' exact LG, Pluto and Xumo names
also belong only to Everything, including the shared analytics name
`tags.tiqcdn.com`; this can affect related Pluto features.

Country and regional families use bounded prefix generation rather than the
upstream list's full country enumeration. Home uses the bare names and
`aic`/`eic`/`kic`; additional RUC and development aliases are exact entries.
Generated siblings are inferred coverage, not traffic observed on every region.
The classification does not import generic shared Google or streaming domains.
Firmware-update names remain under the existing separate update-block switch.

The SDP list documents `af`, `as`, `la`, `me`, `na` and `eu7` macro-region names
and these `country7` names: `au`, `br`, `cn`, `hk`, `id`, `il`, `jp`, `kr`, `my`,
`sg`, `tw`, `us`, `vn` and `za`. Glasshouse includes only the saved country's
documented variant, or applicable fallback countries before it is known.
It does not infer a variant for every country: no `de7` or `gb7` is listed.
Those names and the exact `ruc.tv.wiselg.com` also remain reachable until the
existing clock gate closes. Unlike the upstream project's fixed 60-second
SDP delay, this gate requires valid time.

The C4 owner subsequently reported testing the expanded coverage with no
functional problems observed so far. Domains and the LAN-wide scan still
appeared in Pi-hole during boot; no further queries were observed after
Glasshouse was fully started during that test. This does not identify the
requesting processes or establish the behavior of other TVs and webOS versions.

## Report and store log hosts (C4, webOS 10.3.1)

- **sdx uploads reports to `rdx2.nextlgsdp.com`.**
  `com.webos.service.sdx/getRdxServerUrl` answers
  `https://US.rdx2.nextlgsdp.com/rdx/9.0.0/` on a US C4, so the older
  `rdx2.lgtvsdp.com` names no longer cover it. It is a different name from
  `us.nextlgsdp.com`, which sdx signs in to and the Content Store uses.
- **The Content Store logs its requests to `elastic.lgwebostv.com`.** LG's
  store frontend (`com.webos.app.discovery`, loaded from LG's servers) posts
  to `<first label of its API host>.elastic.lgwebostv.com/logs/<type>`:
  `us.` on a US TV, with `st` and `qt` test hosts mapped to `qt2`. Each post
  carries the TV's wired MAC address and a request id, and the request logs
  also carry the device platform, language, SDK version and FCK headers. It
  is fire-and-forget, and with it sinkholed the store still opens and lists
  apps.

## ACR on a CX (webOS 5.6.2)

- **`acr2` starts on demand.** Its D-Bus service file is `Type=dynamic`, so
  any call to `com.webos.service.acr`, such as a status query, starts it. A
  running `acr2` is not a sign ACR is on. Idle, it used 0.08 s of CPU in about
  15 minutes, 3.5 MB, and only bus sockets, with `libvtcapture` mapped and the
  Alphonso library (`libalphonsosolution.so`) not.
- **What starts it on a stock TV.** The activity manager's
  `/etc/palm/activities/com.webos.service.acr/activity-com.webos.service.acr.start.json`
  ("Start ACR service when TV on") calls `acr/startAcr` once
  `bootManager/getBootStatus` reports `rest-boot-done`. LG's input app
  (`com.webos.app.inputcommon`) and the `com.webos.app.acr*` apps call the
  service as well; in `/usr/sbin` only `livepick-plus` names it.
- **With Live Plus off it does not stay running after boot.** On a CX with
  `livePlus` off and the ACR consents off, `acr2` was not running 15 hours
  after boot, and its data folder has no record of a run. Its strings include
  a `Quit` path, the eula check it logs (`generalTerms`, `livePlus`, `IBA`,
  `DPA`), and an activity `acr_wake_up_by_liveplus_on` ("ACR service as
  dynamic for live plus menu"), which reads as a trigger to start it again
  when Live Plus is switched on. That it ran and quit was not seen: the
  activity list was not readable and nothing was logged.
- **Started by a call, it stays.** On the same CX a single
  `getACRSolutionStatus` started it (answer `ACRSolutionStatus: false`), and it
  was still running 5 minutes 20 seconds later: no CPU time, 3.5 MB, 8 sockets,
  no `/tmp/acr.xml`. A SIGTERM ended it, and nothing started it again within
  30 s. So a status query undoes what switching Live Plus off achieves until
  the next reboot; Glasshouse's Privacy panel asks it only while it runs.
- **Started that way, it collects nothing.** With Live Plus and
  `acrOnAllowed` off, an `acr2` started by `getACRSolutionStatus` was watched
  for 2 minutes: no CPU time, 5 threads throughout, `libvtcapture` mapped and
  the Alphonso library not, no network sockets (8 local bus sockets), no
  `/tmp/acr.xml`, `getVideoCaptureStatus` `stopped` with `captureSpeed` 0, and
  `ACRSolutionStatus` false at the start and the end.
- **`/tmp/acr.xml` is a downloaded configuration**, not a switch. Its strings
  in `acr2` are "[Configuration] Initialize : downloading config file", with
  `/mnt/lg/cmn_data/acr.xml` as a fallback that does not exist. On a CX and
  the C5 it read `ACR_On="true"`, audio capture and `send_data` true while
  ACR reported itself stopped. Rewritten to false, it was true again about
  30 s later and stayed false after a second rewrite; what wrote it back was
  not found. It was gone after a reboot on the CX, and still there on the C5.
- **ACR switched on** (`livePlus` on, `acrOnAllowed` on) changed nothing in
  3 minutes: no Alphonso library loaded, `getACRSolutionStatus` false,
  capture stopped, no network sockets, no `/tmp/acr.xml`. No input had a
  signal.
- **Why it went no further:** traced over a restart of `acr2`, it reads the
  country, `eulaStatus`, `livePlus`, the device name, sdx `getServer`
  (Production) and `getPublishFlag` (true), then asks
  `com.webos.service.sdx/getDeviceAuthenticationStatus`, gets
  `isDeviceAuthenticated: false, provisioningCompleted: false`, and stops.
  Whether that was the network consent being off, the hosts block, or both
  was not tested.
- `/etc/pmlog.d/acr.conf` points the `acr` context at `/var/log/acr.log`,
  which is never created; even at debug level nothing reached
  `/var/log/messages`.

## LG's other privacy daemons with the consents off (webOS 5.6.2, CX)

On a CX with every ad, voice, diagnostics and marketing consent off,
`acr2` is the only one of these that the consents keep from running. The
others start whatever the consents say, and sit idle:

| Daemon | Started by | After 16 hours |
|---|---|---|
| `admanager` | activity `com.webos.service.admanager.start`: `admanager/start` once `connectionmanager` reports the internet up; also on demand (`Type=dynamic`) | running, 1 s CPU |
| `adoverlay-service` | activity `com.webos.service.adoverlay.start`: `startAdoverlay` at `rest-boot-done`; also on demand | running, under 1 s CPU |
| `livepick-plus` | activity `com.webos.service.livepickplus.start`: `livepickplus/wakeup` once the internet is up | running, 1 s CPU |
| `voiceinput`, `voiceconductor`, `nlpmanager` | systemd units | running; 14 s, 1 s and 42 s CPU |

None had a network socket open. None of their start activities names a
consent, so there is no consent to switch off that stops them; what keeps
`uploadd`, `rdxd`, `nudge`, `contentminer` and `remotelogger` stopped is
Glasshouse's background services switch, which masks their units.
Glasshouse calls only `admanager` (the advertising ID, its reset and cookies)
and `voiceinput.sound` (the microphone switch), and asks either only while
it runs.

## The microphone switch (webOS 10.3.1, C5)

The C5 has a far-field microphone (`tv.model.supportFarFieldVoice`: "on with
switch"; `WoV PDM Mic` on ALSA card 1) and a switch for it on the TV.
`voiceinput.sound/getMicSwitchStatus` reads the switch as a GPIO level:
`high` is on, `low` off. Flipping it off logged "MIC SWITCH Status Changed:
1 -> 0", took ThinQ's voice activation off with reason "Mic Switch", and
showed a toast saying the microphone is off. Before the flip, in Active
Standby, voice activation was already off with reason `tvPowerState`, so
wake-word listening does not run in standby.

## WebKit 538.2 requires -webkit- prefixes for flexbox and transforms (webOS 2.2.3, 55UH600V)

webOS 2 runs WebKit 538.2. Unprefixed CSS `display: flex`, `flex`, `align-items`,
and `justify-content` are ignored; flex containers and items fall back to block
layout unless given `-webkit-flex` and `-webkit-` prefixes. Without them, an
item with `position: absolute` children and no in-flow height collapses to 0 px.
CSS transitions and transforms similarly require `-webkit-transition`,
`-webkit-transform`, and `element.style.webkitTransform` in script (#746).

`height: 100%` on that flex item does not rescue it. Chromium 53 (webOS 4, a
B8 and a C9) and WebKit 538.2 (the 55UH600V on 0.122.1) both count it as no
height, so the TV app's row list collapsed to 0 px: on webOS 4 nothing showed
in 0.121.0 and 0.122.0, and on webOS 2 only the right-hand explainer. The list
now has no height of its own and is stretched to its row, and the page sets
it in pixels where an engine still leaves it at 0.

On the B8 the TV app's page, kept in memory, went on showing the old layout
after the server was updated, until the TV restarted: it came back without the
`webOSRelaunch` event that reloads it. The page now also reloads when
`/api/caps` reports a server version other than the one it loaded with.


## Installing Glasshouse's own package (G3, webOS 9.2.2)

- `appInstallService/dev/install` with `ipkUrl` set to a local `.ipk` of
  `io.github.rorygallagher2024.lg-webos-dashboard` replaced the app in about
  1.5 s, with the server, run from `/var/lib/tvweb`, left running. The package
  has no services, so nothing lost root.
- The app was open at the time and the install closed it; the TV went back to
  Home.
- Network-input key codes (`networkinput/test/sendKeyCode`) did not reach the
  Glasshouse app's page; key events written to the remote's input device
  (`LGE RCU`) did.

## Glasshouse Home's first load after a cold start (C2, webOS 9.2.2)

Opened as the boot hook opens it, 30 s after a reboot, Glasshouse Home's page
waited for the server, which answered at 41 s, and the view's first heartbeat
came at 50 s: about 9 s from the server answering to the view drawn. The
first Home press after a reboot took up to 13 s on a CX (webOS 5.6.2), so a
fixed wait from the server's start is too short for slower TVs; the page's
own requests to the server show it is running.

## LG's cloud and its uploads on webOS 11.2 (OLED77C5PUA, firmware 43.21.31)

- **The service platform is `tv.wiselg.com`.** sdx's server list,
  `/mnt/lg/cmn_data/sdp/sdx/server_addr_version.conf`, has one block, `11.0.0`,
  naming `tv.wiselg.com` (and `tv.wiselg.cn`) for every service: `domainType`
  `default` services (`sdp_auth`, `sdp_init`, `sdp_common`, `sdp_logging`,
  `sdp_home`) are reached as `<country>.tv.wiselg.com`, `ric` services
  (`sdp_apps`, `sdp_search`, `sdp_nlp`, `ibis_secure`, `ibis_stat_secure`,
  `rdx_secure` at `rdx/10.0.0/`, `nudge_log_secure`, `cdpbeacon_secure`,
  `lgshoplog_secure`) as `<region>.tv.wiselg.com`. `getServerUrl` answered
  `http://US.tv.wiselg.com` and `getRdxServerUrl`
  `https://AIC.tv.wiselg.com/rdx/10.0.0/`; `appInstallService`'s `serverInfo`
  names `http://US.tv.wiselg.com`. `lgtvsdp.com` and `nextlgsdp.com` are not in
  the list. `systemTimeSource` is `sdp`, so the clock comes from these hosts.
- **uploadd is started by the bus, not its unit.**
  `/usr/share/luna-service2/services.d/com.palm.uploadd.service` is
  `Type=dynamic`, so a call to it runs `/usr/sbin/uploadd -v` whatever
  `uploadd.service` is masked to; PmLogDaemon, faultmanager, prosense, rdxd,
  alwaysready, arccontroller, iot-proxy and remotediag name it. With its unit
  masked, it was found running 64 to 76 s after each of four boots and stopped
  by the server's first check. It names no host: it asks sdx for
  `getRdxServerUrl`, `getServerUrl`, `getHttpHeaderForServiceRequest` and
  sends through `sdx/send`. It reads `option.dbgLogUpload` (true from the
  factory) and `option.faultLogUpload` (false); PmLogDaemon, prosense and
  remotediag read `faultLogUpload`. `/var/spool/uploadd/pending`,
  `/var/spool/rdxd` and `/var/log/reports/librdx` were empty with rdxd masked.
- **adlogservice.** `/mnt/lg/cmn_data/adlogservice/data/adlogservice.enc` is an
  encrypted Python script (`script_version` 0.38, with a `backup/` record from
  August), run by `com.webos.service.lsa` (`Type=dynamic`, which reads
  `generalTermsAllowed`, `sdx/getHttpHeaderForServiceRequest` and the power
  state). Its `adlogservice-config.json` enables it on `generalTermsAllowed`
  alone. Its bytecode names `aic.api.adts.lgtvcommon.com/api/v2/advertisement`,
  `https://{}{}.tv.wiselg.com/authr5`, `mac`, `app_id` and `channel`. Neither
  host is in the tested blocklists of earlier releases.
- **remotediag** (`/usr/sbin/remotediag`) names `rone-aic.lge.com`,
  `rone-eic.lge.com`, `rone-kic.lge.com`, `rone-saic.lge.com` and `rone-tv-*`
  siblings, and LG-internal addresses. Its unit has
  `ConditionPathExists=/mnt/lg/cmn_data/remoteDebug/remoteDebug.sh`, absent
  here, so it does not run.
- **remotelogger** (`/usr/sbin/remotelogger`, running since first boot) names
  no host or URL and holds one local socket; its strings name `/var/log/crashd`,
  `/dev/mem`, `/dev/kmsg` and `/proc/thermalinfo/soc_temperature`.
- **The updater** (`/usr/sbin/update`) checks `https://snu.lge.com/...laf`
  (`snu-dev.lge.com` and an IP for test), which the Homebrew Channel's update
  block covers; `http://nsu.lge.com:5100/` is the download CDN it uses after a
  check answers (`responseUpdate.cdnUrl`). On a C2 (webOS 9.2.2) the hub
  launches it on demand from the D-Bus service file
  `com.webos.service.update.service`; `update.service`, wanted by
  `webos-mbd.target`, only pings it once. On a B8 (webOS 4.4.3) the upstart job
  `update` runs it at `minimal-boot-done`, with no respawn.
- **Automatic standby.** `time.automaticStandBy` in the settings service, in
  hours: `0`, `2`, `4`, `6` or `8`. `nopd` counts it from
  `/etc/palm/nop-conf.json`, with a message 5 minutes before and an alert 1
  minute before. It read `8` on a C2 (webOS 9.2.2) and `4` on a B8 (webOS
  4.4.3).
- **No preload list in configd.** `com.webos.service.preloadmanager.supportAppList`
  is a missing config; `preloadmanager/getPreloadPolicy` answers the list, with
  the same fields (`id`, `isEnabled`, `isAllowed`, `requiredMemory`,
  `preloadMode`, `preloadType`, `staticPriority`), naming LG Channels, Home,
  HDMI 2, YouTube, the browser, Prime Video and Live TV; sam's log shows the
  preload manager launching them at each boot. The allow list is
  `/var/preferences/webos-preload-manager-conf.json` (`version` 3).
- **Other hosts in the firmware, not telemetry.** `lgtvonline.lge.com` is
  connman's online check (`/etc/connman/main.conf`); `www.lge.com` and
  `dlnadevicename.lge.com` are UPnP and DLNA descriptions; `hlm.lge.com`,
  `dokdo.lge.com`, `wam.lge.com` and `collab.lge.com` are LG-internal
  references in configuration; `lgthinq.com`, `lgeapi.com` and `lgtviot.com`
  are the ThinQ account and IoT cloud (accountmanager, iot-client, iot-proxy,
  the Matter service).
- **No `/etc/issue`.** The release is in `/etc/starfish-release`
  (`Rockhopper release 11.2.0-2901 (queue-qilian)`), `/etc/os-release`
  (`VERSION_ID=11.2.0`) and `/var/run/nyx/os_info.json`; the kernel is
  6.12.44, 64-bit, with 32-bit userspace.
- **Usage events stay in `/var/log/messages`.** pqcontroller writes
  `NL_PICTURE_PERIODIC_REPORT` (picture mode, backlight, `zip_code`, the app)
  and sam `NL_APP_LAUNCH_BEGIN`; lginput2 logs each remote press. With the
  uploaders stopped these go nowhere.
- **LG switches `dbgLogUpload` on at boot.** `/etc/palm/defaultSettings.json`
  has it false, yet it was true again after every start, with
  `/var/luna/preferences/option` rewritten at boot. PmLogDaemon's strings have
  the mechanism: `dbgWhitelist_update` asks sdx's `rdxdev_secure` service
  (`fileInfo?version=`, on `tv.wiselg.com`), downloads `dbgWhitelist.enc`
  through the download manager into `/mnt/lg/cmn_data/whitelist/` (version 6
  here, `dbglogversion`), and writes
  `{"category":"option", "settings":{"dbgLogUpload": %s}}` from the answer;
  "UserReport Off" writes `faultLogUpload` false. uploadd subscribes to both
  keys and answers "isDbgLogUpload flag is false" while it is off. A write of
  false from the dashboard held until the next boot only.

## C9 CEC receiver detection without the newer ARC service

On an OLED65C9PUA, webOS 4.10.2/05.50.00, the 0.130 Audio view had no receiver
name while audible DTS-HD-to-PCM 5.1 continued at Sonos. The firmware returned
Service does not exist for `com.webos.service.arccontroller`, Unknown method
for audio/tv/getAudioInputProperty, and exposed none of the newer
`/proc/lgtv-driver/audio` files. `com.webos.service.eim/getAllInputStatus` did
report `arcDevice: true` and a connected HDMI 2 with one SIMPLINK audio system
(`cecpDevType: 5`) named Sonos Arc.

The receiver reader can identify that unique connected CEC audio system and
its port without assigning it an active return-channel type or codec list.
Ambiguous, disconnected, non-audio or failed replies do not supply a fallback.
A targeted read-only diagnostics deployment identified Sonos Arc on HDMI 2,
retained the native HAWK2 DTS advertisement and six-channel source metadata,
and the owner confirmed continued audible Multichannel PCM 5.1. All
calibration-file hashes, white balance, OLED protections and HDMI EDIDs matched
the pretest baseline. The TV app was not opened on the TV during the disc.
## Where a cold start's time goes (B8, webOS 4.4.3; C2, webOS 9.2.2)

Uptime in seconds from LG's `NL_APP_LAUNCH_BEGIN` and `NL_VSC` lines in
`/var/log/messages`, the boot hook's log and the server's log:

| | B8 | C2 |
|---|---|---|
| Home pressed, the view on screen (webOS 4) | 25.6, 28.1 | - |
| webosbrew runs the boot hook | 41 | 23 to 26 |
| Server listening, with the hook's 5 s wait | 50 | 40 |
| Server listening, without it (#1171) | 43 | 29 |

On webOS 4 the Home key opens the view before webosbrew runs the hook, and the
view only shows the Glasshouse mark until the server answers. webosbrew's own
start-up script decides when the hook runs; Glasshouse cannot move it.

Once the server answered, the view's first catalogue took 7.9 s on the B8
and 6.6 s on the C2, against 0.75 s and 0.35 s on later requests. Every
child process start waits its turn 150 ms apart for the server's first 30 s
(`lib/children.js`), so the catalogue's luna calls queued behind the
start-up reads, and the route also waited on two uncached calls from
`status()`, 3.7 s of the B8's 7.9 s. Answered from the lists saved in
`home-lists.json`, it took 0.1 s on the B8 and 0.02 s on the C2.

Loading every module in `server/lib` takes 0.9 s on the B8 (node 0.12.2),
and node itself 0.4 s; neither is worth shortening.

**What the boot hook spent its time on** (C2, webOS 9.2.2, Glasshouse Home on,
22 December 2026). Uptimes in seconds, from marks written into the hook:

| Step | At |
|---|---|
| The hook starts | 26.7 |
| sam's reread asked for | 26.9 |
| sam reports Glasshouse Home | 29.2 |
| LG's Home found and stopped | 33.0 |
| The hook ends | 33.3 |

Finding LG's Home ran `tr` and `grep` for each of some 250 processes: 3.8 s, or
1 s on the same TV once started. One `grep -l` over all of them takes about 10 ms.
The server was started only after all this. Started before it, with the single
search, the server listened at 28 to 31 s instead of 33 to 36 s. sam opened LG's
Home if asked for Home between the mount and the reread, so the server leaves
Home alone until the hook has finished (`lib/boothook.js`).

**What a page can open before the server is up** (22 December 2026):

- An app of Glasshouse's own (`com.tvweb.home` on the B8, `com.tvweb.homeinput`
  on the C2) opens apps and inputs through `PalmServiceBridge` and
  `applicationManager/launch`: on the B8 48 s into a cold start with the server
  held back, on the C2 31 s in, 13 s before the server listened.
  `getForegroundAppInfo` is denied to it on the B8.
- A page under `com.webos.app.home` (webOS 9.2.2) gets no answer to any call,
  and sam logs no launch. LG's Home is native and has no web app role.
- On the B8 a `file://` page loads pictures from its own folder only.
- The B8 pauses the timers of a page no longer in front, so it cannot report
  what was opened. `com.palm.webappmanager/listRunningApps` still lists it with
  its `webprocessid` (both TVs).
- Uptimes: the C2 opened the input it starts on at 21 to 23 s; the boot hook
  began at about 28 s and the server listened at 35 to 44 s.

## Paired Bluetooth audio devices (55UM7290PTD, webOS 4.10.2)

Read only, from `luna-send`:

- `com.webos.service.btaudiosrc/getPairedDevices` with `{}` answered
  `returnValue: true`, a `count` and `devices`, each with `address`, `name`,
  `state` and `type`. The two paired devices, a soundbar and earbuds, were both
  `type: "bt_audio"`; the one in use was `state: "connected"` and the other
  `"disconnected"`.
- `getConnectedDevice` with `{}` answered `connected: true` and the connected
  device's `name`.
- `getDeviceStatus` with `{}` was refused as not matching its schema; the
  request it wants has not been found.
- The service's permission list names `connect`, `disconnect`,
  `getDeviceStatus`, `getConnectedDevice`, `getPairedDevices`,
  `removePairedDevice`, `startDiscovery`, `cancelDiscovery` and
  `notifyUserSelection`, among others.
- Both `disconnect` and `connect` with `{address}` were tried through the
  dashboard's Bluetooth endpoint. Each answered `returnValue: true` before
  `getPairedDevices` reported the new state. Refreshing confirmed the soundbar
  disconnected and then reconnected; `getConnectedDevice` named it again.
  The other paired device remained disconnected. This verifies the request
  shape on this firmware, not on other webOS versions.
- After reconnecting, `audio/getSoundOut` again reported Bluetooth output and
  the same volume, but mute was off rather than its original on state. Mute
  was restored after the test. Audible playback was not checked.
- `startDiscovery` with `{ "subscribe": true }` answers `{ returnValue: true,
  timeOut: 90 }`, then one `{ state: "started", device: { address, name, type } }`
  for each device it hears, `type: "bt_audio"` for speakers and headphones
  (B8, webOS 4.4.3; C2, webOS 9.2.2). `cancelDiscovery` ends it. A
  `startDiscovery` sent straight after a `cancelDiscovery` was once refused on
  the C2 with error 1005, "The Bluetooth adapter(local device) is not ready".
- `connect` with the `{address}` of a device the scan found pairs it, then
  connects it: earbuds in pairing mode paired and connected on a C2, as in
  LG's own device selection. The binary's strings ("Try to Pair", "No
  discovered device. Check in paired list") show `connect` looks in the
  discovered list first.
- A device that is off reads `connecting` in `getPairedDevices` for over 12 s
  after `connect` before going back to `disconnected` (B8).
- On an OLED65C9PUA (webOS 4.10.2), the `bt_soundbar` setting corresponds
  to the `mastervolume_ext_speaker_bt` scenario from `com.webos.audio/getVolume`
  while headphones play. The scenario names the active route. The settings
  service takes the setting key.
- On the C2, connecting switched the sound output to `bt_soundbar`, showed
  LG's toast, and 2 s later `getSystemSettingValues` for `pictureMode` listed
  `game` as `visible: false`; the picture mode changed, to `normal`, with a
  second toast. Game Optimizer was offered again once the device
  disconnected.
- `removePairedDevice` takes `{address}` and answers error 1011, "There is no
  device in paired list", for one that is not paired (C2).
- `notifyDeviceSelectionMenuEntered` and `onDeviceSelectionMenu` refuse `{}`
  and the payloads tried as not matching their schema; scanning works without
  them.

## Children that abort before exec (A1, webOS 6.5.3)

On an OLED55A19LA (firmware 03.53.45, node 8.12.0), a child process can die
of SIGABRT between fork and exec, printing ``uv_close: Assertion
`!uv__is_closing(handle)' failed`` to the parent's log. A child started from
inside another child's exit callback aborted every time; the same call a
turn of the event loop later (`setImmediate` or `setTimeout 0`) did not. At
server start, the first `iptables` call aborted on every start tried, even
with that wait. execFile reports such a child with `err.signal` set and
`err.killed` false, which tells it apart from one killed by its own timeout.
The debugger rule in `devtools.js` tries an aborted call once more.

Issue [#1248](https://github.com/rorygallagher2024/glasshouse/issues/1248)
shows the same assertion on an OLED65CX9LA, from the curl or wget the
IPTV worker starts: the worker itself goes on and reports the failed
download. A job's later downloads start from the previous one's exit
callback, the case that aborted every time, and its first is the process's
first child, as the first `iptables` call at server start was. The worker
waits a turn before each one and tries one aborted before any of its body
arrived once more.

A CX (OLED55CX3LA, webOS 5.6.2, firmware 04.64.00, node 8.12.0, libuv
1.19.2) aborted 24 luna calls in 45 minutes. A core of such a child shows
why: LG's node registers a fork handler, not in libuv itself, that takes
`uv_default_loop()`, calls `uv_close` on its handles and sets up its signal
and async handles again. A handle already closing at fork time fails the
assertion. A child that has just exited is one: node closes its process
handle in the exit callback, and the close completes in the loop's closing
phase. `setImmediate` runs before that phase, a timer after it. Of 900
`/bin/true` starts, three running at a time, each started from another's
callback: 9 aborted started at once, 8 from `setImmediate`, none from
`setTimeout(fn, 0)`. Every start through `lib/children.js` now comes from a
timer. A start that does not go through it can still abort.

On 0.192.0 a G1 (OLED65G13LA) still logged five of these in 1.4 s (#2609):
only the luna calls and a few others went through `lib/children.js`, and about
40 starts of one-shot programs did not (`systemctl is-active` for each
service, `du`, `df`, `ps`, `dmesg`, curl, the bind mounts). They now go through
`children.execFile`, which starts each from a timer and starts it once more if
it still aborted.

## Source EDIDs after sam restarts (55UP77006LB, webOS 6.5.3)

LG's HDMI input service, `/usr/sbin/extinput-integration`, subscribes to
`com.webos.service.applicationmanager/getForegroundAppInfo` once, from
`AdapterApplicationManager::initialize`, and nothing subscribes again. When
sam is killed and comes back, the service keeps an empty foreground app:
its log printed `[getForegroundAppId] :: appId : ` while sam itself reported
`com.webos.app.hdmi1`. `convertAppId` maps an unmatched id to app type
`0x0d`.

`EdidControl::decideEdidType`, run with port `0xff` when an input's audio
format setting changes, takes the input from the app type and accepts only
types 7 to 10. Otherwise it logs `[SKIP] Don't update EDID [Cause : Invalid
App type] [app type : 0x0d]` and leaves the input on its basic EDID. With
the service subscribed, the same change logged `Convert HDMI port index :
'255' => '1'` and `request HDMI(1) edid update [type : 2]`, and HDMI 1's
Bitstream EDID changed from checksum `(48,ba)` to `(48,2b)`; PCM stayed
`(48,8e)`.

With Glasshouse Home's boot hook restarting sam (webOS 5 and 6), an Apple TV
on HDMI 1 sent only PCM all day, which the TV passed on as PCM to an eARC
soundbar (`KHAL_AUDIO_SNDOUT_eARC_OutputType ... codec_type 1`). After
`systemctl restart extinput-integration` it sent MAT (`StartDecoding ADEC1
type MAT`), passed through over eARC (`codec_type 7`), and reported Atmos
available. Nothing requires the unit; restarting it with HDMI 1 in front
re-wrote that input's EDID and hot-plugged it, and the app stayed in front.

## No remote key filters on webOS 3 (60UJ6519-ZA, webOS 3.9.3)

- Neither `/usr/lib/qml/KeyFilters`, `/usr/lib/qt5/qml/KeyFilters` nor any
  `KeyFilters` folder under `/usr/lib/qml` exists, and configd has no
  `com.webos.surfacemanager.keyFilters` (`missingConfigs`, "No Entry Found").
  Every Home press opens LG's ribbon (#1222).
- The remote's Home is `IR_KEY_HOME`, 781 in `/usr/share/X11/xkb/keycodes/lg`
  (773 as an evdev code), which LG maps to `Qt::Key_Super_L`, the key evdev's
  125 (`KEY_LEFTMETA`) also gives. The same table is on webOS 4 and 9.
- On a B8 (webOS 4.4.3), 773 written to the remote's input device
  (`LGE RCU`, `event1`) reaches a reader of that device but opens nothing in
  the compositor; 125 written there opens LG's ribbon.
- Read from the remote, a press opens Glasshouse Home about a second after
  LG's ribbon, which shows each time, Glasshouse Home open or not; its tiles
  were up 3.3 s after the ribbon (0.142.0, #1222).
- `surface-manager` holds `/dev/input/event0` to `event8` open, and
  `/dev/uinput` for writing. The input devices are `CHECK INPUT` (`event0`),
  `LGE RCU` (`event1`), `Bluetooth-manager` (`event2`) and `LGE M-RCU -
  Builtin [0]` (`event3`, also `mouse0` and `js0`, the Magic Remote's pointer).
  `/dev/uinput` is there (`crw-------`, root). Taking Home before the ribbon
  would need `EVIOCGRAB` on these and every other key written back through
  uinput; the TV's Python is a stripped 2.7 with no `fcntl` module, and node
  has no `ioctl`, so it would need a native program.
- The Magic Remote is two devices with the same capabilities, `LGE M-RCU -
  Builtin [0]` and `[1]` (a 60UJ6519-ZA and a 49UJ6200-UA, #1522; a B8 on
  webOS 4.4.3 too). Home Helper's relay holds `[0]` with `EVIOCGRAB` and
  writes every other event into `[1]`, with no `/dev/uinput`: on the
  60UJ6519-ZA, Home then opened Glasshouse Home with no ribbon, and the
  pointer, D-pad and volume kept working (#1222). `native/homerelay` is
  Glasshouse's adaptation of it.
- The standard IR remote (`LGE RCU`, Home = 773) has no sibling of its own, and
  `surface-manager` ignores both `CHECK INPUT` and newly created `/dev/uinput`
  devices. `LGE Simple Premium` (present on both the 60UJ6519-ZA and the
  49UJ6200-UA) is read by `surface-manager` from boot and carries nearly every
  IR key including OK (28), missing 33 keys (mostly teletext/service keys,
  `QMENU` 793, `FLASHBACK` 772 and `PIP` 794). Grabbing `LGE RCU` and writing
  supported events into `LGE Simple Premium` — briefly dropping the grab and
  re-injecting unsupported keys into `LGE RCU` until key-up — lets the IR
  remote open Glasshouse Home without LG's ribbon too (#1222).
- After waking from Quick Start+ suspend on webOS 3.9.3, `homerelay` could hit
  its 2 s keepalive timeout before Node sent the next `P` (`EXIT 20`), leaving
  Home ungrabbed for ~3 s until restarted; detecting a >1 s jump in
  `CLOCK_BOOTTIME` between loop turns grants a 10 s grace window (#1222).
- `/usr/lib/qml` does not exist; `/usr/lib/qt5/qml` has `WebOSCompositor`,
  `FavoriteChannels` (whose `SuperRibbon` names the ribbon) and LG's other QML
  modules.

## Separate screen saver previews (OLED55CX6LA, webOS 5.6.2)

The developer install service accepts a hidden `type: qml` app. SAM runs its
`main.qml` through `qml-runner`. A `Loader` can load a packaged screen saver's
window from that app's own folder. With the preview app's ID and window type
`_WEBOS_WINDOW_TYPE_OVERLAY`, the window appears over Glasshouse Home while
the foreground app remains Home. A hidden Web app with `defaultWindowType:
overlay` behaves the same way. Closing either app removes its overlay
without a change to the foreground app or the system screen saver's mount.

On an OLED65B8SLC (webOS 4.4.3), `appInstallService/dev/install` writes the
`type: qml` preview app to `/media/developer/apps/`, but SAM rejects it as
`Unsupported Application Type` (`launch` answers `not exist`). Launching
`/usr/bin/qml-runner --main <preview-app>/main.qml` directly with
`XDG_RUNTIME_DIR=/tmp/xdg`, `QT_QPA_PLATFORM=wayland`,
`QT_WAYLAND_SHELL_INTEGRATION=webos`, and
`QT_WAYLAND_HARDWARE_INTEGRATION=wayland-egl` draws the `_WEBOS_WINDOW_TYPE_OVERLAY`
window above the active source cleanly, and `SIGTERM` closes it.

## A web app as the screen saver (OLED65C5PUA, webOS 10.3.1)

Measured on 5 November 2026, with LG's screen saver app's folder bind-mounted
over by Glasshouse's staged copy, its `appinfo.json` changed from `type: qml`
to `type: web` and `main` to `web/index.html`, `defaultWindowType:
screenSaver` kept.

- **sam takes the type change.** The block and release of the one app that
  moves it between Flutter and QML (`blockSystemApp`, `releaseBlockSystemApp`)
  also moved it to `web`, without restarting sam.
- **The web app manager runs it as the screen saver.** Launched through
  `com.webos.applicationManager/launch`, the page drew full screen over Home,
  `getPowerState` answered `Screen Saver`, and the app in front stayed
  `com.webos.app.home`. A 1.3 MB single-file page with WebGL and WebAssembly ran
  there.
- **A key ends it, as it ends LG's.** One remote key (Down, sent through the
  network input service) took the TV back to `Active` and Home; the page did
  nothing to end itself.
- **sam keeps the main file as well as the type.** Moving between two web
  pages of different names (`web/index.html` to `web/probe.html`) left sam
  opening the first, as `getAppInfo` still named it, until the block and
  release; the type alone had not changed.
- **A page in it can use the TV's services.** `PalmServiceBridge` is there,
  and a page could read `com.webos.service.settings/getSystemSettings`,
  `com.webos.applicationManager/running`, `getForegroundAppInfo` and
  `listApps`, and `com.webos.service.tvpower/power/getPowerState`, from
  `file://` and from a page loaded over `http://` alike. With
  `requiredPermissions` staged as `[]` instead of LG's `["all"]`, and sam
  having read it again, every one was still answered: the access comes with
  the app being LG's own, not with its manifest.
- **A frame does not shut it out.** A page loaded over `http://` in an
  `<iframe sandbox="allow-scripts">` of a local page had `PalmServiceBridge`
  too, and `running`, `listApps` and `getPowerState` were answered. The
  bridge is put into every frame, so a website cannot be shown in the screen
  saver without what it runs being able to use the TV's services. A frame
  without `sandbox` kept the screen saver up as well.
- **Rereading the app under a showing screen saver breaks tvpower.** A
  block and release of `com.webos.app.screensaver` while one was on screen
  killed it (`Screen Saver` to `Active` at once), and a `turnOnScreenSaver`
  about 3 s later, from the Back, close and request Glasshouse then made,
  launched the new one, whose window showed for under half a second. tvpower
  then read `Active` with `processing: "Screen Saver Ready"` and answered
  every `turnOnScreenSaver` with `Invalid State change Request` and
  `turnOnScreen` with `power is busy`; nothing short of a reboot cleared it.
  Reproduced on the first try from Clock to a web one; from a web one to
  Clock the TV rebooted itself. In "Screen Saver Ready" tvpower waits on its
  own `applicationManager/launch` of the app. Closing the showing one with
  Back first, waiting for `Active`, then switching and asking 3 s later
  worked in both directions, QML to QML and to and from web, every time.

## Overlay web apps and the input bar (webOS 6.5.3, C1)

Measured on an OLED77C1PUB with webOS 6.5.3, building the input bar, with
HDMI 3 in front.

- A developer web app with `"defaultWindowType": "overlay"` and
  `"transparent": true` in its `appinfo.json` opens as
  `_WEBOS_WINDOW_TYPE_OVERLAY` over the input: the picture shows through
  where the page draws nothing, `getForegroundAppInfo` goes on naming
  `com.webos.app.hdmi3`, and the remote's keys reach the page
  (`WaylandKeyboard::OnKeyNotify` in WebAppMgr). LG's own overlays, Settings
  and `com.webos.app.adhdmi1` to `4` among them, declare the same.
- Without `"noSplashOnLaunch": true` and `"spinnerOnLaunch": false`, sam shows
  its grey splash with a spinner over the picture until the page draws.
- A page that goes on to another with `location.replace` (the
  `http://localhost` page Glasshouse serves, as Glasshouse Home's app does)
  was suspended after that load (`handleLoadFinished; m_suspendAtLoad : true`),
  and its window was mapped 4.1 s later. The app's own page was mapped 0.3 to
  0.4 s after it loaded, with its first frame: one that drew nothing until its
  data came waited 1.4 s, one drawing what it had kept from before none.
- `"keepAlive": true` in `appinfo.json`, and `PalmSystem.keepAlive = true`,
  did not keep it: `window.close()` still ended it (`WEBAPP_CLOSED`).
  WebAppMgr has `setKeepAlive`, apparently for LG's own apps only.
- `PalmSystem.hide()` left the overlay on screen and holding the remote's
  focus: no `NL_VSC` with `visible:false`, and focus stayed with
  `overlaySurface`.
- `applicationManager/launch` with `"preload": "full"` starts the app with no
  window: `PalmSystem.launchParams` is `{"preload":"full"}` and
  `document.hidden` true. A later launch reaches it as a relaunch
  (`APP_RELAUNCH`), and the window was shown 0.35 s after it. WebAppMgr waits
  for a new frame first (`Not PageFrameSwapped; Pending Show()`): a page with
  nothing new to draw was shown 2.1 s later. On a B8 (webOS 4.4.3), a normal
  `launch` arriving 50–250 ms into a `"preload": "full"` start—or a preload
  arriving 40–100 ms into a normal cold launch—leaves the app hidden with
  `PalmSystem.launchParams` set to `{"preload":"full"}`; once running in front,
  a `"preload": "full"` launch emits no `webOSRelaunch`. On the same B8, a single
  relaunch with `params` dispatches duplicate `webOSRelaunch` events 1–19 ms
  apart, each carrying `ev.detail` populated from `params`.
- On an OLED65C17LB (webOS 6.5.3), an overlay preloaded that way and then
  launched sometimes got no window: 17 of about 270 openings of the input bar had
  none 1 s later. The page had drawn, `document.hidden` was false, and sam
  listed the app as running. The window came about 0.1 s after the next change on
  the page. With `activate()` and one small change 0.35 s after it was drawn, all
  182 openings got their window, 9 of them only then. A page changing every 50 ms
  as it opened never got one (0 of 40), and its `requestAnimationFrame` ran
  once a second.
- On the same C1, one preloaded for about 2 minutes or more got its window only
  2.06 s after the launch, 6 of 6 times at 150 s and over and none of 42 at 110 s
  and under. The page was visible within 20 ms and its timers ran on time, but
  its first two `requestAnimationFrame` calls came 1 and 2 s after the launch,
  and the window with the second. Calling `activate()` and drawing again in
  between brought it up no sooner.
- On an OLED65CX9LA (webOS 5.6.2), the Home Assistant bar opened by LG's Quick
  Access was often on screen with nothing drawn: `PalmSystem.launchParams`
  empty, `document.hidden` false and the page focused, but still waiting for a
  `webOSRelaunch`. So `habar.html` also opens when it is shown. Whether the app
  had been preloaded each time was not recorded.
- Launching a card window already on screen, as Glasshouse Home is, redraws
  it, which shows as a flash on each press.
- In the compositor's key filters, `global.isForegroundApp(id)` is true for
  the overlay while it is up, and `global.sendKeyToFocusWindow(Qt.Key_Right,
  pressed, 106)` reaches its page as `keyCode` 39. LG's `appLaunch.js` names
  the Input key `WebOS.Key_webOS_InputSource` and opens
  `com.webos.app.quickinputpicker` through `systemUIManager/launch`; the IR
  remote (`LGE RCU`) sends it as key code 241.
- From the app's `file://` page, a GET to `http://localhost:8080` reads its
  answer; Glasshouse's POSTs refuse it on its `Origin` (`null`).
  `PalmServiceBridge` calls `applicationManager/launch` for
  `com.webos.app.hdmiN` with the app's default trust level.
- `applicationManager/running` with `"subscribe": true` answers at once and
  on every change to the running apps.

## An overlay window that takes no keys (webOS 11.2.0, C3)

Measured on an OLED42C34LA with the input bar's app over Glasshouse Home.

- `webOSSystem.setWindowProperty('needFocus', 'false')`, called by the page
  while it is still preloaded or once its window is up, leaves the remote's
  keys and `getFocusedWindowInfo` with the app under it; `'true'` takes them
  again. A later launch of the app does not change it.
- A preloaded page cannot show its own window: `webOSSystem.activate()` left
  `document.hidden` true. `webOSSystem.deactivate()` ended the page.
- `applicationManager/launch` through luna-send reached a page already up after
  about 40 ms, and one still hidden after 40 to 63 ms, drawn 13 to 90 ms later;
  one launch of 15 took 360 ms. The same level over an `EventSource` from the
  TV itself was drawn after 4 to 27 ms.
- Another app or Glasshouse Home coming to the front hides an overlay window
  already up (`NL_VSC` with `visible:false`), one that takes no keys too. So do
  the screen saver starting and the compositor's 120 s timer after the last key
  (`userActivityTimeout`), which ends the page with no event in it. Opened
  again after that timer, the window stays.
- A window the page has made `_WEBOS_WINDOW_TYPE_FLOATING` (`setWindowProperty`,
  as [Webos-EARC-Volume-Overlay](https://github.com/Nikolay1243/Webos-EARC-Volume-Overlay)
  does) is not closed by any of the three. It shows over Home and YouTube, and
  is still up after a screen saver, which showed nothing of it while it drew
  nothing. With `needFocus` set back to `'true'` it takes the keys, still
  floating. Made `_WEBOS_WINDOW_TYPE_OVERLAY` again and then closed, it crashed
  surface-manager in `starfish_services.so` both times, and every app with it.
- A page newly loaded that draws nothing has its window shown 8 s after the
  launch, and one with a coloured dot as well. With a character of text, at 1 %
  opacity, it is shown after 0.2 to 0.45 s.
- The window up with nothing drawn took about 15 MB, and no more processor time
  in surface-manager or WebAppMgr than none.

## Hue Sync settings service

A supplied Luna bus capture of retail Hue Sync 1.10.189 shows `/get` values
as JSON encoded strings: brightness `50.000000`, intensity `2`, sync_mode `1`,
current_ec as a quoted ID, and ec_list as an array containing Name and Id.
Observed `/set` calls carry numeric brightness (40, 50, 60), numeric intensity
(0, 1, 2), string sync_mode (`0`, `1`), and a plain entertainment-area ID.
The capture also shows boolean reads for background_lightning_video,
background_lightning_games and auto_start. Their setters were absent from that initial capture.
The supplied follow-up confirms brightness 0–100, intensity 0–3 as Subtle,
Moderate, High, Extreme, and mode 0 Video / 1 Game. Background-light and
auto-start boolean write payloads were initially inferred. A subsequent full
setup/settings capture confirms `/set` boolean data for both background-light
keys, auto_start and auto_start_notification, each in both directions. `/sub`
with `{"subscribe":true}` supplies `{returnValue,key,value}` deltas. Values may
be native booleans/numbers or JSON-encoded strings. Area changes report busy
and can take approximately 1–1.24 seconds before completion. Bridge reads expose
Connected/Authorized independently of the service's ready/supported flags.
Only these status fields belong in diagnostics; the other bridge fields and
pairing/support/device data must not be copied into fixtures or logs.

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

## eARC port assignment across TV series (B4, webOS 10.3.2)

Reported in #1336 from an OLED77B46LA, webOS 10.3.2 (firmware 33.31.75).
While most LG OLEDs wire the eARC transceiver to HDMI 2 (B8, C9, CX, C1, C2,
C3, G3, C4, G4), the B4 series places the physical eARC port on HDMI 3.

`com.webos.service.arccontroller/getARCEDIDInfo` reports the hardware eARC port
number in its `arcHDMIPort` field (`3` on the B4, `2` on the G3). On older
firmware lacking that service (webOS 4), `com.webos.service.eim/getAllInputStatus`
identifies a connected audio system (`cecpDevType: 5`) and its port when
present, falling back to HDMI 2.

## Network pointer input (C3, webOS 11.2.0)

Read on 11 November 2026 on an OLED77C3RLA, firmware 43.21.71.
`com.webos.service.networkinput/getPointerInputSocket`, called from the
Glasshouse server, returned `/tmp/netinput.pointer.sock`. Its interface declares
`LENGTH_PREFIX_32`; `InputSocketConnection::handleData` in the 32-bit ARM
`network-input-service` reads a four-byte big-endian payload length, rejects a
payload over 4096 bytes, then hands the bytes to the text-command parser. A move
is `type:move\ndx:N\ndy:N\ndown:0\n\n`, click is `type:click\n\n`, and scroll is
`type:scroll\ndx:N\ndy:N\n\n`. `down:drag` presses while moving and `down:0`
releases.

A batch of two moves followed by a click moved to YouTube's Play button and
started playback. Screen captures often omitted the pointer even when it was
visible on the TV, so a missing cursor in a capture is not evidence that no move
occurred. A direct write to `/dev/uinput` created a kernel input device, but was
not needed and was removed.

The same `/tmp/netinput.pointer.sock` Unix socket was subsequently observed working on a B8 (webOS 4.4.3) and a C2 (webOS 9.2.2).

## Realtek HDMI receiver status (55NANO756PR, webOS 6.5.3)

Reported in #1359 from a 55NANO756PR (webOS 6.5.3, firmware `03.53.46`) with a
3840x2160 50 Hz SDR YCbCr 4:2:2 source on HDMI 1. Realtek boards have no
`/proc/lg/hdmi20`; instead, receiver status and EDID live in
`/proc/lgtv-driver/hdmi_status/hdmi.p0` to `hdmi.p3`:

- `hwport:1` to `4` in `hdmi.p0` to `hdmi.p3` match `configd`'s
  `inputMap.videoInputMapIndexInfo0` (`{"hdmi1":"0","hdmi2":"1","hdmi3":"2","hdmi4":"3"}`).
- `hpd_state : 1` remained high on empty `hdmi.p1` and `hdmi.p2`;
  `phy_lock_status:1` indicates an active locked signal and `link_hdmi_5v:1`
  indicates +5V present from a source.
- With the 2160p50 source active (`avi_vic:96`), `hdmi.p0` reported
  `timing_active_w:3840`, `timing_active_h:2160`, `timing_v_freq:500` (tenths of
  Hz), `link_frame_rate_x100_hz:5000` (hundredths of Hz),
  `pixel_clock_khz:594000`, `timing_scan_type:1` (progressive, with
  `timing_v_total:2250`; empty ports read `0`), `color_depth:0` alongside
  `link_color_depth:8`, `avi_pixel_encoding:1` (`link_color_space:1`, matching
  CTA-861 AVI byte 1 `0x31` for YCbCr 4:2:2), `allm_mode:0`, `dolby_hdr_type:0`,
  `drm_length:26` and `drm_eotf_type:0`.
- `edid_data_block0` and `edid_data_block1` hold two checksummed 128-byte EDID
  blocks in comma-separated `0x..` hex rows (`edid_size :2`) on active/linked
  `hdmi.p0`, omitted when idle.
- Under `/proc/lgtv-driver/audio/`, active HDMI decoding reported `Connect=HDMI0`
  in `adec.p1` (rather than LG/MediaTek's `HDMI_PORT0`..`HDMI_PORT3`) and
  `SamplingRate=48` in `hdmi` (in kHz rather than `48000` Hz).
- Interlaced, HDR10/HLG/Dolby Vision, VRR and HDCP/FRL active samples were not
  captured on this board (`phy_tmds_clk_khz:593500` tracked the pixel rate on
  this TMDS link, and `hdcp_version` read `1` active vs `2` idle).

## Which cgroup the Homebrew Channel's start-up runs in (webOS 6 and 9)

Processes started by the Homebrew Channel's start-up (`/var/lib/webosbrew/startup.sh`
and the hooks it runs) inherit the systemd cgroup of the LG service that ran it.
On a 50NANO756PR (webOS 6, #1355) that was `webapp-mgr.service`, holding the
Glasshouse server, dropbear and telnetd; changing some settings, background
services and Promotions & tips among them, restarted it, which killed all three
until the TV was unplugged. On a C2 (webOS 9.2.2) they are in
`ls-hubd.service`, the Luna hub. `systemd-run --scope` (systemd 250 on the C2)
moves a command into a transient scope of its own.

## The No Signal screen (B8, webOS 4.4.3; C2, webOS 9.2.2)

- On a C2 (webOS 9.2.2) each input (`com.webos.app.hdmi2`, `livetv`, ...) runs in its own `com.webos.app.inputcommon` process, restored by sam from the input app's CRIU checkpoint (`/tmp/checkpoint/com.webos.app.inputcommon`, from the copy in `/mnt/lg/cmn_data/checkpoint`). The checkpoint is of the launch about 5 s into boot (`parameters: {"snapshot": true}`, still in each restored process's `/proc/<pid>/cmdline`), before anything is mounted, so it holds LG's `Screensaver.qml`. A restore's `/proc/<pid>/stat` start time is when it was restored, so a process restored after the mount looks newer than it but draws LG's No Signal screen. A killed input is restored from the checkpoint again (seen for live TV: same pid, `stats-restore` touched). Going to Home and back to the input showed the mounted screen.
- A MacBook asleep on a C2's HDMI 2 keeps the HDMI link up (`/proc/lg/hdmi20/port2/status`: PHY Lock 1, signal 0x0), so `com.webos.service.eim/getAllInputStatus` reports HDMI 2 with `activate: true` while the TV draws No Signal. `hdmiSignalExist` is false then, and true while the MacBook sends a picture. `com.webos.service.videooutput/getStatus` agrees: source 0x0, frame rate 0, muted.

An input with nothing coming in shows a screen drawn by the input app,
`com.webos.app.inputcommon`, a native QML app, in `Screensaver.qml`: under
`qml/UserInterfaceLayer/Containers/BgViewLayer/` on the C2 and
`qml/TvComponent/ScreenSaver/` on the B8. The same file draws the other
messages an input shows there, keyed by `currentKey` (`"noSignal"` for No
Signal). The animated picture above the heading is an `AnimatedImage`
(`screensaver12frame.gif`) with
`visible: element.isDynamic && (headerText.text || bodyText.text)`, and the line
of advice under the heading a `ScreensaverSubText` with
`visible: text.length > 0`; both lines are the same on the two TVs. A copy
bind-mounted over the file takes effect once the input app is restarted
(`killall com.webos.app.inputcommon`): it starts again at the next input
launch. With an input in front, the B8 keeps the input and draws it again after
a moment; the C2 closes the input and opens Home.

On webOS 9.2.2 (and 10.3.1), when LG's **No Signal Image** setting
(`general.noSignalScreenSaver`, `"on"` by default) is enabled,
`noSignalPhotoModel.enabled` is true: `PhotoSlide` (`photoModel:
noSignalPhotoModel`) displays LG's gallery photos together with
`textBoxOverPhoto`, while `RandomMoveItem` is hidden by
`visible: visibleScreensaver && noSignalPhotoModel && !noSignalPhotoModel.enabled && !noSignalPhotoModel.opend`.

A TV boots onto its last input, and the input app is started early in the boot
(5 s in on the C2, 7 s on the B8), before the Homebrew Channel's start-up runs.
`com.webos.service.eim/getAllInputStatus` lists each input with `activate`:
false for an empty HDMI port on both TVs, and on the C2 for a port with a device
connected (`connected: true`, a field the B8 does not have) that sends nothing.

## The Homebrew Channel's update block and other hosts layers (OLED77B46LA, webOS 10.3.2)

With its "Block system updates" flag set, the Homebrew Channel's start-up binds
`/tmp/hosts` over `/etc/hosts`, with the comment
`# This file is dynamically regenerated on boot by webosbrew startup script`
and loopback entries for LG's update hosts. `/proc/self/mountinfo` lists it as
root `/hosts` on a `tmpfs`. Life's Good Without Spying 0.11.3 then binds a file
of its own, `/var/lib/webosbrew/lifesgoodwithoutspying.hosts` on ext4, built
from a copy of `/etc/hosts`, so it carries the same comment and update entries.
The comment alone does not say whose layer is on top; the mount table's root
and filesystem do (#1369). On webOS 9 and 10, a new bind mount from `/var/lib`
also inherits `/var/lib`'s `shared:` peer group in `/proc/self/mountinfo`, so a
mount made over `/etc/hosts` without calling `mount --make-slave /etc/hosts`
again after binding propagates back onto `/var/lib/tvweb/adblock_hosts` (#1712).

## AirPlay's app without a tile (C2, webOS 9.2.2)

LG's AirPlay app, `airplay`, has `"visible": false` in its appinfo, and on the C2
no launch point at all, as on a B4 with webOS 10.3.2 (#1435); on a B8 with
webOS 4.4.3 its tile is a bookmark that `airplay-adaptor` adds, and its
`AirPlay_Icon-115x115.png` (8-bit gray+alpha) draws pure black (`0`) on a
transparent background with `iconColor` and `bgColor` empty on its launch
point. Home Hub opens
it with `airplay.service/showAirplayPage`, which is in the public group. On the
C2 that call and a plain `applicationManager/launch` of `airplay` open the same
page: the Wi-Fi network, the TV's AirPlay name, How to Use AirPlay, and AirPlay
and Apple Home, which holds its settings.

## Screen Share without a phone (C2, webOS 9.2.2)

`com.webos.app.miracast` ("Screen Share", a web app, `visible: false`) is
LG's Miracast receiver. Launched on its own it came to the front and closed
itself within 3 s, as owners saw from Glasshouse's tiles on a CX (webOS 5.6.2,
#1500) and a C5 (webOS 10.3.1, #1502): its script closes the window when no
connection comes. LG's Home Hub (`com.webos.app.homeconnect`) does not launch
it either; its Screen Share entry is its own mobile guide panel, which a
launch with `{ "actionType": "mobileGuide" }` opens (`onParamsCall` in its
`main.js`, beside `iotConnectionGuide` and `iotPanel`). Launched that way, Home
Hub stayed in front.

## AV and Component inputs (32LM637B, webOS 4.5)

eim's `getAllInputStatus` lists them beside HDMI as `AV_1` and `COMP_1`, each
with `port: 1`, `connected` saying whether anything is plugged in, the label
the owner gave it, and an app of its own: `com.webos.app.externalinput.av1`
and `com.webos.app.externalinput.component`, not `com.webos.app.av1` (#1468).
There is no `hdmiPlugIn` and no `subList` for them.

## Quick Access defaults (C2, webOS 9.2.2)

LG's settings screen offers no way to change Quick Access key 9, which opens
Quick Help: `magicNum9` holds `{ "override": true, "id":
"com.webos.app.self-diagnosis", "params": { "from": "magicNum" } }`. Once
written empty, as Glasshouse's None does, nothing offered puts it back (#1539).
`settingsservice/resetSystemSettings` with `{ "category": "option", "keys":
["magicNum9"] }` does: the key read back as that same value at once.

LG's compositor handler
(`/usr/lib/qt5/qml/WebOSCompositor/controllers/base/StarfishMagicNumber.qml`,
checked on the same C2) resolves Quick Access apps through
`launchPointsModel.appList`, `externalInputAppList`, `livetv`, `self-diagnosis`
and a four-app fallback list (`livetv`, `homeconnect`, `scheduler`, `recordings`).
An installed app with `"visible": false` has no launch point, so setting a key
to it raises no confirmation toast, leaves it greyed out in the `hold 0` Quick
Access list, and does not launch it when held (`#1786`).

## Holding down LG's account client (C2, webOS 9.2.2; B4, webOS 10.3.2)

Settings waits for `com.webos.service.accountmanager/getLoginUserData` before it
shows; with LG's servers blocked and an account signed in, that took 6.8 to
over 30 s on a B4 with webOS 10.3.2 (#1456). There `/usr/bin/run-service`
refuses to start any service named in
`/var/preferences/servicemanager/blocked-services.json` (`{"blockedServices":
[...]}`, holding `com.webos.service.signlanguageavatar` from LG), so a call to
one that is not running fails at once. The C2 has neither file. On the C2 the
hub starts `/usr/sbin/accountmanager` on demand, and with a program that exits
at once mounted over it, the same call was still waiting after 90 s.

## LG Guide covering Glasshouse Home (C3, webOS 10.2.2)

On 16 November 2026, LG's broadcast Guide was visible while
`applicationManager/getForegroundAppInfo` still named `com.webos.app.home`,
with category `home`. `surfacemanager/getForegroundWindowInfo` listed Home as
`_WEBOS_WINDOW_TYPE_CARD`, `com.webos.app.livemenu` as
`_WEBOS_WINDOW_TYPE_OVERLAY`, and the volume window as
`_WEBOS_WINDOW_TYPE_VOLUME`. `getFocusedWindowInfo` named `livemenu`, with
`type: overlaySurface`.

That evening's Glasshouse log recorded three “view not answering” recoveries
which gave LG's Home its place. Checking only for a different foreground card
does not recognise this Guide state. Recovery checks match a focused overlay
to the foreground window list and keep checking after it closes; an unfocused
or merely cached overlay does not exempt a stopped Home view.

With the correction installed, navigating Guide for at least 30 s kept it
open. Successive watchdog checks logged that the view was behind
`com.webos.app.livemenu`, rather than restoring LG's Home.

## The volume bar's layout (OLED48C56LB, webOS 10.3.0)

LG's volume bar is QML in the compositor (`surface-manager`), not a web app:
`/usr/lib/qml/WebOSCompositor/views/StarfishVolumeView.qml` decides when it
shows and `views/volume/StarfishVolume.qml` draws it, with the sizes and
timings in the `"volume"` block of `StarfishDefaultSettings.qml` and the images
in `images/4k/` (also `qhd/` and the plain folder). Sizes are in units of a
1920 x 1080 screen, scaled to the output; the 4k images are twice those.

The bar is vertical at the right edge, centred on the screen. From the left it
has the output's icon (72), the level as a number (font 85, `#E6E5E5`, with a
drop shadow), and a track 36 wide and 570 high, 51 from the edge, with an up
and a down arrow (about 30 square) above and below it. The fill is 18 wide, up
to 534 long above a 10 margin. When muted it is replaced by a 96 circle
(`#373A41`, opacity 0.5) holding a mute icon. It fades in and out in 150 ms and
stays up 1500 ms after the last change.

The configd value `com.webos.surfacemanager.volumeOSD` (`true` unless set)
turns the bar and the mute icon off: with it `false` the view marks itself
unavailable and closes. On this TV, setting it to `false` removed both at
once, without restarting anything, and `true` brought them back.
LG has no brightness bar to copy; the level bar of a Brightness key takes this
layout.

## An HDMI input across a compositor restart (G3, webOS 11.2.0)

Seen on 25 and 26 December 2026 on an OLED65G33LA, firmware 43.21.71, started
on HDMI 3, as `surface-manager-daemon.service` was restarted 45 to 52 s after
the TV came on.

- Four starts left the screen black, with sam naming the input. In the three
  where it was read, `com.webos.service.videooutput/getStatus` gave the `MAIN`
  sink `connected: false`, and `true` once the input had been opened again.
- In one start sam named nothing 8 s after the restart. LG's Home, opened
  then, took the screen and played the input behind it.

## WOW Orchestra in the volume bar (webOS 10.3.1)

With WOW Orchestra active on firmware 33.31.69, the sound settings reported
`tv_speaker_external_arc`. The live audio service
(`com.webos.service.audio/master/getVolume`) reported
`volumeStatus.soundOutput: "tv_speaker_external_arc_harmony"` and
`volumeSyncable: true`.

`StarfishVolumeView.qml` sets the stock bar's `harmony` property when
`LS.audioService.soundOutput` is `tv_speaker_external_arc_harmony` or
`tv_speaker_wow_cast` and the country is outside Peru. `StarfishVolume.qml`
shows the badge when `harmony` is true and the volume number is visible.
`StarfishDefaultSettings.qml` points to `ic_wow_orchestra.png` in the
compositor's `images/`, `images/qhd/` and `images/4k/` directories. The base
image is 120 × 33 pixels.

## Live audio decoder state under `/proc/lg/amst0` (B8, webOS 4.4.3)

Measured on 22 November 2026 on an OLED65B8SLC (`05.50.70`) while Spotify (`spotify-beehive`) played in the foreground. The TV answers `Unknown method` for `com.webos.service.audio/tv/getAudioInputProperty` and has no `/proc/lgtv-driver/audio` files, while `/proc/lg/amst0/` exposes DSP decoder and renderer state:

- `/proc/lg/amst0/status` reports `Main Decoder : 1`.
- `/proc/lg/amst0/dec0/status` (idle HDMI 2) reports `bStarted: OFF`, `codec: AUD_CODEC_UNKNOWN`, `samplingFreq: 0`.
- `/proc/lg/amst0/dec1/status` (active Spotify) reports `bStarted: ON`, `input: AUD_INPUT_SYSTEM`, `codec: AUD_CODEC_AAC`, `samplingFreq: 44100`, `avgBitRate: 128000`.
- `/proc/lg/amst0/ren{0,1}/status` report `bStarted`, `input` (`AUD_INPUT_HDMI2`, `AUD_INPUT_SYSTEM`), `bSetMainRen`, and `samplingFreq`.
- On an OLED65B8PUA (`05.50.70`, M16P) when only decoder/renderer slot 1 was open, reading closed `dec0/status` or `ren0/status` logged `aud_man ERR (...) AUDIO_GetDevInfo :2313 ] unknown device id. 10000` (or `40000`) in `dmesg`. Reading only the active `Main Decoder` slot avoids this.
- On the same OLED65B8PUA with an LG SK10Y on HDMI 2 ARC and SIMPLINK enabled, `com.webos.service.eim/getAllInputStatus` omitted `connected` and `hdmiPlugIn` and returned `subList: []` (`subCount: 0`), while setting top-level `arcDevice: true` and `atmosDevice: true`.

## The channel keys reach the JavaScript key filter (OLED48C56LB, webOS 10.3.0)

On an OLED48C56LB (webOS 10.3.0, firmware 33.30.80), `appLaunch.js` and
`systemUi.js` name `WebOS.Key_webOS_ChannelUp` and `WebOS.Key_webOS_ChannelDown`,
so Glasshouse offers the channel keys on webOS 10 and below: a key that is set is
accepted by the filter, so LG's channel change no longer happens for it. On webOS
11 the filters no longer carry them (see the OLED48C54LA section above); they are
offered through `lib/guidepatch` instead.

On a B8 (OLED65B8SLC, webOS 4.4.3), no filter names a channel key (only
`Key_webOS_ChannelDash`), but the WebOS module
`/usr/lib/qt5/qml/WebOS/Global/libwebosglobalplugin.so` defines
`Key_webOS_ChannelUp` and `Key_webOS_ChannelDown`, so Glasshouse's own filter
can name them. With CH+ set to open the browser, a CH+ press written to the
remote's input device (`LGE RCU`, event1) brought the browser to the front over
HDMI 2; set back to As LG has it, the same press left HDMI 2 in front.

## A USB keyboard's F-keys (43UR78006LK, webOS 10.3.2)

The F-keys reach the key filter as Qt's own keys, `Qt.Key_F1` to
`Qt.Key_F12`: on this compact keyboard with Fn held, as a full-size keyboard's
top row sends them on its own. LG's `systemUi.js` answers eight of them in
`handleKeyboardKeys`, before any other handler:

- `Qt.Key_Escape`, `Qt.Key_F2`, `Qt.Key_F4` and `Qt.Key_F5` are mapped to
  native keys: Back, `WebOS.Key_webOS_InputSource` (the inputs panel), Meta with
  the Home scan code, and `WebOS.Key_webOS_Settings` (quick settings).
- `Qt.Key_F7` launches `com.webos.app.lgchannels`.
- `Qt.Key_F10` mutes, and a press or release of `Qt.Key_F11` and `Qt.Key_F12`
  turns the volume down or up.

F1, F3, F6, F8 and F9 have no case there. A filter placed first in
`com.webos.surfacemanager.keyFilters` therefore takes its own keys before LG
does, and a key it has no setting for returns `KeyPolicy.NextPolicy`, so LG's
handling still happens: a filter that sets F1 leaves Fn+F5 opening quick
settings.

On this compact keyboard, the top row without Fn is not these keys. It sends
browser and media codes, which the TV renames before the filter sees them: a bare F1 arrived at
the filter as `WebOS.Key_webOS_CursorHide`.

Ctrl chords do not reach the filter as chords. Measured on the same TV, Ctrl+F6
arrives as Meta followed by the letter D, and Ctrl+F5 as a single code of its
own, so the F-key is never there to take.
## Color-key observation on a C3 with webOS 11.2

An OLED65C31LA on webOS 11.2.0, firmware 43.21.71, reports physical Red, Green, Yellow and Blue presses to Glasshouse’s existing remote-button worker as Linux codes 398, 399, 400 and 401. `inputcommon` can repeat a press later as Qt codes 18874385–18874388; Red was observed again 685 ms after the physical event. A launch shortcut uses only the physical event so a delayed copy cannot reselect a previous input. Local shortcuts from those four events to HDMI 1–4 were confirmed with the physical remote. Reading the event does not consume it or suppress an app’s own use of the color key.

## The input banner holds the remote's keys (C6, webOS 11.1)

On an OLED77C64LA (webOS 11.1, firmware 43.11.77) with a Formuler Z11 Pro Max on HDMI 1, switching to the input showed LG's banner "HDMI 1 / Formuler Z11 P" and the remote did not reach the box until it went.

- **What `/var/log/cecmessages` showed:** the TV's Set Stream Path and the box's Active Source (`RX4F821000`) within a second of the switch, then no `<User Control Pressed>` (`TX0444..`) until about 5 s later, though keys were pressed throughout. From then on each press went out at once. The same held switching from Glasshouse Home and from LG's input picker.
- **Why:** `com.webos.app.inputcommon` (which every `com.webos.app.hdmiN` runs) hands a key to its SIMPLINK handler only when `inputEventHandler.simplinkEnabled && !isFocusableViewExist` (`UserInterfaceLayer/Containers/InputEventLayer.qml`), and the input banner is a focusable view. `Interfaces/Banner/BannerInterfaces.qml` hides it after `hideTimer`: 5 s for the launching banner, 10 s with audio guidance. No setting turns it off; `bannerPosition` only moves it. It is skipped only for an App View guest (`isAppViewLaunching`).
- **What closes it:** network input's `sendKeyCode` with 412 (LG's Back) 2 s after the launch closed the banner and the remote worked on the box at once. The same 412 with no banner up went to the box as one step back. Evdev's 158 did not close it.
- **Logs:** the app's own lines (`I_UICTRL`, `FR01_2_INBA_SHOW_LAUNCH`) were not written to `/var/log/messages` though its PmLog context was at info, and the TV has no journal, so when the banner goes cannot be read.
- **CRIU snapshot vs. lazy QML (C2, webOS 9.2.2):** `sam` snapshots `com.webos.app.inputcommon` in `/tmp/checkpoint/com.webos.app.inputcommon` after `InterfaceLayer.qml` (`InputBannerController.qml`) and `BannerMainView.qml` have already been parsed, so restarting an input process restores those files from the memory checkpoint rather than disk. `UserInterfaceLayer/Containers/MainViewLayer/InputBanner/InputBanner.qml` (like `Screensaver.qml` and `BannerListView.qml`) is absent from the checkpoint and loaded lazily after restore, so bind-mounting `InputBanner.qml` takes effect immediately on input restart without touching the checkpoint.
- **Capture:** `com.webos.service.capture/executeOneShot` on this TV included the HDMI picture under the banner, where webOS 5 and later had captured black on other TVs.

## Stored calibration files (rooted LG OLED)

A 1D LUT, 3D LUT, 3x3 gamut matrix or enable flag written to the picture
service is stored in `/mnt/lg/cmn_data/external_pqldb/<mode>_<profileN>_<RECORD>`
(for example `hdr_filmMaker_profile0_...`). Sizes: the 1D file is 3072
little-endian 16-bit values (6144 bytes); the 3D file is 33 x 33 x 33 x 3 of
them (215622 bytes).

* This is the stored state. A write sent with `dataOpt` 0 stays in RAM and does
  not appear in these files.
* The file follows the picture mode a calibration session was started in, not
  the mode on screen.
* `getTemporalPeakControl` and `getGlobalStressReduction` report the stored
  switch, not the live panel value.

Not yet confirmed on a TV: that a stored upload changes the file each time.
The prefix is the mode name for SDR (`filmMaker`) and snake case for HDR
(`hdr_cinema`, while the app sends `hdrCinema`).

### Calibration storage on the C9 (webOS 4.10.2, firmware 05.50.00)

On OLED65C9PUA, the picture settings service reads the selected picture mode
using `input` and `dynamicRange`. Read its adjustment values with `input`,
`pictureMode` and `_3dStatus` (`2d` in the tested modes). The settings service
uses names such as `hdrCinema` and `dolbyHdrCinema`, while stored calibration
files use underscore names such as `hdr_cinema`. A request that named an
unavailable key failed as a whole. Reading the picture category and checking
the dimensions echoed in the reply returned 30 contexts across the default
input and HDMI 1–4, covering two modes each for SDR, HDR10 and Dolby Vision.

The capture found LUTs, matrices and flags in
`/mnt/lg/cmn_data/external_pqldb` and a Dolby Vision user display configuration
in `/mnt/lg/cmn_data/dolby`. These files are separate from the picture settings
returned by the settings service and the factory white balance returned by the
system property service.

Two reads of the software-declared 32 KiB physical EEPROM extent matched byte
for byte, and all 18 factory white-balance values agreed with that image. Two
reads of the 8 MiB eMMC NVM partition also matched each other. A read-only
comparison before and after capture found the stored calibration files, factory
white balance and OLED protection settings unchanged.

Recovery after a factory reset remains untested. A restore would need to
identify the TV and panel, determine which records survive a reset, and verify
the order in which values and calibration files are reapplied and reloaded.
Repeated reads establish that those bytes were captured consistently. A
restore still needs measurement on a separate C9 with its own calibration.

## HDMI audio capability reporting on the C4 (webOS 10.3.1)

On OLED77C47LA.DVSQLJP firmware 33.31.68 with an SN8Y over HDMI 2 eARC,
`getARCState` reported `DD`, `DD+`, `MAT2PCM` and `DTSHD_MA`. The receiver
DTS-HD SAD was `5f5401`; `getARCEDIDInfo` reported `5f7e07` for the TV.
LG's capability parser interprets bit 1 of the third DTS-HD SAD byte as
DTS:X Profile 1. In a separate experimental capability override, changing
`5f5401` to `5f5403` produced the explicit `DTSX_P1` identifier and enabled
DTS:X HDMI passthrough. With the stock service restored, that identifier was
absent again. The dashboard reports these declarations separately from actual
playback. The bit interpretation is verified on this LG firmware, not against
a normative DTS specification.

## Palmbus across webOS versions

Reports collected from the Server tab's compatibility prompts:

- **webOS 2.2.3 (49UF850V-ZB, `#2103`):** 60 calls over palmbus with 0 fallbacks; Privacy loaded in 0.02 s (down from 1.2 s) and Apps in 0.3 s (down from 1.8 s). Added to `tried`.
- **webOS 5.6.2 (OLED65CXPUA, `#1857`):** worked cleanly across remote navigation, volume, screen/TV power, input switching, picture modes, metrics and MQTT entities, with only `com.webos.service.audio/master/getVolume` falling back (`Message status unknown.`).
- **webOS 6.5.3 (OLED55C17LB, `#1844`):** worked with 14 calls falling back to `luna-send`: `audio/master/getVolume` and `panelcontroller` (`getPanelUsageTime`, `getOledCellInfo`, `getOledTconInfo`) refused; `admanager/getAdid` and `sdx/getHttpHeaderForServiceRequest` answered with differing shapes; `preloadmanager/setPreloadPolicy`, `applicationManager/listApps` and `getAppInfo`, `oledepl` (`getGlobalStressReduction`, `getTemporalPeakControl`), `settings/getSystemSettings`, `settingsservice/getSystemSettings` and `mrcu/getConnectionStatus` got no answer.
- **webOS 7.3.0 (OLED55A26LA, `#1873`):** worked for app launches with 13 fallbacks (`panelcontroller`, `audio/master/getVolume`, `apiadapter/tv/getChannelCurrentProgramInfo` refused; `bluetooth2/device/getStatus`, `settings/getSystemSettings`, `settings/getSystemSettingDesc`, `applicationManager/getAppInfo` and `launch`, `oledepl/getGlobalStressReduction`, `utp.boot/getLastChannelId`, `mrcu/getConnectionStatus` unanswered).
- **webOS 7.3.1 (OLED65C2PSC, `#1874`):** worked with no logged fallbacks, though enabling palmbus switched audio output from HDMI ARC to TV Speakers once.
- **webOS 7.6.0 (55NANO763QA, `#2088`):** enabling palmbus cut audio and froze Glasshouse; `com.webos.service.audio/master/getVolume` got no answer through palmbus.
- **webOS 7.6.0 (55NANO816QA, `#2187`), with the `master/*` bypass:** 32 methods over palmbus, no unclean ends, audio, app and input switching and Home Assistant normal; `preloadmanager/setPreloadPolicy`, `settingsservice/getSystemSettings`, `config/getConfigs` and `videooutput/getStatus` unanswered and moved to `luna-send`.
- **webOS 10.1.0 (OLED65C54LA, `#1868`):** `audio/master/getVolume` and `panelcontroller/getPanelUsageTime` refused, `settings/getSystemSettingValues` unanswered, and both HDMI ARC and internal speaker audio stopped after ~5 minutes.
- **webOS 10.2.2 (OLED55CS6LA, `#1871`):** ran 24 hours without issues with 5 fallbacks (`audio/master/getVolume`, `panelcontroller/getPanelUsageTime` and `admanager/getAdid` refused; `tvpower/power/powerOff` and `settings/getSystemSettings` unanswered).
- **webOS 10.3.0 / 10.3.1 (OLED42C34LA, 65UT81006LA, `#1999`):** worked cleanly on both TVs (`audio/master/getVolume` and `panelcontroller/getPanelUsageTime` refused on both, plus `admanager/getAdid` and `oledepl/getGlobalStressReduction` on C3).
- **webOS 10.3.1 (OLED55C24LA, `#1874`):** `crashd` logged `audiod__Linux Crash: audiod crashes at location libc.so.6(+0x21ca6)` on the first `com.webos.service.audio/master/getVolume` call over palmbus; `audiod` respawned ~0.5 s later on `tv_speaker`, dropping HDMI ARC.
- **webOS 10 (OLED65B33LA, firmware 33.31.61, `#2923`):** `com.webos.service.audio/UMI/connect` over palmbus returned `Message status unknown.` when IPTV radio started on Glasshouse Home, leaving optical audio silent after switching to HDMI (`com.webos.service.audiooutput/audio/getStatus` answered `{"returnValue":true,"audio":[]}` while the HDMI input held `MAIN_SOUND`). `lib/luna.js` now routes all `com.webos.service.audio/*` calls through `luna-send` rather than only `master/*`.
- **webOS 5.6.2 (OLED65CX9LA):** every `com.webos.service.arccontroller/getARCState` over palmbus restarted `arccontroller` (a new bus connection in `ls-monitor`, followed by `terminateARC`), so audiod left HDMI ARC for `tv_speaker` for a few seconds: once per read of the Audio tab, every 8 s while it was open. Through `luna-send` the call is harmless, but answers only with `{"subscribe":true}`; without it nothing comes back. `lib/luna.js` routes it through `luna-send`.
- **webOS 11.2.0 (55QNED72B6B, `#1869`):** palmbus binding was unavailable on the TV.
- **webOS 11.2.0 (OLED65C45LA, firmware 43.21.96):** `/usr/lib/nodejs/palmbus.js` (`webos-sysbus.node`, Node v20.12.2) loads, but the legacy two-argument `new Handle(name, public)` constructor was removed (logging `legacy type was called` and throwing an empty `LSErrorWrapper`, which surfaces as `basic_string::_S_construct null not valid`). The one-argument constructor skips `LS2Handle::findMyAppId()` only for `"com.webos.service.jsserver"`, and otherwise looks up the caller's script directory in `fRegisteredServices`, populated by `setAppId()`. `checkCallerScriptPermissions()` checks V8's `StackFrame::GetScriptName()` against `/usr/palm/services/jsservicelauncher/bootstrap-node.js` and `/usr/palm/nodejs/unified_service_server.js` (`SetAppId: Incorrect execution context` outside them). When registered via `vm.runInThisContext` with that filename and opened with `new Handle("")`, `ls-hubd` answered `audio/getVolume` (5 ms), `tvpower/power/getPowerState` (7 ms), `tv.systemproperty/getSystemInfo`, `applicationManager/getForegroundAppInfo`, `applicationManager/running`, `eim/getAllInputStatus`, `mrcu/getConnectionStatus`, and `bluetooth2/device/getStatus` (41–44 ms), while `settings/getSystemSettings` answered `Access denied` (as on webOS 4–10).

- **webOS 11.2.0 (OLED65G33LA, firmware 43.21.71):** the same holds on a G3. `new Handle('', false)` throws `basic_string::_S_construct null not valid`; built inside `vm.runInThisContext` under either `/usr/palm/services/jsservicelauncher/bootstrap-node.js` or `/usr/palm/nodejs/unified_service_server.js`, `new Handle("")` opens and `ls-hubd` answered `tvpower/power/getPowerState`, `tv.systemproperty/getSystemInfo`, `applicationManager/getForegroundAppInfo` and `running`, `eim/getAllInputStatus`, `mrcu/getConnectionStatus` and `bluetooth2/device/getStatus` in 3–8 ms, with `settings/getSystemSettings` again `Access denied`. In `ls-monitor` the connection is an anonymous client on the Node process's own PID (`(null)`, client only), not `com.webos.service.jsserver`, so it does not take a service name or clash with LG's jsserver or `sam`; it holds ordinary client rights, like `luna-send`. `audiod` and `arccontroller` did not restart across the reads. In a separate script with the same unregister code, forcing a call's timeout so `unregister()` runs with the socket still live, 30 times with other descriptors opening beside it, did not abort Node (the `uv__io_stop` assertion seen on a C1 with Node 8 does not reproduce on Node 20), the renewed handle still answered, and an idle handle used no measurable CPU. `lib/palmbus.js` constructs the handle this way when the legacy constructor throws. `settings/getSystemSettings` moves to `luna-send` once refused, as on webOS 4–10; `com.webos.service.audio/master/*` was not tried over palmbus and is never sent that way.

Across webOS 5, 6, 7 and 10, `com.webos.service.audio/master/getVolume` was consistently refused with `Message status unknown.` (and went unanswered on webOS 7.6 and 9.2), and on webOS 10 `com.webos.service.audio/UMI/connect` returned the same error (`#2923`), because calling `audiod` over palmbus segfaults `audiod`. `lib/luna.js` now routes all `com.webos.service.audio/*` calls straight through `luna-send` without touching palmbus. `panelcontroller/getPanelUsageTime` and `settings/getSystemSettings` fall back cleanly across webOS 6, 7 and 10.

webOS 7 and 10 were added to `tried` once the only failures on either (`#1868`, `#1874`, `#2088`) were all traced to `master/*`, and a webOS 7.6 TV with the bypass ran cleanly (`#2187`). Three changes that went unanswered on a tried version also go straight to `luna-send`, since a change is not sent a second time and the first would be lost: `preloadmanager/setPreloadPolicy` (webOS 6.5, 7.3, 7.6), `applicationManager/launch` (webOS 7.3) and `tvpower/power/powerOff` (webOS 10.2).

### Unregistering a palmbus handle can abort node (C1, webOS 6.5.3)

LG's binding watches its sockets with `uv_poll`, and stops only when a prepare
callback finds glib no longer lists them, at most once a millisecond. `unregister()`
closes the sockets at once. A socket node opens in between takes the lowest free
number, often one of those, and the binding's `uv_poll_stop` then aborts the
process: ``uv__io_stop: Assertion `loop->watchers[w->fd] == w' failed``. On an
OLED65C17LB (firmware 03.53.45, node 8.12.0, libuv 1.19.2) the server aborted
that way. So did a test with calls timing out beside local sockets opening and
closing, in 5 of 6 runs of 20 s, and in none of 6 runs of 50 s with the numbers
held for a moment, as `lib/palmbus.js` does.

What timed the call out there was the server standing still: timers run before
sockets are read, so an answer that had come was given up.

- `com.webos.service.tvReservationAgent/timer/sleep/add` and `getRemainTime`
  (C2, webOS 9.2.2, `#2956`): LG's Settings app (`com.palm.app.settings`) arms
  the sleep timer via `tvReservationAgent/timer/sleep/add` with
  `{"sleepTimeMinute": "10"}` (`"0"` for off) and reads the countdown with
  `getRemainTime` (`{"returnValue":true,"sleepTimeMinute":9,"sleepTimeSecond":58}`).
  Writing `time.sleepTimer` through `com.webos.service.settings/setSystemSettings`
  returns `returnValue: true` on the C2 without starting any countdown
  (`getRemainTime` stays at `sleepTimeSecond: 0`), and `add` does not modify
  `time.sleepTimer`. `lib/timers.js` now uses `tvReservationAgent` first and
  falls back to `time.sleepTimer` where that service is absent.

## An ARC receiver's volume in the CEC log (OLED65C44LA, webOS 10.3.1)

Over ARC, LG's volume view (`StarfishVolume.qml`) is `exterior` while
`LS.audioService.soundOutput` is `external_arc`, `external_optical` or the like,
and with a JBL MA710 it kept showing the level the receiver first reported.
The receiver reports every change, though: LG's CEC service logs each message
it receives in `/tmp/var/log/cecmessages` (the same file as
`/var/log/cecmessages`), a `<Report Audio Status>` as

```
[CECMSG] TM403901 RX507A1B
```

`RX`, from 5 (the audio system) to 0 (the TV), opcode `7A`, and the status
byte: its low 7 bits the level (`0x1B` = 27, the number on the receiver's
display), its top bit mute. The CEC specification makes `0x7F` an unknown
level, which some receivers send while they start, and 101 to 126 reserved.

With LG's remote held, the TV sends the receiver `TX054441` (*User Control
Pressed*, Volume Up; `42` Down) about every 0.22 s, and the MA710 stepped
once for each, but reported its level only now and then: 21, then 42 after
4.4 s and 20 such messages, then 44 to 36 after 8 Volume Downs. Separate
presses were each reported. Pressing a volume key on the remote, or calling
`com.webos.service.audio/master/volumeUp`, produced one within half a second.
What the TV sends is logged as `TX`
(its `<Device Vendor ID>` broadcast, `TX0F8700E091`, every 14 s). The log also
holds LG's own state dumps between the messages, and is rotated.

## A sound system's volume on webOS 11 (C6, webOS 11.1, Sonos Beam)

Measured on 12 December 2026 on an OLED77C64LA with a Sonos Beam on eARC.

- LG's CEC log is there as on webOS 10: `/var/log/cecmessages`, with
  `/tmp/var/log/cecmessages` the same file. Each volume press is a
  `TX054441` or `TX054442` and a `TX0545`, and the Beam answers with a
  `<Report Audio Status>` (`RX507A` and the level) within half a second. One
  press moves the Beam's level by one or two.
- `com.webos.surfacemanager.volumeOSD` is read by webOS 11's surface-manager
  too: `setConfigs` with `false` removed LG's volume bar at once, with nothing
  restarted. `getConfigs` gave `true` before it was set.
- A launch of an overlay web app that is already loaded, carrying the level
  as its parameters, was answered in 40 to 100 ms, thirty in a row while a
  volume key was held, and the bar followed the level.

A Sonos Arc on an OLED65G33LA (webOS 11.2.0, firmware 43.21.71), 25 and 26
December 2026, reports less:

- The TV asks for the level as it starts (`TX0571`) and the Arc answers within
  0.3 s, before Glasshouse is up. The first volume keys were answered 7 to 28 s
  later, one report for several keys, and later ones within 0.2 s.
- Mute is a `TX054443`. Of five presses one was reported, 1.4 s after it, as
  `RX507A98`: muted, level 24.
- Asked over the network instead (`GetVolume` and `GetMute` in a loop from the
  TV), every change of level and every mute, on and off, showed within about a
  second. Over CEC in the same run the Arc sent one report for 19 logged key
  presses, and none for mute.
- The CEC log missed presses too: the Arc went from 9 to 19, five steps of 2,
  with four Volume Up in the log.
- Asking the Arc over CEC does not help. `eim/cec/sendRequestAudioStatus` was
  answered in about 0.1 s, often with an old state: never muted after four Mute
  presses, and still 19 about 4 s after five Volume Down (#2600).

LG's `/usr/sbin/upnpd` had subscribed to the same Arc's events too. In a capture
on 27 December 2026, with a firewall between them, the Arc kept trying ports 1352
and 1920 on the TV, both `upnpd`'s. With those connections dropped, the Arc waited
for an answer that never came, and each round of tries held up the events of
every other subscriber for about 15 s. With the firewall set to reject them
instead, the Arc was refused at once and events came straight away, with only
port 8083 open. `upnpd` listened on seven ports on an OLED42C34LA
(webOS 11.2.0).

## Taking the volume keys on webOS 11 (OLED42C34LA, webOS 11.2.0, Sonos Beam Gen 2)

Tried on 23 December 2026 with the Beam on eARC. `LGE M-RCU - Builtin [0]` and
`LGE RCU` can be held with `EVIOCGRAB` as on webOS 3, so `native/homerelay` can
take Volume Up (115) and Down (114) before `surface-manager`. Each press then
moves the Beam by one through `SetRelativeVolume`.

A held volume key repeats every 0.05 s after a first wait of about 0.5 s, and LG
moves the TV's own speakers by one level for each repeat, 20 a second. Taken by
the relay, the same repeats step the soundbar at 19 to 20 a second.

Over CEC the Beam moves by two for each key. It reports its level only now and
then: for five keys 2 s apart it sent one report, as the first or last was
pressed, and one 5 to 15 s after the last.

Power (116) that wakes the TV stays down on `LGE RCU`, with `homerelay` running
or not. The driver lifts it only just before the next press, sending 0 and then 1.

A volume key ends LG's screen saver and does not change the volume. With the
picture turned off (`turnOffScreen`) it leaves the picture off and does change it.

The key filters are no way to take these keys on webOS 9: on a C2 (9.2.2, with a
simulated Sonos) the TV took Volume Up and Down ahead of them, in an app and on
an HDMI input.

## ARC volume through /dev/cec0 (OLED65C14LB, webOS 6.5.3-47, Bose Soundbar 700)

On firmware 03.53.45 the C1 has no `/var/log/cecmessages` or EIM `getArcVolume` method. The 32-bit ARM helper could monitor `/dev/cec0` (`lg1k-cec`, AArch64 kernel 4.4.84) in `CEC_MODE_MONITOR` while EIM continued using the adapter.

The soundbar sent `50 7A` with the level in the low seven bits and mute in bit 7. A single tap moved one level and the report followed about 920 ms later. Rapid taps could share a release and the soundbar skipped some intermediate levels. Switching from TV speakers to ARC produced no audio status report during a 20-second capture.

On the same C1, restarting Glasshouse in Active Standby with ARC selected started the reader. About 55 seconds after the TV broadcast Standby and the Bose turned off System Audio Mode, the reader sent Give Audio Status. The Bose reported level 20 after 602 ms. No Report Power Status was seen, so the trace does not establish whether the soundbar woke.

On the same C1, two volume-down requests 200 ms apart both succeeded but only one CEC press appeared. Two remote presses 280 ms apart shared a release and changed 25 to 22. Single taps usually released after 275 ms. Asking for audio status 71–354 ms after release gave one report 903–915 ms after the press, close to the 937 ms without a request.

## A volume key without the CEC log (OLED55G19LA, webOS 6.5.3, Sonos Arc)

Reported in issue #2397, with the Arc on eARC.

- There is no `/var/log/cecmessages`, and `com.webos.service.eim/getArcVolume`
  is an unknown method, so the TV gives no level for the Arc.
- LG's volume bar still shows plus or minus for each key. `StarfishVolume.qml`
  takes them from `LS.audioService.cause` (`volumeUp`, `volumeDown`).
- On an OLED42C24LA (webOS 9.2.2), the plugin behind that object,
  `libaudioserviceplugin.so`, names `com.webos.service.audio/master/getVolume`
  with `{"subscribe" : true}`, and `cause` beside `volumeStatus` and
  `muteStatus`.
- On the G1 the subscription tells of each volume key over eARC, with
  `cause` `volumeUp` or `volumeDown` and `soundOutput` `external_arc`. Its
  `volume` counts the keys and is not the Arc's level.
- With the levels read from the Arc after each key, a test build showed what
  the Sonos app shows, in all three looks. Muting was not visible: as LG's
  volume bar opens, the bar drawn over it kept the last level, and no mute
  icon of LG's followed. How the TV reports the mute key was not captured.

## The pointer, input splashes and the volume bar's colour (C2, webOS 9.2.2; B8, webOS 4.4.3)

Read on 6 December 2026 on an OLED42C24LA and an OLED65B8SLC.

**The pointer.** Both keep the same four settings in the settings service's
`option` category: `pointerSpeed` (slow, normal, fast), `pointerSize` (small,
medium, large), `pointerShape` (a to d) and `pointerAlignment` (on, off). LG's
Settings app (`com.palm.app.settings`) reads only speed and size; shape and
alignment are in no menu. The C2 also has `cursorAutoRemover` (`on`) in
`other`, which the B8 lacks. The cursor is drawn on a hardware plane by LG's
input manager, `libim`, which `lginput2` and the compositor's platform plugin
both load, from PNGs in `/usr/share/im/`: `cursorTypeAsz{S,M,L}stN.png` for
the three sizes (60 x 85 for medium), with pressed and animation frames and H,
Q and T turns of each (the B8 has the turns for medium only). An app's own
cursor goes through `IM_SetCustomCursor`, which writes `/tmp/customCursor.png`.
The cursor is never in a screen capture, even while it moves on screen
through `/tmp/netinput.pointer.sock`, and a change of size logs nothing.

`PalmSystem.setCursor` sets one cursor for the whole TV, not for the page that
calls it (B8, 27 December 2026). A page under another window still gets
`cursorStateChange`, so one that answers with `setCursor('blank')` hides the
pointer on the window above: TV & Radio did, 50 ms after Glasshouse Bar opened
over it. When a window opens the TV itself hides the pointer for a moment
(key 1537), and shows it again (key 1536) within about 40 ms if the remote is
moving. The C2 does the same.

**Splashes on switching inputs.** sam sends a `splash` life event with
`showSplash: true` and the app's `splashBackground` (`HDMI-N_splash.png`) only
when an input app starts cold; switching to one already running sends none,
and it is in front in about 0.1 s. A cold start is one after a boot, after
`closeByAppId`, or after the input app restarts. On the C2 no splash is
drawn: captures from 60 ms after the launch showed LG's No Signal screen.
On the B8 the compositor (`qrc:///YSM`, `ImageSplash.qml`) shows it as
`com.webos.app.splash`: in `/var/log/messages`, it was visible 0.09 s after
the launch, HDMI 1's surface went full screen at 0.44 s, and the splash went
at 0.79 s, so it held the picture back by about 0.35 s. On webOS 9 the splash
is `views/StarfishImageSplash.qml`, opened from `StarfishViewStateController.qml`;
`open` skips it when `Settings.local.imageSplash.disabled` is set, where the
default settings spell the key `disable`.

**The B8's pink volume bar.** On webOS 4 the compositor's QML is compiled
into `surface-manager-starfish`; its volume bar fills with
`colorToRgbString(defaultFocusColor)`, which the style module
`/usr/lib/qt5/qml/SystemUIAssets/StyleYSM.qml` sets to `#cf0652`. LG ships a
second style, `StyleYSMBlueGray.qml` (`#68819b`), loaded when configd's
`tv.model.supportBNO` is true; many of LG's apps read that key too. A key
filter's `init()` there has only `lunaCall`, `genericTimer`, `configdService`
(a QtObject with no parent) and `Qt` in scope, with no `views` or style, so
the colour cannot be changed from a filter. On the C2 the bar is drawn from
images (`vol_gage.png` is `#E6E6E6`), so it is not pink.

## A key filter's XMLHttpRequest is never answered (B8, webOS 4.4.3)

Read on an OLED65B8SLC (webOS 4.4.3, firmware 05.50.70) with a probe filter
first in `com.webos.surfacemanager.keyFilters`. An `XMLHttpRequest` made in
the filter, from `init()`, a key handler or a `genericTimer` callback, reaches
the server: GET and POST to `127.0.0.1` both arrive with their bodies. Its
`onreadystatechange` never runs, for any request, so the filter never learns
what the server answered. `lunaCall.send` cancels its request and never calls
back on this firmware (#1815), so the filter has no way to read a value it
asks for; `lunaCall.subscribe` does call back, but not where the service has no
such method: a subscription to `com.webos.media/getForegroundAppInfo` was silent.

- In `init()` the filter's scope holds only `lunaCall`, `genericTimer`,
  `configdService` and `Qt`. In a key handler `applicationManager` is there
  too. `views` and `properties` are never there, so the compositor's volume
  view cannot be reached and nothing can be drawn in the compositor.
- `genericTimer.set(ms, fn)` returns an id and fires, from `init()` and from a
  key handler; a bad interval returns -1.
- A held colour key (Green) sends one press and one
  release, with no auto-repeat; a tap's release follows its press by about
  12 ms.

So on webOS 4 a Brightness key is held by the server. The filter sends the
press and the release without waiting for an answer
(`/api/remotekeys/brightness/hold`), and the server writes each step, repeats
it while the key is held and opens the level bar's app. On webOS 5 to 10 the
filter keeps doing this itself.

## The remote's microphone on webOS 11 (C6, webOS 11.1, MR26GC)

Measured on 12 December 2026 on an OLED77C64LA with an LGE MR26GC Magic Remote, LG's voice assistants (ThinQ and Alexa) not activated.

- The AI button reaches the remote's input device (`LGE M-RCU - Builtin [0]`, event2) as code 428, going down and up, as the microphone button did on a C9; a hold of nearly 5 s gave one down and one up. Pressed over Glasshouse Home, it did nothing on screen.
- `com.webos.service.voiceinput` runs (`voiceinput.service` active, `voiceconductor.service` inactive). `startStreaming` with `{"deviceType":"remote","subscribe":true}`, as webOS 9 takes it, answers `errorCode` 10000, "unknown error"; so does `stopStreaming` with `deviceType`. `getDevices` lists the remote as `{"deviceType":"remote","id":"remote1","key":"<its Bluetooth address>","deviceName":"LGE MR26GC"}`, and `startStreaming` with `{"id":"remote1","subscribe":true}`, or `deviceType` with that `key`, answers `socketPath` `/var/voiceinput/voiceinput_remote1.soc` and `state` `voice start`. `deviceType` with `id`, or `deviceId`, answers 1000 "invalid key value".
- The socket carries 16 kHz, 16-bit mono PCM: 3.7 s in 4 s while the button was held, speech peaking at about half of full scale.
- `setting/getActivation` answers `activationState: false` and `micSwitchStatus: "high"`; the stream opens all the same.
- `tv.sh capture` over HDMI 1 captured the HDMI picture, not black.
- An overlay web app takes the remote's keys while it is up: Back pressed in YouTube with an overlay up reached the overlay, and YouTube saw nothing.
- A Sonos Beam on eARC reports the TV's mute in its `<Report Audio Status>`: muted from the dashboard it sent `RX507A8A` (the top bit set, level 10), and `RX507A0A` once unmuted.

Reported from a 75QNED85TUA on webOS 11.2.0 with an MR24 remote (#2675): the
10 seconds one stream may last are counted from when the microphone was turned
on, not from each `startStreaming`. A press within them is given the stream
already running, so its `voice stop` with the reason `timeout occurs` can come
a fraction of a second into that press. A stop and a start after it turn the
microphone on again, with a new 10 seconds.

## The speech output (QNED85, webOS 11.2)

Measured on 24 December 2026 on a 75QNED85TUA (webOS 11.2.0), sound out over HDMI ARC (`external_arc`).

- PulseAudio (`--system`) has `ptts` as a `module-alsa-sink` of its own, beside `pcm_output`; the other `p*` sinks are null sinks. `/usr/bin/mpg123` (with a `pulse` output), `paplay`, `pactl` and GStreamer are installed.
- An MP3 from Home Assistant's Piper (MPEG 2 layer III, 22.05 kHz mono) played with `mpg123 -q -o pulse -a ptts` was heard over Home and over YouTube at the TV's volume, through the ARC soundbar. YouTube's sound, which does not go through PulseAudio, kept playing and was lowered a little under it, enough for the speech to be clear over a loud part.
- `com.webos.service.tts`, LG's own engine (Cerence Vocalizer, en-US among its languages), has `speak`, `stop`, `pause` and `getAvailableLanguages`; with Audio Guidance off, `getStatus` answered 8001 "Service is not ready".
- The TV is a Cast receiver (8008, 8009) and an AirPlay target (7000).

## Voice control services and dynamic helpers (C2, webOS 9.2.2)

Observed on an OLED42C24LA (webOS 9.2.2) when adding the Voice Control & Microphone
switch (#1797):

- Three `Type=static` Luna services run as standalone systemd units with no reverse
  dependencies beyond `webos-cbd.target` and `webos-mbd.target`:
  `voiceinput.service` (1.2 MB), `voiceconductor.service` (3.6 MB) and
  `com.webos.service.microphone.service` (0.5 MB; 2024 LG header, absent on older
  webOS versions). None of these units exist on a B8 (webOS 4.4.3).
- While running, the voice stack also launches `Type=dynamic` helper daemons under
  `ls-hubd`: `voiceinput_sound` (5.5 MB RSS), `voiceinput_preprocessor` (6.0 MB),
  `voiceinput_hidraw` (4.6 MB, holding `/dev/hidraw0` open) and `voiceclick`
  (8.4 MB), plus `voiceinput_network` when used.
- Masking and stopping only the three systemd units mid-session leaves those dynamic
  helpers running until reboot. Sending `SIGTERM` to them after masking the three
  units stops them cleanly and nothing else on the TV respawns them; unmasking and
  starting the three units restores them cleanly.

### Wake-word listeners (C4, webOS 10.3.1)

On an OLED77C46LA (webOS 10.3.1, firmware 33.31.68) with the three units masked,
`voiceinput_sound` came back within seconds of each stop. Its parent was `ls-hubd`:
`trigger_alexa` and `trigger_thinq` (`com.webos.service.trigger.alexa` and
`.thinq`, `Type=dynamic`, about 4 MB RSS each) were running and call
`com.webos.service.voiceinput.sound`. None of them had a capture device in
`/dev/snd` open. The hub starts dynamic services through `/usr/bin/run-service`
(`LauncherExePath` in `/etc/luna-service2/ls-hubd.conf`), which refuses any name in
`/var/preferences/servicemanager/blocked-services.json`. With both listeners on
that list and the three programs stopped, none of the voice programs was started
again in five minutes. `nlpmanager`, the search back end Glasshouse Home's search
uses, kept running.

With the three units stopped and started again mid-session, each press of the
microphone button showed "Audio processing is unstable" until a reboot, with the
listeners left running or not. `voiceinput` started again did not call its audio
helpers (`voiceinput_sound`, `voiceinput_preprocessor`, `voiceinput_hidraw`,
`Type=dynamic`), and none was running. A call to each, even to a method it does
not have, had the hub start them, and the next press worked. The same was seen
on a C2 (webOS 9.2.2), where all three answer `getDevices`. Ending LG's voice
app (`com.webos.app.voice`), which logged `interactor/register` `ServiceDown`
when `voiceconductor` stopped, did not help on its own.

## Launching an app while it updates (B4, webOS 10.3.2)

Observed on an OLED65B4AUA (webOS 10.3.2) while the Chromium port updated from
1.1.25 to 1.1.26: the install closed the running app, and
`com.webos.applicationManager/launch` for it answered `returnValue: false`,
`errorCode: -102`, `errorText: "app is locked"`, still so 10 seconds later.
Three minutes later, with the install done, the same launch opened it. An app
that is not installed answers -101 "not exist", so -102 says the app is still
there.

## A launch that answers late (B4, webOS 10.3.2)

`com.webos.applicationManager/launch` does not always answer within the 2 s
Glasshouse waits, though the app is starting. On an OLED65B4AUA (webOS 10.3.2)
with the Chromium port, 8 of 21 launches over nine days gave no answer in time.
In the TV's log (`/var/log/messages`), sam had begun all four of those it still
held (`NL_APP_LAUNCH_BEGIN`) before the wait ran out. In two, Chromium's window
came up 16 and 18 s later (`NL_VSC`), though LG's browser had been launched 2 s
after it; in the others LG's browser kept the screen. A second launch while the
first is under way answers `returnValue: false`, `errorCode: -203`,
`errorText: "<id> is already launching"`. So neither silence nor -203 says the
app won't open.

## LG account sign-in and its AM error codes (C6, webOS 11.2.0)

Observed on an OLED65C64LA (webOS 11.2.0, firmware 43.21.63) with LG Account
switched off in Background services.

- **The sign-in page is LG's, loaded at each open.** `com.webos.app.membership`
  (in `/mnt/otncabi/usr/palm/applications/`) holds only a loader: it asks
  `sdx/getHttpHeaderForServiceRequest` for the headers, takes the country from
  their `HOST` (`<country>.tv.wiselg.com`), and submits them as a form to
  `https://<country>.membership.lgwebostv.com/account/membership-webapp_2026/membership.html`.
  The page's script makes the calls to the TV.
- **Its error codes name the call that failed.** The script labels each luna
  call with a `displayApiName` and a `displayApiType` of `L`, and an error
  shows as `L/<name>/999/<name>.<errorCode>`. The `AM` ones are
  `com.webos.service.accountmanager`: `AM.001` `loginAccount`, `AM.002`
  `registerAccountSwitching`, `AM.003` `responseAccountSwitchingRequest`,
  `AM.004` `updateAccountData`, `AM.005` `getLoginHistory`, `AM.006`
  `getLoginID`, `AM.007` `getLoginUserData`, `AM.008` `getAccountData`,
  `AM.009` `logoutAccount`, `AM.010` `deleteAccount`.
- **AM.007.-1 is the account client held down.** With
  `com.webos.service.accountmanager` in
  `/var/preferences/servicemanager/blocked-services.json`, `getLoginUserData`
  with `{"serviceName":"LGE"}` answers `errorCode: -1`, "is not running", and
  the page shows `L/AM.007/999/AM.007.-1`, "Please try again later", over a
  QR code and device code that were made without it. The program started by
  hand (`systemd-run`) answers it with `returnValue: true` and the signed-in
  `id`, and sign-in and Content Store installs work; taken off the list, the
  hub starts it on demand again. Its unit, `accountmanager.service`, only
  pings it (`ExecStart=/usr/bin/luna-send ... /com/palm/luna/private/ping`).
- **A page left waiting stays.** Opening Apps while it failed could leave
  the loader's spinner on a black screen in front; it went with
  `applicationManager/closeByAppId` for `com.webos.app.membership`.

## Consent flags (49UF850V, webOS 2.2.3)

`eulaStatus` holds `acrAllowed`, `additionalDataAllowed`, `cookiesAllowed`,
`customAdAllowed`, `customadsAllowed`, `generalTermsAllowed`,
`networkAllowed`, `remoteDiagAllowed` and `voiceAllowed`. There is no
`eulaInfoNetwork`: `getSystemSettings` for it answers `returnValue: false`,
"There is no matched result from DB". `setSystemSettings` with the whole
`eulaStatus` and one flag changed is accepted, reads back changed, and kept
across a reboot.

## Qt 5 image format plugins on webOS 4 vs webOS 9 (B8, C2)

Checked `/usr/lib/qt5/plugins/imageformats/` on an OLED65B8SLC (webOS 4.4) and
an OLED42C24LA (webOS 9.2):

- **webOS 4.4 (B8):** ships only `libqgif.so`, `libqico.so` and `libqjpeg.so`
  (plus Qt's built-in PNG and BMP decoders). There is no `libqwebp.so`, so QML
  `Image` elements pointing at `.webp` files fail silently and draw nothing.
- **webOS 9.2 (C2):** ships `libqgif.so`, `libqicns.so`, `libqjpeg.so`,
  `libqtga.so`, `libqtiff.so`, `libqwbmp.so` and `libqwebp.so`.

Web launchers are unaffected because Chromium/WebKit decodes WebP itself.

## Hiding apps (49UF850V, webOS 2.2.3)

LG's Home lists sam's launch points, not `listApps`. sam ignores
`"visible": false` in a bind-mounted `appinfo.json`, whether mounted before or
after an `initctl restart sam`, and has no `blockSystemApp` (its schemas in
`/etc/palm/schemas/sam/` have `removeLaunchPoint` and `deletedSystemAppList`).
`applicationManager/removeLaunchPoint` with `<id>_default` removes a removable
preinstalled app's tile (Netflix, Amazon, BBC iPlayer, Wuaki.tv from the
read-only `/mnt/otncabi`) and adds the id to
`/var/preferences/com.webos.applicationManager/deletedSystemAppList.json`
(`{"deletedList": [...]}`), which holds across reboots. Taking the id out of
that file and restarting sam brings the tile back. LG's built-in apps answer
"It's not removable"; an id already deleted answers "cannot find launch point
info". `appInstallService/remove` on those preinstalled apps is accepted and
does nothing.

Those schemas do not mean webOS 2: an OLED65B8SLC (webOS 4.4.3) has both and no
`blockSystemApp` schema either, and so does a 55NANO756PR (webOS 6.5.3, #2434),
where all six built-in apps offered were marked not removable. An OLED42C24LA
(webOS 9.2.2) has them beside `blockSystemApp`.

## Custom screen savers (49UF850V, webOS 2.2.3)

LG's screen saver is `com.webos.app.screensaver` with `"type": "native_builtin"`
and `"main": "screensaver"`, a 228 KB native program. sam has no
`blockSystemApp` or `releaseBlockSystemApp` and no configd to nudge it, and
reads a bind-mounted `appinfo.json` only after `initctl restart sam`; the
restart took each time it was tried, with no loss of picture, sound or inputs.
After it, with `"type": "qml"` and `"main": "qml/main.qml"`, a launch runs
`/usr/bin/qml-runner` (`QmlRunnerPath` in `/etc/palm/sam-conf.json`).

- The window must be a `WebOSWindow` from `Eos.Window 0.1` with
  `windowType: "_WEBOS_WINDOW_TYPE_SCREENSAVER"` and the app's `appId`: a
  plain `Rectangle` root was shown for 2.3 s with an empty app id and then
  minimized behind Live TV.
- Qt is 5.2.1: `import QtQuick 2.4` makes qml-runner exit at once, and with
  2.2 every built-in screen saver loaded. A property the version lacks fails
  the whole file even when set to its default, as `Image.autoTransform`
  (Qt 5.5) did in Art's `Frame.qml` until it was set from script.
- qml-runner writes nothing to stderr or `/var/log/messages`; a load error
  shows only as the process ending. `Qt.createComponent(...).errorString()`
  posted over `XMLHttpRequest` to a listener on the TV gave the reasons above.
- Launched with `applicationManager/launch`, the screen saver closed on the
  remote's OK button and not on Back. Started by the TV after its idle delay,
  LG's own and a custom one both closed on Back.
- A saver that fails to load still leaves tvpower in `Screen Saver`, with
  nothing drawn: the app under it stays on screen as it was until a key is
  pressed. A `main.qml` importing only QtQuick 2.0 that loads the saver with
  `Qt.createComponent` and `createObject(null)` showed the saver's own window
  when it loaded, and stayed running to show its own when it did not.
- The idle start is tvpowerd's no-operation policy `[POLICY]ScreenSaver` in
  `/etc/palm/nop-conf.json`: after `screenSaverTimeout` minutes without a key,
  read from `com.webos.service.tv.systemproperty/getSystemInfo` (60 on this
  TV), it calls `tvpower/power/turnOnScreenSaver`. tvpowerd reads both when it
  starts. With that timer bind-mounted to a 2-minute constant and
  `initctl restart tvpowerd`, the TV started the chosen custom saver by itself
  2 minutes after the last key, and LG's the same way. The settings service's
  `screenSaverTimeout` is not the one it reads. Past the 15-minute no-input
  switch-off (`autoOff15Min` in the `time` category), when that is on, the
  screen saver never comes.

## Magic Remote wheel on Glasshouse Home (B8, webOS 4.4.3)

On an OLED65B8SLC with the pointer off, the Magic Remote sent 237
`REL_WHEEL` events on `/dev/input/event3` while capture listeners on the
page's window counted zero `wheel` and zero `mousewheel` events. With the
pointer enabled and visible, the page handled 340 `wheel` events
(`deltaY` ±53, `wheelDelta` ∓120). A notch moved the highlight on a row
that fit the screen. The device count alone cannot establish whether
a web app received the events.

## An app as one of the TV's inputs (B8, webOS 4.4.3; C2, webOS 9.2.2)

Measured on 18 December 2026 on an OLED65B8SLC and an OLED42C24LA, for
Start on Glasshouse Home (`lib/homeinput.js`, discussion #2255).

- `com.webos.service.eim/addDevice` with `appId`, `pigImage: ""`,
  `mvpdIcon: ""`, `type: "MVPD_IP"`, `showPopup: false`, `label` and
  `description` adds the app as input `MVPD_IP-<app id>`, listed by
  `getAllInputStatus` and `getTotalDeviceList`. It answers
  `{"returnValue":true}` either way, and adds nothing until the app manager
  has read `"supportGIP": true` in the app's manifest (on the B8 only after
  sam restarted; on the C2 the developer install reads it).
- `deleteDevice` with `appId` takes it away. The C2 keeps the inputs in
  `/var/lib/eim/eim_mvpd_db.json` across restarts. An app removed takes its
  input with it at the next start, and the last input falls back to the last
  physical one: `com.tvweb.home` cannot be the input's app on webOS 7 and
  later, as Glasshouse removes it at each start as left over from older
  releases.
- Launching the input's app makes it the last input (`getLastInput`:
  `lastSourceId` `MVPD_IP`, `lastSourceAppId` the app), with
  `physicalLastSourceId` and `physicalLastSourceAppId` still the last HDMI
  input. `setLastInput` with `type` (stored as `lastSourceId`) and `appId`
  sets it without switching to it; without `type` it answers
  `EIM.101 No match field : [type]`.
- Cold start with the input as the last input: on the C2, LG's boot cover
  (`com.webos.app.cpcover`) launched the app at 18.6 s, its window was visible
  at 20.8 s, and LG's Home was never visible (it ran from 5 s, out of sight).
  On the B8, sam's `last_input_handler` launched it (`mode: last_input`), in
  front by 32 s. A restart from Active Standby came back in Active Standby,
  and a wake from there opened the input.
- An input whose app closes itself is opened again by `last_input_handler`
  about 2.5 s later, over and over: the B8's view closed itself while
  Glasshouse Home was switched off.
- An OLED65C17LB (webOS 6.5.3) opens the input too: 27 s into a cold start,
  with the server answering at 51 s, and at each wake from Quick Start+. A
  launch of Live TV over `PalmServiceBridge` from the input's page works there.
- On the same C1, eim listed an input whose app had just been
  installed and dropped it about 1 s later, in 1 of 3 tries. Added again, it
  stayed. `setDeviceInfo` answered `EIM.102` at first and was taken a few
  seconds later.
- On the same C1, removing the input's app (`appInstallService/dev/remove`)
  emptied the `localStorage` of `http://localhost:8080`, which Glasshouse's
  other apps' pages use. Taking away only the input left it.
- On the same C1, a launch from the input's page can be answered before the TV
  has brought that page to the front, and the page coming to the front makes it
  the last input. `setLastInput` sent as the launch was answered did not last in
  at least 4 of 9 wakes; the new app coming to the front is the time to send it.
- eim lists the input under the app's title, whatever `label` `addDevice`
  is given (it keeps the `description`). `setDeviceInfo` with `id` and
  `label` names it, as LG's own Edit inputs does, and leaves `modified`
  false; the B8's eim has it too. LG's Home Hub
  (`com.webos.app.homeconnect`, the C2's input list) shows the input as a
  tile with the app's icon and that name, ticked while it is the current
  input.

## Native RAW audio and HDMI, 16 December 2026

On a G3 (webOS 11) playing MKVs from DLNA, getAudioInputProperty returned raw and no
channel count for both stereo and six-channel PCM. The dsp0 registry was
empty. In dsp2, a pcmcvt module marked from-appsrc=1 had 16-bit 48 kHz
input with two and six channels respectively. Both outputs were 32-bit
stereo at 48 kHz. The dsp1 output_arc input also reported two channels.
Unrelated nodes retained compressed codec names. Use the converter ports
together and keep the result distinct from receiver telemetry.

On a C2 (webOS 10) with a laptop connected over HDMI, audiod reported
pcm and the active HDMI decoder reported two channels at 48 kHz. DSP0
also showed stereo. The DSP2 pcmcvt module expanded two channels to
eight internally and lacked the from-appsrc marker. When the same TV
played the six-channel MKV over DLNA, audiod returned raw without
audioSignalExist. The HDMI decoder remained visible with Start=0.
The previous converter persisted alongside the app converter. Only the
latter had from-appsrc=1 and showed six channels becoming two at 48 kHz.

In a later dashboard test, the G3 showed six channels becoming two for
PCM51 and two channels for PCM2. The C2 showed six and two respectively,
with no conversion arrow. All readings were at 48 kHz. No simultaneous
graph capture established whether the C2 converted PCM51 in that run.

On 23 December the same G3 reported private-ts-lpcm for an M2TS with
six-channel Blu-ray LPCM. The app converter took six channels at 48 kHz.
After switching from HDMI to YouTube, audiod reported Opus while a stopped
HDMI decoder still listed two PCM channels at 48 kHz. A Live TV screenshot
also showed the previous PCM values alongside MPEG audio. Ignore those
PCM properties when audiod identifies a different codec.

Repeated native PCM51 tests on both TVs showed the six-to-two arrow in
the original build. The HT Saturn has no active input channel display
to check the receiver during playback. Report only the converter input.
For an independent check, compare 48 kHz 16-bit PCM MKVs with stereo and
six discrete channels in the native player. Keep the receiver's reading
separate from the converter's output width.

## Auto power off (`time.automaticStandBy`)

Read on a C2 (webOS 9.2.2) and a B8 (webOS 4.4.3), both sold in Europe.

- Hours as text: `"0"`, `"2"`, `"4"`, `"6"` or `"8"`, all described as visible
  and active on both. The C2 was on `8` and the B8 on `4`.
- `nopd` runs it from `/etc/palm/nop-conf.json`: a toast 5 minutes before, an
  alert 1 minute before, then `tvpower` `powerOff` with reason `autoOff`. `0`
  matches no policy. `4` has a policy of its own (`automaticStandbyDefault`)
  that ends 15 minutes early.
- `com.webos.service.nop/getTimerInfo {"subscribe":true}` lists the timers
  running, each with its length in seconds. Without `subscribe` it is refused.
  While the TV was on, each value written with `setSystemSettings` replaced the
  timers within 3 seconds, on both TVs:

  | Value | Toast | Alert | Power off |
  | --- | --- | --- | --- |
  | `0` | none | none | none |
  | `2` | 6900 | 7140 | 7200 |
  | `4` | 13200 | 13440 | 13500 |
  | `6` | 21300 | 21540 | 21600 |
  | `8` | 28500 | 28740 | 28800 |

- The policies need home mode and hotel mode off. In Active Standby the C2 ran
  none of them.
- The same file has the shutoff after an On Timer start (`autoOff2HourOnTimer`):
  2 hours on the B8 and 4 on the C2, each ending 2 minutes early. Japan has its
  own setting, `noOperationAutoOff` (3, 6, 12 or 24 hours).

## The USB sockets' power

Read on a C2 (webOS 9.2.2, kernel 5.4) and a B8 (webOS 4.4.3, kernel 4.4).

- In Active Standby the C2 keeps every socket powered. The B8 is there for
  about 5 s before Suspend, in which nothing can be read.
- **Each socket's 5 V has a switch, a GPIO**: 1 is on, 0 is off. LG's
  `libdile_gpio.so.1` gives the number by name, `GPIO_WR_USB1_CTRL` to
  `GPIO_WR_USB3_CTRL`, through `DILE_GPIO_GetGPIOPortNum(name, int *)`: 97, 22
  and 44 on the C2, and 90, 95 and 14 on the B8. All are exported in
  `/sys/class/gpio`.
- On the C2, clearing 22 stopped a phone charging and took it off the bus, and
  setting it brought it back. Not tried on the B8.
- LG's device manager writes the same switches (`UsbPortManager::setUSBVbus` in
  `libpdm-plugin.so.1`), and its `resetVbus` method clears one for up to half a
  second. The permission files name `getUsbPowerControl` and
  `setUsbPowerControl`, but the C2's service has neither.
- `/etc/usb_port_map_o22.conf` on the C2 has the devices of each socket in the
  order of those names: `5-1` and `6-1`, `7-1` and `8-1`, `3-1` and `4-1`. The
  fourth, `1-1` and `2-1`, has the TV's own Wi-Fi and Bluetooth, and no switch.
  The same file has another order for sets with a hub inside. The B8 has no
  such file; its Wi-Fi and Bluetooth are `043e:3106` on `generic-ehci.2`.
- **The power bit of a root hub's port does not cut the 5 V.** With
  `ClearPortFeature(PORT_POWER)` sent to all three sockets of the C2, a phone
  still charged, though the TV no longer saw it.
- On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96, Linux 6.12.44), neither
  `/etc/usb_port_map_*.conf` nor `libdile_gpio.so.1` exists (`libhal_gpio.so.2`
  and `libpanel_libs_gpio.so.1` are present instead).

A C1 has no `/etc/usb_port_map_*.conf`. Two owners found its switches (#2472,
#2594), on webOS 6.5.3, firmware 03.53.45. On an OLED65C17LB
(`board_type` `O20_DVB` in `/var/run/nyx/device_info.json`, where
`getSystemInfo` answers `O20N_DVB_EU`):

| Socket | Switch | High speed | Full speed |
| --- | --- | --- | --- |
| USB 1, side | 90 | `4-1` | `8-1` |
| USB 2, upper back | 95 | `3-1` | `7-1` |
| USB 3, lower back | 86 | `2-1` | `6-1` |
| The TV's own Wi-Fi and Bluetooth, `043e:3110` | none | | `5-1` |

- A receiver was seen on each full-speed path and a drive on each high-speed one.
- Each switch took the power from a phone in its socket and gave it back, in
  standby too.
- On an OLED65C1PUB (`board_type` `O20_ATSC`, and `O20N_ATSC_US` from
  `getSystemProperties`) the switches and the
  high-speed paths are the same, and USB 1 is `8-1` at full speed. Its Wi-Fi and
  Bluetooth are `043e:310e`, on `5-1` too.

The B8 (OLED65B8SLC, `board_type` `M16P_DVB`) has no such file either, but its
device manager (`/usr/sbin/physical-device-manager`) has the places in itself, in
the order of the sockets, and `tv.model.usb1` to `usb3` in configd give each the
switch of its own number (`usb ctl1` to `usb ctl3`, the same on the C2):

| Socket | Switch | Super speed | High speed | Full speed |
| --- | --- | --- | --- | --- |
| 1 | 90 | `2-1` | `1-1` | `1-1` |
| 2 | 95 | | `4-1` | `7-1` |
| 3 | 14 | | `3-1` | `6-1` |
| The TV's own Wi-Fi and Bluetooth | none | | `5-1` | `8-1` |

- The table there leaves out super speed; `2-1` is the other bus of the same
  controller (`xhci-hcd.0`).
- Its own Wi-Fi was on `5-1`, as the table says. No device was in a socket, so
  neither the places nor the cut in power have been seen.

## Accessibility settings

Read and written on a C2 (webOS 9.2.2) and a B8 (webOS 4.4.3), each put back.

| Setting | Category and key | Values |
| --- | --- | --- |
| Audio guidance | `option.audioGuidance` | `on`, `off` |
| Its speed | `option.audioGuidanceSpeed` | `verySlow`, `slow`, `medium`, `fast`, `veryFast` |
| Its pitch and volume | `option.audioGuidancePitch`, `audioGuidanceVolume` | `veryLow`, `low`, `medium`, `high`, `veryHigh` |
| Audio description | `sound.audioDescription` | `on`, `off` |
| Its volume | `sound.audioDescriptionVolume` | -15 to 15, kept as text |
| High contrast | `option.highContrast` | `on`, `off` |
| Screen zoom | `option.screenMagnification` | `on`, `off`; the B8 has no such key |

- Screen zoom applies as soon as it is written, over whatever is on screen.
- LG's menu on the C2 greys out high contrast while `option.adjustments` has
  `blackAndWhite` or `colorInversion` on, and writes both `off` with it.

## Subtitles, equaliser, HbbTV and AI Picture settings

Read and written on a C2 (webOS 9.2.2) and a B8 (webOS 4.4.3), each put back.

| Setting | Category and key | Values |
| --- | --- | --- |
| Subtitles | `caption.captionEnable`, `caption.hardOfHearing` | `on`, `off` |
| Their languages | `option.subtitleLanguageFirst`, `subtitleLanguageSecond` | three-letter codes, 34 on both |
| Equaliser | `sound.userEqualizerValues` | five numbers, -10 to 10, for 100 Hz, 300 Hz, 1, 3 and 10 kHz |
| Its switch | `sound.userEqualizer` | `on`, `off`; only the B8's menu shows it |
| HbbTV | `option.hbbTV` | `on`, `off`; on the C2 also `onByUser`, `offByUser`, which its menu writes |
| Do not track | `option.hbbTvDnt` | `on`, `off`; `getSystemSettingDesc` has no entry for it on either |
| Distinctive ID | `option.hbbTvDeviceId` | as `hbbTV`; C2 only |
| AI Picture | `aiPicture.ai_Picture`, `ai_Brightness`, `ai_Genre` | `on`, `off`; the B8 has no such category |
| No signal, 15 minutes | `time.autoOff15Min` | `on`, `off` |
| After the On Timer | `time.autoOff2HourOnTimer` | `on`, `off` |

- `time.noSignalAutoOff` is described as not visible on both. The switch LG's
  menu calls No Signal Auto Off is `autoOff15Min`.
- The equaliser is one list, written whole. LG's menu greys it out unless
  `soundMode` is `standard` and sound is on the TV's speakers (the C2 also
  allows ARC), and writes `soundModeModified` `"true"` with it.
- In Game picture mode the C2 describes `ai_Picture` and `ai_Genre` as not
  active, and `ai_Brightness` as active.

## An LG update from webOS 10 to 11.2 (B3)

Reported from an OLED55B3PSA (#2605), taken from firmware 33.31.75 to 43.22.73
(webOS 11.2.0) through LG's own updater, with the Homebrew Channel's update
block switched off for it.

- Root by faultmanager-autoroot, SSH, the Homebrew Channel 0.8.0 and Glasshouse
  0.192.0 were all still there and working, with nothing installed again. This is
  one TV and one pair of versions: another update may close the way in.
- Some of LG's privacy settings were on again, among them screen recognition, ad
  tracking and usage reports. Which keys were reset, and whether they had been
  switched off in Glasshouse or in LG's menus, was not reported.
- Glasshouse switches consent flags and Live Plus (`reapplyHeld` in
  `lib/privacy.js`), and LG's settings with `hold` in `lib/lgsettings.js`, off
  again if they were switched off in it. It does not do that for `lmt`, Limit ad
  tracking.

## The light sensor (B8, webOS 4.4.3; C2, webOS 9.2.2)

- `com.webos.service.tv.display/getLightSensorData` on the B8 answers
  `luminance` and `visibleLuminance`. With `picture.energySaving` on `auto` it
  followed the room at dusk (147 to 132 over 100 s, read every 10 s). On `max`
  ten reads over the same time all gave 132, the last value from `auto`, and
  back on `auto` it moved again within 10 s. It keeps reading with the screen
  off. Until the TV has first read it, the value is 65535.
- On an LG 75SM8670 (webOS 4.10.2) it answered 65535 for about 15 minutes
  after a deploy, and again after a wake or a Glasshouse restart.
- No call that starts the sensor without `auto` was found on the B8.
- The C2 has no `com.webos.service.tv.display`.
  `com.webos.service.pqcontroller/getEyeqSensorData` answers
  `{"Eyeqsensorcheck":true,"backlightValue":100}` with no level, the same with
  `energySaving` on `auto` for 55 s (Game mode, HDMI). Other picture modes and
  `aiPicture.ai_Brightness` were not tried.

## Energy saving's Screen off step (B8, webOS 4.4.3)

Writing `picture.energySaving` `screen_off` turns the screen off, but it is a
step like the others and takes the place of the one chosen: from `max`, the TV
woke on `auto`. Writing another step from there wakes the screen.
`tvpower/power/turnOffScreen` turns it off and leaves the step at `max`;
writing another step after that does not wake it.

## What sam opens after an app closes (C2, webOS 9.2.2)

`general.lastAppHandlerPolicy` decides what sam's `last_input_handler` opens
once the app in front closes. `/etc/palm/description.json` lists two values:
`idleApp`, LG's Home and the default in `defaultSettings.json`, and
`lastInputApp`. sam subscribes to it, so a write took effect with no restart.

- On `idleApp`, Back out of AirPlay over HDMI 2 launched
  `com.webos.app.home` 24 ms after the press, with `lastInputApp` at
  `com.webos.app.hdmi2`. There is no 1 s wait as on webOS 6.5.3.
- On `lastInputApp`, the same launched `com.webos.app.hdmi2` 25 ms after the
  press, with HDMI 2 on screen 47 ms after that. LG's Home was not launched.
  In another try, with Back pressed 0.8 s after AirPlay appeared, it took
  1.4 s.
- LG's first-use setup app (`com.webos.app.installation`) also writes the key,
  choosing between the two.
- On an OLED65C17LB (webOS 6.5.3), after a cold start a closed app led to LG's
  Home, 6 of 6 times over two starts, with the key still at `lastInputApp`.
  Writing the same value again had sam follow it, through standby too, until the
  next cold start. The TV starts from a snapshot (`resume=` on the kernel's
  command line, `Snapshot=YES` in `bootd.log`) with sam already running in it:
  its first log lines carry the same time at each start. It may have read the
  key before the snapshot was made.
- On the same TV, a write 0.7 s after the server came up on a cold start got no
  answer, and sam still opened LG's Home, 3 of 3 times. Written again a minute
  later, it was followed at once.
- A CX (OLED65CX9LA, webOS 5.6.2) has no such key: `getSystemSettings` answers
  `There is no matched result from DB`, and a closed app goes back to the last
  input. Netflix and YouTube open the input themselves as they close: sam's
  `NL_APP_LAUNCH_BEGIN` line has the app's own id as `caller_id`, and
  `com.webos.service.eim` then launches it once more.

## Refresh rate under QMS (C4, webOS 9, firmware 23.20.35)

From #565: a Google TV Streamer on an OLED55C4PUA, stepped through 4K rates
with QMS on. `QMSMode[1]` and the QMS target followed each step; the video code
(97), the pixel clock and the totals did not change.

| Source | `cvi_vfreq` | `Sig:` | `getVRRInfo` |
| :----- | :---------- | :----- | :----------- |
| 60 Hz | 5999 | 59 | 60, `off` |
| 59.94 Hz | 5994 | 59 | 60, `off` |
| 50 Hz | 4999 | 59 | 60, `off` |
| 24 Hz | 2399 | 59 | 60, `off` |

- `cvi_vfreq`, in hundredths of a hertz, is the only field that follows the
  rate. It reads about 0.01 Hz low on that C4 and exactly 12000 for 120 Hz on a
  C2 (webOS 9.2.2).
- It keeps its last value with no signal: 5999 on a C4's sleeping and empty
  ports, whose `PHY Lock` is 0.
- How it behaves with VRR on, and whether webOS 5 writes it, is not known.

## The device type of an HDMI input (C2, webOS 9.2.2; B8, webOS 4.4.3)

Tried on HDMI 3 of both TVs with nothing plugged in, 24 December 2026:

- `com.webos.service.eim/setDeviceInfo` with `id`, `icon` and `label` sets the
  type. With `pc.png`, `other.hdmiPcMode` turned true for that port alone within
  1.5 s; with `gameconsole.png`, `settopbox.png`, `bluray.png` or the plain
  `HDMI_3.png` it turned false. Sending the label it had left the name and
  `modified` as they were.
- The C2 hands `hdmiPcMode` over as text holding JSON and `gameMode` as an
  object; the B8 has `hdmiPcMode` as an object and no `gameMode` or
  `444BypassHDMI1` to `4`. The C2 describes `444BypassHDMI1` as not visible.
- On the C2 neither `gameMode` nor `444BypassHDMI1` to `4` changed. On an OLED
  C4 (webOS 10) they go back to the icon's defaults (#904).
- `getAllInputStatus` with `subscribe` reports each change, though it answers
  without `subscribed`.
- The icons are in `/usr/palm/plugins/inputapps/assets/small/`.

## Frames of a page of ours (B8, webOS 4.4.3)

Read on the radio screen (a full-screen WebGL canvas in the TV's own page),
24 December 2026, with `requestAnimationFrame` times and `/proc/interrupts`:

- A still page gets 60 frames a second, all 16.7 ms apart. One that draws gets
  49 to 50: 16.7 ms four times, then 33.3 ms. `osd_irq` and `DE2IPC` counted 100
  a second at the time, on radio and on an HDMI input without a signal. Not read
  with a 60 Hz source.
- A drawing page sometimes got 60 instead, until the station was next changed. What
  decides it is not known: it went either way with the words over the drawing
  hidden, still or moving.
- Movement by the time between frames then looks uneven, as the TV takes the
  frames at an even 20 ms. `radio-scene.js` moves by the usual time instead.
- The drawing is not the limit: 960x540, half the lines or no panes took as long
  a frame as 1920x1080 with everything (about 22 ms with a `readPixels` to wait
  for it, 16 ms with nothing drawn).
- Behind the guide it cost the scrolling. With Down or Up held for 3.5 s in the
  compact guide, 20 or 21 frames came more than 34 ms after the last with the
  drawing at half speed, itself an uneven 22 to 23 a second. With it held still
  there were 3 to 7. The first time through the list is slow either way, as the
  logos load. The drawing was therefore held still behind the guide and the channel
  list for a while. Measured again on 27 December 2026 (B8, wireframe, a step every
  80 ms for 2.5 s), half size cost the scrolling little more than that, so it now
  goes on there at half size as well. Late frames, with those over 42 ms in brackets:

  | Behind | Held still | 960x540 | 1920x1080 |
  | --- | --- | --- | --- |
  | Channel list | 33 (20), 35 (19), 32 (18) | 36 (25), 34 (24), 36 (19) | 36 (21), 36 (22), 35 (20) |
  | Guide | 29 (5), 27 (10), 26 (10) | 29 (11), 29 (9), 26 (9) | 29 (13), 30 (14), 27 (13) |
- Behind Glasshouse Bar, with the Bar's focus moved every 70 ms for 3 s as by the
  wheel, the radio page's late frames (more than 25 ms after the last), two runs each:

  | Drawing and Bar | B8, webOS 4.4.3 | C2, webOS 9.2.2 |
  | --- | --- | --- |
  | 1920x1080, as it was | 19, 21 | 3, 3 |
  | 1920x1080, a layer for each of the Bar's tiles | 12, 11 | 0 |
  | 960x540 | 15, 14 | not measured |
  | 960x540 and the layers | 7, 7 | 0, 0 |
  | 640x360 and the layers | 11, 9 | not measured |
  | Not drawn, and the layers | 5, 4 | not measured |

  Drawing every second frame instead was no better than every one. With the Bar
  open and at rest there were 3 to 9. The layers did not make the Bar slower to open.
- Runs like these differ a lot, so the versions were then compared by turns, four
  each, on the B8 with the wireframe (late frames in 2.6 s):

  | Version | Late frames |
  | --- | --- |
  | As it was | 19, 19, 21, 17 |
  | 960x540 and the layers | 16, 13, 12, 9 |
  | Also with the tile in focus enlarged at once, not over 100 ms | 6, 6, 7, 9 |
  | Also without the Bar's caption and shade | 7, 9, 7, 6 |

  The Bar already enlarged tiles at once for steps under 100 ms apart. It now does
  so under 250 ms, as the wheel's steps are often further apart than 100 ms.
- Half size (960x540) remained visibly softer on the thin waveform line and still
  dropped frames while scrolling overlays with the wheel, whereas not drawing
  WebGL at all gave the lowest late-frame counts above. Fading out in WebGL over
  220 ms also kept the shared `WebAppMgr` busy while overlays were opening on a
  B8 (pushing Bar and Settings presses past `barpress.js`'s 700 ms retry window).
  `radio-scene.js` now keeps full 1920x1080 resolution, stops WebGL immediately
  on `blur` or menu open, fades the canvas with CSS `opacity` (0.3 s) while
  keeping audio tracking synced in the background, and resumes cleanly when
  uncovered.
- The page inspector's `Page.captureScreenshot` gives a 1920x1080 picture of the
  page, WebGL included, though the TV's own capture has no picture of it.

## The refresh rate of pages and menus (C2, webOS 9.2.2; B8, webOS 4.4.3)

Whether Glasshouse's own pages and screen savers can be drawn at 120 frames a
second on a 120 Hz panel. 24 December 2026, OLED42C24LA and OLED65B8SLC. On the
C2 they can, by changing one number in the running kernel's memory. No setting
does it. 60 instead of 50 can be had on both without that.

The panel refreshes twice for each frame of the menu layer:

| What is on | TV | Refreshes a second | Frames a second |
| :--------- | :- | -----------------: | --------------: |
| A page of ours, no video before it | C2 | 100 | 50 |
| The radio screen | B8 | 100 | 50 |
| The page over a 60 fps clip | C2 | 120 | 60 |
| The page over a 120 fps clip | C2 | 120 | 60 |
| The page after the clip was taken away | C2 | 120 | 60 |

- Refreshes are `osd_irq` in `/proc/interrupts`. Frames are
  `/proc/lg/fbdev/fb0/flip_cnt`, which counts the pictures the TV really showed
  and does not depend on what a page says. The B8 has no `flip_cnt`: its frames
  are the page's own `requestAnimationFrame` count.
- Over 50, a page still starts its frames 60 times a second, so one in five has
  no refresh to go to: gaps of 16.7 ms, four times, then 33.3 ms. At 60 every
  gap was 16.7 ms.
- The clips were 1920x1080 H.264, muted, looped and full screen behind the page
  in a `<video>`. `com.webos.service.videooutput/getStatus` gave `frameRate` 60
  and 120 for them, so the TV does take 120 fps video.
- The rate the last video left behind stays: 60 went on after the clip was gone.
- The web engine is not the limit. A QML app that asks for its next frame as
  soon as one is shown also got exactly 60, over the 120 fps clip too. The
  window system's drawing thread waits in the kernel's `FBDEV_FlipFBImage`.

In the C2's kernel (5.4.268-320), read from the TV's flash:

- The driver counts refreshes and lets a frame through on every second one. Its
  log calls these "real vsync" and the ones between "fake vsync".
- The number it divides by is worked out once, as the driver starts: 2 where the
  menu layer refreshes at 120 Hz, 1 at 60 Hz. No setting, signal or video changes
  it later. Read from the running TV it was 2.
- `user_flip_opt` in `/proc/lg/fbdev` has nothing to do with it, and neither
  `/proc` nor the driver's `ioctl`s were seen to set it.
- So a 120 Hz source should leave the C2's menus at 60. This was not tried. An
  OLED55A2 is reported to draw them at the full rate over a 1080p 120 Hz signal
  (#1025), so other drivers differ.
- The B8's driver (kernel 4.4.84-150.glacier.2) has no such number: it lets a
  frame through on every refresh.

### 120 frames a second on the C2

Three things hold it back, each found once the one before was lifted. All of
them were changed in memory or under `/run`, so a restart puts them back.

1. The driver's number, from 2 to 1, written through `/dev/mem`.
2. The window system waits 5 ms before it draws again. That is Qt's own
   `QT_QPA_UPDATE_IDLE_TIME`, set to 0 for `surface-manager-daemon.service`,
   which has to be started again.
3. The web engine's own 60 a second, for pages only: `--disable-frame-rate-limit`
   in `WAM_EXTRA_FLAGS`, then `webapp-mgr` started again, which closes every app.

| Drawn | Changed | New pictures a second | Processor | Graphics |
| :---- | :------ | --------------------: | --------: | -------: |
| Pelagia, moving on every frame | nothing | 60 | | |
| Pelagia, moving on every frame | 1 | 88 | 7% | |
| Pelagia, moving on every frame | 1 and 2 | 120 | 9% | |
| Radio wireframe | nothing | 60 | 28% | 19% |
| Radio wireframe | 1, 2 and 3 | about 111 | 64% | 39% |

- Pelagia's 120 is `flip_cnt` and the saver's own `frameSwapped` count, which
  agree. Putting the number back to 2 took it to 60 at once.
- A saver has to move on every shown frame, from the clock, in `onFrameSwapped`.
  One that moves by a `NumberAnimation` stops at about 75, as Qt moves those on
  a 16 ms timer. Pelagia, Tesseract, Fireworks and Harmonograph as they ship got
  62 to 75, measured over the moving radio screen.
- With the web engine's limit off, `flip_cnt` reads about 120 whatever a page
  draws, so it proves nothing there. The wireframe drew 119.4 a second by its own
  count, and 93% of the refreshes had a new picture.
- With its limit off, the web engine does not wait for the screen: a page's
  `requestAnimationFrame` ran 240 to 390 times a second. A page has to hold itself
  back, and every other app on the TV would run as fast. Most of the added
  processor time is this: it was as high with the wireframe held to 60.
- Radio played with all three in place. In an earlier try, with the web engine
  started again before the window system, no channel would play until the TV
  was restarted. Why is not known.
- The number's place in memory differs with each firmware, but the driver's own
  code gives it away: `FBDEV_SyncWithVsync`, whose address is in
  `/proc/kallsyms`, loads the count of refreshes and the number, and divides one
  by the other within its first instructions. Both places read from there on the
  C2 were the ones found by hand. So other firmware, and other 64-bit models with
  the same driver, can be recognised without a list. Not tried on any other TV.
- Before writing, check that those instructions are the ones expected, that the
  number is 1 or 2, and that the count goes up with the refreshes. A wrong write
  can stop the TV until it is restarted.

- The window system and the web engine can be started again in standby. The TV
  stayed in standby and woke as usual.
- Moved on every frame, Tesseract and Fireworks also reached 120 on the C2. What
  each costs is on the [120 frames a second](../120hz.md) page.
- On the B8, Pelagia moved the same way got about 40 a second over the radio
  screen, so 120 is out of its reach though the driver allows it.
- On an OLED65C45LA (webOS 11.2.0, firmware 43.21.96, Linux 6.12.44-352,
  Weston 10, Chromium 132), `/dev/mem` and `/dev/kmem` are absent
  (`memory_open`'s `devlist` has null entries for minors 1 and 2), but
  `/dev/lg/sys0` (`SYS_Mmap`, `remap_pfn_range` with cached `vm_page_prot`) maps
  physical kernel memory without range checks, and `ekp=on` does not protect the
  divider in `.data`. `/proc/iomem`'s `Kernel code` starts at `_stext` (no
  4096-byte page gap as on Linux 5.4). `FBDEV_SyncWithVsync` matches the same
  ARM64 pattern, and writing `1` to the divider doubles `drmWaitVBlank`
  immediately (`49.96` → `99.92` Hz at 100 Hz `osd_irq`).
- `lg1k_connector_get_modes` exposes hardcoded 60.000 Hz modes, and
  `libweston-10`'s `weston_output_finish_frame` schedules each repaint at
  `stamp + 16.667 ms - repaint-window` (default 7 ms → `stamp + 9.67 ms`,
  capping flips at 50/60 fps even with divider 1) and skips ahead by 16.667 ms
  if `next_repaint - now < -1 ms`. Setting `repaint-window=16` under `[core]` in
  a `/run` copy of `weston.ini`, loaded via a `/run` copy of
  `/usr/bin/surface-manager.sh` and a systemd drop-in for
  `surface-manager-daemon.service`, unlocks 1:1 flips with `osd_irq`: Pelagia,
  Tesseract and Fireworks reached 119.9 fps at 120 Hz `osd_irq` (Pelagia
  119.5 fps at `repaint-window=15`; all three 99.9–100.0 fps at 100 Hz
  `osd_irq`). `QT_QPA_UPDATE_IDLE_TIME=0` is not needed there.
- `WebAppMgr` (Chromium 132, Ozone Wayland) stays running across a
  `surface-manager-daemon` restart and caps web pages (JS
  `requestAnimationFrame` and CSS `@keyframes`) at 60 fps (`59.2`–`59.6` fps)
  with divider 1 and `repaint-window=16` until `--disable-frame-rate-limit` is
  added to `WAM_EXTRA_FLAGS`; with it, a `transform: translate3d` page reached
  112.8 fps (58–61 flips per 0.5 s steady-state, `rAF` ~551 Hz) and a CSS
  `@keyframes` animation 117.3 fps (adding `--disable-gpu-vsync` gave no gain:
  108.0–113.1 fps).

### 60 instead of 50

A muted 60 fps clip behind the page moves the TV to 60, and it stays there after
the clip is gone.

| B8, radio wireframe | Refreshes a second | Frames a second |
| :------------------ | -----------------: | --------------: |
| Before | 100 | 49 |
| With the clip | 120 | 58 |
| Clip gone, the station chosen again | 120 | 60 |

- On the B8 the clip takes the player from the station. The sound stopped for
  some seconds and came back by itself once the clip was gone, so the clip has to
  play before the station starts.
- Memory left was the same, 240 MB.
- It lasted through five minutes in standby and through waking: 120 refreshes a
  second in both.
- A black 320x180 H.264 clip is enough, and is 7 KB for 3 seconds. 0.8 seconds
  of it moved the TV each time. A 640x360 one did not move it, on the one try.
- A 50 fps clip moves the TV back to 100 refreshes, so either can be tested.
- The same count tells the refresh rate at any time, two reads apart. A 50 Hz
  channel gave 100 a second on both (over the internet on the C2, by satellite on
  the B8), radio and Glasshouse's pages 120. The Metrics tab shows it. Not read
  with a 24 fps film or with VRR on.
- The C2 woke once at 100 refreshes. A 120-frame saver then got 100, and 50
  without the change. The clip before a station took it to 121.
- Not tried: a change of source.

## The size a TV draws web apps at (49LH630V, webOS 3.0; 55EG910V, webOS 2.2.3)

- LG gives web apps a 1280x720 surface on Full HD models and 1920x1080 on 4K ones
  ([LG's page](https://webostv.developer.lge.com/develop/specifications/app-resolution)).
  An app whose `appinfo.json` asks for 1920x1080 on a Full HD model is cut off, not
  scaled: only its top left two thirds show. With `"resolution": "1280x720"` it
  fills the screen (a 49LH630V, webOS 3.0,
  [#1675](https://github.com/rorygallagher2024/glasshouse/issues/1675); a 28MT49S,
  webOS 3.9.3, [free-my-tv#402](https://github.com/simbasjungles/free-my-tv/issues/402)).
- A 55EG910V (webOS 2.2.3) is Full HD too and shows a 1920x1080 app whole.
- A 32LQ630BPSA (webOS 7, 1366x768, `UHD: "false"`, `#2895`) scales 1920x1080
  apps to fill the screen; asking for `"resolution": "1280x720"` puts overlay
  apps (Quick Settings, Glasshouse Bar) in the top-left two thirds instead. So
  `lib/appsize.js` switches non-4K TVs to 1280x720 only on webOS 3 to 6, and
  removes any stale `app-size` file on webOS 7 and later.
- **The framebuffer does not tell them apart.** Both have a `virtual_size` of
  `1920,2160` and a 1920x1080 mode in `/sys/class/graphics/fb0`.
- `com.webos.service.tv.systemproperty/getSystemInfo` with `{"keys":["UHD"]}`
  answers `"true"` or `"false"`, as text. The 55EG910V answers `"false"`, so the
  webOS version is needed as well.
- A page is not always told: comparing `window.screen` with the window did not
  notice it on an LM5600
  ([NuvioTVSmart#2365](https://github.com/NuvioMedia/NuvioTVSmart/issues/2365)).
- The app manager reads `resolution` when an app is installed and when the TV
  starts, so a change to the installed file waits for a restart.
- Not known: whether other Full HD models on webOS 2 are like the 55EG910V, and
  what an 8K model answers.

## What works on webOS 2.2.3 (55EG910V-ZB, firmware 04.06.75)

Measured on 25 December 2026. The hardware is on its
[own page](tv-specs/eg910v.md).

**Web engine (WebKit 538.2)**

- A flex item comes out slightly narrower than its text, so the last word
  wraps. `white-space:nowrap` on the item cures it.
- An `<svg>` with `width:auto` is 300 px wide, whatever its `viewBox`.
- `@supports (display:flex)` is not matched, so it separates this engine from
  every newer one.
- The page gets the remote's Guide button (`keyCode` 458), as no key filter takes
  it. OK is `keyCode` 13, repeated while it is held; with the pointer showing it is
  a `mousedown`, and a `mouseup` and `click` once it is let go.
- There is no `Intl`, and `toLocaleDateString` ignores its options: every
  part of a date comes back as "December 25, 2026".

**Services**

- `com.webos.service.audio`, `acb`, `videooutput`, `oledepl`,
  `panelcontroller`, `bluetooth2` and `preloadmanager` answer "Service does
  not exist".
- `com.palm.connectionmanager` and `com.palm.wifi` have `getstatus`, all in
  lower case. The second gives `signalLevel` and `signalBars`.
  `/proc/net/wireless` stays at 0.
- `com.webos.service.tv.capture/executeOneShot` with `path`, `method`
  `DISPLAY`, `format`, `width` and `height` saves the screen, live video
  included.
- `/proc/lg/adec0`, `amst0`, `aren0` and `aad` hold only `author` and
  `command`, so the audio format has no known source. `com.webos.audio`
  gives the volume and the output, not the format.

**Glasshouse Bar**

- sam opens a web app with `defaultWindowType: overlay` over Live TV, and Live
  TV stays the app in front. The Bar's page drew this way, moved with the
  remote's arrows and closed on Back. The first launch loads it hidden, and a
  second with `press` opens it.
- `homerelay` held `LGE M-RCU - Builtin [0]` for 8 seconds. It reported the
  Magic Remote's Home key, and LG's launcher stayed shut. There is no
  `LGE Simple Premium` here, so the standard remote's Home key has nowhere to be
  passed on to.
- Joined up, a Home press written to `event4` opened the Bar over Live TV and a
  second one closed it. A press during the TV's screen saver ended the screen
  saver and opened nothing. A held press was not tried.
- **Never keep an overlay loaded here.** Launched with `preload`, the Bar drew
  nothing, but sam listed its window in front of Live TV and it had the number
  buttons: 1 did nothing with the Bar loaded, and showed LG's "1" as soon as its
  app was closed. The keys reached the compositor either way
  (`NL_MRCU_CONTROL_USE` in `/var/log/messages`). So the press loads it.
- The input bar, Glasshouse Settings and the Home Assistant bar draw properly
  too, tried by installing their apps by hand and launching each with a `press`.
  Glasshouse Settings was open in under 2 seconds from closed, with its values
  read. Launched without a `press` it takes itself for loaded ahead and stays
  hidden.
- There are no key filters, but `homerelay` sees every Magic Remote key, and
  holds back others as it does Home. A press of Blue and of Yellow written to
  `event4` opened Glasshouse Settings and the input bar over Live TV, their apps
  running 1.1 s and 1.3 s later, and a second press closed Settings.
- **From the press to the screen:** the input bar was up in a picture asked for at
  0.7 s, as it draws the inputs it last showed. Glasshouse Settings' page was open
  at 0.4 s and then waited until 1.1 s for the TV's settings, so they are now read
  from the press on. Leaving out its shade, its shadow or its font changed nothing.
  `setTimeout` and `requestAnimationFrame` in the page are no guide to when it is
  drawn; use pictures of the screen.
- The Magic Remote's device lists these keys besides the usual ones: 139
  Settings, 241 Input, 358 Info, 362 Guide, 787 List, 428 microphone, 779 Text,
  780 T.Opt, 829 AD, 934 Help, 994 the 123 button, 987 My Apps, 821 3D, 799 CC,
  771 Dash and 1022 advanced settings. It lists no streaming button. Which of
  them the remote has a button for was not checked.
- A standard remote (`LGE RCU`) has no second device to pass keys on to.
- One overlay is on screen at a time: loading the input bar's page with `preload`
  showed it over Live TV and closed Glasshouse Settings, then open.
- With Live TV on, the TV was 14.7% busy with Glasshouse running and 12.9% with
  it stopped, and LG's app manager answered in 40 ms and 41 ms. The server
  itself used 0.3% and about 50 MB.
- **Cold start.** The boot hook ran 36 s and 43 s into two starts, and the server
  had the Home button at 55 s and 82 s: Home opened LG's until then. The boot
  hook now starts the relay itself (`early-home.sh`) and the server takes it over.
  On a later start the picture was up at 22 s and the hook ran at 41 s: LG starts
  developer mode at 33 s, and Homebrew Channel's own steps take the 8 s after it.
  Home still opens LG's before then. The server, taking over at 55 s, then went 2 s
  without a word at 60 s and lost the button until 64 s, so `early-home.sh` now
  speaks for it over its first 30 s.
  On the next start a short press still opened LG's Home in place of the Bar: the
  server was busy for 3 s, and its timer for a held button came round before it had
  read the release. Stopping the server for 1.4 s just after a press does the same.
  With Meridian in Glasshouse Home's place the hook started nothing, as it looked
  for the Bar only: the server had the button at 57 s, lost it at 65 s and had it back
  at 69 s. The hook now does the same for Glasshouse Home, and `early-home.sh` speaks for
  the server over its first two minutes.
- **Installing or removing any app can stop LG's video player.** IPTV and BBC
  iPlayer then hang in every app: `getActivePipelines` keeps a new playback at
  `processState` `starting`, and `starfish-media-pipeline` sits idle. The TV's
  service hub (`ls-hubd`) reads its permission files again after an install, an
  update or a removal, and some of those reads leave the player unable to start.
  `ls-control scan-services` alone does it: 13 of 24 such reads left it
  broken, and it stayed that way, or working, until the next one. Switching
  Glasshouse Bar on installs its app, and LG's store had just updated iPlayer when it hung.
  Several of LG's own files in `/usr/share/ls2/roles` give different permissions
  to `com.webos.pipeline.*`, so which one counts after a read may be what
  varies; that part was not proved. Taking out Glasshouse's screen saver preview, whose
  file names it too, changed nothing. Closing Live TV and restarting
  `umediaserver` do not help. `lib/playercheck.js` has the player load a short sound after
  the apps change and at start, and has the hub read again until it runs.
- Volume lagged once, about 4 minutes into a start, with a load of 6 to 7 on two
  cores. LG's `tvservice`, `mojodb-luna` and `surface-manager` were the busy
  ones, and Glasshouse's server had 3% of the processor. The remote's keys pass
  through the relay, but a program waking 50 times a second there waited 6.5 ms
  at most at normal priority and 4.3 ms at -10, so the relay was not shown to
  be the cause. It runs at -10 now all the same.
- **LG's own guide database is the busiest thing after switching on.** The
  `mojodb-luna` started with `epgdb.conf` used about a third of a core from 80 s
  to at least 220 s after a cold start on Live TV, and was no longer among the
  busiest 50 minutes in. Glasshouse had no part in it.
- **Where Glasshouse's start goes** (55EG910V, Node 0.10, TV otherwise idle): 6.6 s
  of processor time in the first 12 s, then next to none. About 4.6 s is loading
  179 files and setting up, with 2 s of that compiling. Putting the dashboard page
  together took 0.4 s of each start, as Node 0.10 has no `gzipSync` to keep it
  with; it now waits for the first request. Starting 38 programs took 1.4 s, nine
  of them checks of Glasshouse's own apps, which now wait until the TV has been on
  for ten minutes.
- **What Glasshouse costs once started** (55EG910V, Live TV in front, no dashboard
  open, 30 minutes after switching on): stopped and started in turn, two rounds of
  each. The whole TV was 10.9 and 10.4% busy with it and 7.9 and 10.5% without.
  `getForegroundAppInfo` through `luna-send` took a median 37 and 34 ms with it, 36
  and 36 ms without; a fixed Python loop 533 and 514 ms, and 524 and 515 ms. A 10 ms
  sleep ended 0.13 ms late in all four. No page was read back from storage and
  nothing was swapped in. Memory free or in caches was 261 and 280 MB with it, 315
  and 314 MB without.
- The server's own share was 0.4 to 0.8% of a core over 20 to 30 s, and 22 s of
  processor time in its first 25 minutes, 6 of them starting. The relay used 0.1%.
  LG's `tvservice` used 13%.
- A guide for one playlist took 7 min 47 s at the lowest priority, so overdue IPTV
  reads wait 20 minutes from switching on here.
- **A cold start without the remote:** power off, wait two minutes for the TV to go
  fully off, and let LG's On Timer (`time.onTimerEnable`, `onTimerHour`,
  `onTimerMinute`) switch it on. The Wi-Fi came straight back, where after
  `/sbin/reboot` it once did not. Set `onTimerVolume` first (it was 10), and
  put back `onTimerChannel`, which the TV fills in when the timer is switched on.
- `homerelay` came in the Homebrew Channel package only, up to 0.198.2. An install over telnet
  or SSH had none, so with Glasshouse Home on, LG's ribbon opened first on every
  Home press.

**Playing video and radio**

- A `<video>` sends its events to `addEventListener` listeners, but there are no
  `on…` properties for `playing`, `ended`, `timeupdate`, `loadedmetadata`,
  `loadeddata`, `canplay`, `resize`, `pause`, `play`, `waiting`, `stalled`,
  `volumechange` or `seeked`. Setting one does nothing, so a page that waits for
  `onplaying` never hears that its channel plays. `onerror` works. `resize` is
  not sent at all. `assets/media-events.js` adds the missing ones.
- LG's media player speaks no TLS newer than 1.0. Of 14 https channel servers
  tried with TLS 1.0 alone, 8 answered and 6 refused. A channel of a server that
  refuses stays at `readyState` 0 with no error. The same playlist served over
  http by the TV itself plays.
- The TV's own curl (7.29, OpenSSL 1.0.1h) speaks TLS 1.2. `curl -1` asks with
  TLS 1.0 alone, and leaves with code 35 where that is refused.
- Every piece of every channel passed through Node 0.10 cost a quarter of the
  processor: with BBC One playing, the TV was 66% busy, and the server had 25%
  of that itself. Only servers that refuse TLS 1.0 go through it now, and the
  same channel leaves the TV 28% busy, the server under 1%.
- WebKit holds a covered page still. Opened again, it runs the replies it was
  holding before anything new, so the IPTV app took itself for covered and
  closed as it came to the front.
- The same stillness keeps the page from closing itself behind another app, so
  85 MB stayed in use after leaving IPTV. `closeByAppId` from the server ends
  it, which freed 33 MB at once.
- An https internet radio stream that is not HLS still goes to the player
  directly, and is not expected to play from a server that refuses TLS 1.0.

**How root starts**

- `/etc/init/devmode.conf` runs
  `/media/cryptofs/apps/usr/palm/services/com.palmdts.devmode.service/start-devmode.sh`
  at start-up where `/var/luna/preferences/devmode_enabled` exists. The Homebrew
  Channel's `jumpstart.sh`, copied there, starts the rest. This TV had the
  preference and not the file, so nothing of the Homebrew Channel or Glasshouse
  ran until the Homebrew Channel was opened by hand.
- After one `/sbin/reboot` from Glasshouse the TV did not join its Wi-Fi, even
  with the password typed again, until its power was cut. The cause is not
  known. Nothing of Glasshouse's was running on that start.

**Built-in placeholders of store apps**

- Netflix, Amazon, BBC iPlayer and Wuaki.tv are in `/mnt/otncabi` at version
  0.0.1, with a tile each. A download from the store goes to
  `/media/cryptofs/apps` in front of it, and removing that leaves the
  placeholder and its tile.
- `removeLaunchPoint` took Wuaki.tv's tile away at once, as on the 49UF850V.

**Temperature**

- Nothing gives one out. There is no `/sys/class/hwmon` and no
  `/proc/lg/pm`, `/sys/class/thermal` is empty, and no service or log names
  a temperature.
- The kernel has Linux's thermal framework, but no driver registers a sensor with it.
- LG's `tvservice` has the texts "Module Temperature Test" and "read Temperature
  data = %d", but they belong to its plasma panel code (`dil_vbe_pdp.c`,
  `API_SUMDSVC_ReadPDPModuleTemp`), not to an OLED panel. "TSD (Thermal shutdown)"
  is a status bit of the satellite dish supply.
- `overheating` and `temperatureSensorError` are only names in a list of reasons
  for switching off, shared by many models. No reading goes with them.
- The Wi-Fi chip (BCM43242) can't be asked either. LG's `wl` driver has
  `phy_tempsense`, but answers a read of it on this chip with "Operation not
  supported".

**Other readings**

- `com.palm.wifi/getstatus` has the Wi-Fi signal as a percentage:
  `networkInfo.signalLevel` 72 with `signalBars` 3.
- `com.webos.service.tv.display/getHDMIInfo` gives `HDMImode`, `width`,
  `height`, `frameRate` and `scanType`, all 0 on Live TV. Not tried with an HDMI
  device.
- `getLightSensorData` gives `backlightValue` 100 and an empty sensor list.
- The storage chip's wear is in debugfs, which is not mounted:
  `mmc0/mmc0:0001/ext_csd` is its 512 registers in hexadecimal. Byte 192 (its
  version) is 7, eMMC 5.0; 267 (pre-end-of-life) is 1, normal; 268 (life used) is
  1, up to 10%; 269 is 0, not defined.
- There is no CPU clock: `/sys/devices/system/cpu/cpu0` has no `cpufreq`.
- Live TV's channel is only in `/var/log/messages`, as `NL_CHANNEL_CHANGE` with
  `channel_name` and `channel_number`.

**Screen savers**

- Previews of 18 built-in screen savers were launched. Pelagia, Fireworks and
  Tesseract kept running with nothing drawn, and Live TV stayed visible.
  Pelagia and Fireworks were the same after 18 seconds. The other 15 drew.
  Frame rates were not measured.

## HDMI link error counters (C1, webOS 6.5.3)

`TMDS CED Valid/Error` in `/proc/lg/hdmi20/port<n>/status`, read once a second
with a PC at 4K 60 Hz over a 20 m cable that does not carry it cleanly, 25
December 2026:

- The counters start at 0 as the cable is connected and only climb. They are not
  started again by being read, and stay at 0x7fff once there.
- A new mode (4K 60 Hz to 30 Hz) clears them, with `Cable Connected Time`
  unchanged and `Stable Time Updated` changing within a second or so.
- At 4K 30 Hz over the same cable they stayed at 0.
- With no steady picture `Stable Time Updated` keeps the time of the last one.

## Fullscreen focus on the LG CX (OLED55CX6LA, webOS 5.6.2)

On firmware 04.64.00, shortening the fullscreen transition from 500 ms to
25 ms reduced the median wait for Home to receive system focus from 569 ms
to 109 ms. Browser focus alone was a poor predictor of when a remote key
would reach Home.

On this build the surface manager reads `fullscreen.wiperTime` under
`com.webos.surfacemanager` from WebOSCompositor's `settings.json`. The test
overlaid a temporary file in RAM and triggered a settings reload with
SIGHUP. The running compositor kept the same process ID. Restoring the
original file and reloading returned Home focus to 565 and 566 ms in two
checks.

Each row shows median times in milliseconds from an injected Home press
or an app launch request to the surface manager's focus notification.
Each setting had six warm returns to fullscreen Glasshouse Home and three
warm launches each of Dashboard and LG User Guide. The last column uses
the browser's focus event on those same Home returns.

| Transition (ms) | Home | Dashboard | LG User Guide | Home browser focus |
| ---: | ---: | ---: | ---: | ---: |
| 500 | 569 | 601 | 587 | 159 |
| 150 | 221 | 233 | 261 | 148 |
| 100 | 173.5 | 202 | 219 | 163.5 |
| 25 | 109 | 156 | 187 | 166.5 |

Direct switches between Dashboard and User Guide also changed, from
560–615 ms at the default to 174–184 ms at 100 ms, four switches each.
These switches bypassed Home entirely.

With the default transition, none of four Right presses injected at 300
and 450 ms moved the selected tile. At 25 ms all four did. Both settings
accepted both presses at 700 ms. These small samples measure input routing
on one TV. Physical handset latency, panel timing and other firmware
versions remain unmeasured.

## A Home press sent over the network (OLED55C24LA, webOS 10.3.1, firmware 33.31.68)

Reported in #2713, logged from a copy of Glasshouse's key filter:

- Home Assistant's `webostv.button` with `HOME`, and key code 125 through
  `com.webos.service.networkinput/test/sendKeyCode`, reach the filters as
  `Qt.Key_Meta` (16777250). The remote's Home is `Qt.Key_Super_L` (16777299).
- LG's filters open Home for either. A filter that keeps the Home key has to
  name both.

## HTTPS from Node 8.12 on the LG CX (OLED65CX9LA, webOS 5.6.2)

On firmware 04.64.00, `https.get` of `/usr/bin/node` (8.12.0) and
`/usr/bin/curl` (7.61.0, OpenSSL 1.0.2p) both answered 200 from github.com,
raw.githubusercontent.com and www.google.com, with certificate verification
on. TLS 1.3-only servers were not tried on the TV.

## Input banner and Weston key filters on webOS 11.2.0 (OLED65C45LA, firmware 43.21.96)

Verified on 27 December 2026 from disassembly of
`/usr/lib/weston/starfish-keyfilters.so` and `/usr/lib/libpreProcess.so.1`,
confirmed live via `config/setConfigs`:

- **Input launch banner:** `/usr/palm/applications/com.webos.app.inputcommon/qml/UserInterfaceLayer/Containers/MainViewLayer/InputBanner/InputBanner.qml`
  is present with a single `onVisibleChanged: {` block and no top-level
  `opacity:` or `Component.onCompleted:`.
- **Weston native C++ key filters (`starfish-keyfilters.so`):**
  `/usr/lib/weston/starfish-keyfilters.so` subscribes (`ServiceUser::subscribe`)
  to configd's `com.webos.surfacemanager.keyFiltersCpp`
  (`[{"handler":"...","file":"..."}]`). On each config update it locks its
  mutex, clears the loaded filter vector and reloads each entry live — without
  restarting `surface-manager-daemon`. Missing `.so` files or symbols are
  skipped.
- `dlopen(file, RTLD_LAZY)` handles are cached in a map keyed by file path, so
  replacing a library without restarting Weston needs a new filename (for
  example content-hashed `libglasshouse-keys-<hash>.so`).
- For each library it looks up optional `void init(StarfishKeyFilterInterface *)`
  (passing `WebOSInterfaceImpl::instance()`; logs an error if missing and
  continues) and each configured unmangled C handler symbol
  `int handler(KeyEvent *)` (ARM32 EABI soft-float Thumb-2, `e_flags`
  `0x05000200`).
- `KeyEvent` holds the `uint32_t` Linux evdev key code at `+0x24` and the
  `uint32_t` event state at `+0x28` (`0` press, `1` release, `2` repeat every
  50 ms). All physical remote keys reach the handler, including codes above 511
  that `networkinput/test/sendKeyCode` refuses: Netflix `1037`, Prime Video
  `1038`, Disney+ `1042`, Alexa `1086`, microphone/AI `428`, Guide `362`, Input
  `241`, CH+ `402`, colors `398`–`401`, and Home `773`. Magic Remote cursor
  show/hide arrive as `1198`/`1199` with press only.
- Return values match `libpreProcess.so.1`'s `handleKeyBlockByApp`: `0` =
  `NotAccepted` (skip remaining filters, deliver to foreground app), `1` =
  `Accepted` (consume), `2` = `NextPolicy` (pass to next filter).

## Dynamic services on webOS 11.2.0 (OLED65C45LA, firmware 43.21.96)

Verified on 27 December 2026:

- `/usr/bin/run-service` checks `/var/preferences/servicemanager/blocked-services.json`
  (`grep -w "\"$LS_SERVICE_NAMES\""`) and exits `1` before `exec "$@"`.
- `com.palm.uploadd.service` (`Exec=/usr/sbin/uploadd -v`) is `Type=dynamic`, so
  masking `uploadd.service` alone does not stop bus activation; adding
  `com.palm.uploadd` to `blocked-services.json` blocks it.
- `/usr/sbin/livepick` is absent; webOS 11 ships `/usr/sbin/livepick-plus`
  (`com.webos.service.livepickplus.service`, `Type=dynamic`).

## Process priority (`nice -10`) on the C2 and B8

Measured on 29 December 2026 on an OLED42C24LA (webOS 9.2.2) and an
OLED65B8SLC (webOS 4.4.3):

- **LG's scheduling hierarchy:**
  - C2 (webOS 9.2.2): `gal_renderd` runs at `RR 1`; `webos-bluetooth`,
    `wowplay`, `bootd` and `rmt-uta` at `NI -20`; `com.webos.app.hdmi1..4` and
    `com.webos.app.livetv` at `NI -19`; `pulseaudio` at `NI -11`.
    `surface-manager`, `WebAppMgr` (main and renderers) and `tvweb.js` all run
    at `NI 0`.
  - B8 (webOS 4.4.3): `se-kadpd` runs at `FF 1`, `qosm` at `RR 2`, `bootd` and
    `avf` at `NI -19`, `pulseaudio` at `NI -11`. Idle preloaded `WebAppMgr`
    overlays (`homebar`, `inputbar`, `settingsbar`, `habar`) are placed in
    `SCHED_IDLE` (`IDL`) while hidden.
  - Both TVs ship `/bin/nice` and BusyBox `renice`. `NI -10` sits below audio,
    HDMI/Live TV, Bluetooth and GPU processes, and above normal `NI 0` apps.
- **Interleaved `NI 0` vs `NI -10` measurements** (4 idle rounds; 3 busy rounds
  with four `NI 0` CPU loops saturating all 4 cores; overlay times from
  `NL_APP_LAUNCH_BEGIN` to `NL_VSC visible:true`; `tvweb.js` runqueue wait from
  `/proc/<pid>/schedstat`):
  - **Idle TV:** `tvweb.js` runqueue wait across 20 loopback `/api/homebar`
    calls dropped from `10.14 ms` to `2.08`–`3.61 ms` on C2 and from `5.72 ms`
    to `0.04`–`1.21 ms` on B8, but wall time was unchanged (`260 ms` on C2;
    `630` vs `610 ms` on B8) and overlay open times did not improve (C2
    `inputbar` `219.6` vs `216.0`–`237.6 ms`, `settingsbar` `233.4` vs
    `230.5`–`250.3 ms`; B8 `homebar` `445.0` vs `432.6`–`450.1 ms`, `inputbar`
    `352.5` vs `343.5`–`344.6 ms`).
  - **Busy TV (all 4 cores saturated at `NI 0`):** `tvweb.js` runqueue wait
    dropped 20–40× (`22.54` → `0.56 ms` on C2; `6.49` → `0.33 ms` on B8),
    saving about `8 ms` per API call on C2 (`810` → `650 ms` for 20 calls) and
    `2.5 ms` on B8 (`1360` → `1310 ms`). Overlay open latency on C2 was still
    unchanged (`inputbar` `374.2` vs `384.4`–`388.4 ms`, `settingsbar` `406.3`
    vs `408.1`–`412.4 ms`), because `sam`, `WebAppMgr`'s main/GPU process and
    `surface-manager` remain at `NI 0`.
- **Decision:** Not adopted. Normal-use latency is unchanged, overlay opens are
  unaffected even under saturation, and running `tvweb.js` at `NI -10` would
  propagate `-10` to spawned children (`luna-send`, workers) unless every child
  explicitly resets its priority (for example `iptv.js`'s relative `nice -n 19`
  would land at `+9` instead of `+19`).

