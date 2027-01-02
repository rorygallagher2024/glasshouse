# TV research: Audio, volume and HDMI CEC

eARC/ARC, DTS/DTS:X, WOWCAST and WOW Orchestra, AV sync, Bluetooth audio, sound capture, live audio decoder state, volume bar layout, CEC devices and ARC volume.

Back to the [TV research index](../TV-RESEARCH.md).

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

## The sound output on webOS 5 (43NANO793NE, webOS 5.6.2)

Checked with a TV tuner channel playing in Glasshouse's IPTV app, read-only,
on 31 December 2026:

- `/proc/asound/pcm` lists card 0 (`Mars`) with `MARS PCM` and `MARS ES`
  playback devices and three capture devices: `00-10: MARS PCM : MARS PCM :
  capture 1`, `00-11: MARS ES : MARS ES : capture 1` and `00-12: MARS
  DSNOOP : MARS DSNOOP : capture 1`. It offers no `capture App` or `lg115x`
  entry.
- `arecord -D hw:0,10 -f S16_LE -c 2 -r 48000` and the same on `hw:0,12`
  recorded stereo samples of the playing channel; `hw:0,11` failed with
  `Operation not permitted`. Recording did not interrupt playback. The MARS
  PCM device, `hw:0,10`, is read by Glasshouse.
- `/dev/lg/acap0` is present too.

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
- With no Bluetooth device paired, setting `soundOutput` to `bt_soundbar` is
  answered `returnValue: true`, and the setting still reads `tv_speaker` at once
  and seconds later (C2, webOS 9.2.2). In between, the TV showed a
  notification and the picture mode changed. A B8 (webOS 4.4.3) takes it and
  stays on `bt_soundbar`. Glasshouse asks `getPairedDevices` first and leaves
  the output alone.
- `tv_speaker_bluetooth` is left to the TV: with `bluetoothMode` on
  `surroundMode` it is for Bluetooth surround speakers, and a C4 (webOS 9.2) took it
  with nothing in the paired list.
- `removePairedDevice` takes `{address}` and answers error 1011, "There is no
  device in paired list", for one that is not paired (C2).
- `notifyDeviceSelectionMenuEntered` and `onDeviceSelectionMenu` refuse `{}`
  and the payloads tried as not matching their schema; scanning works without
  them.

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

## eARC port assignment across TV series (B4, webOS 10.3.2)

Reported in #1336 from an OLED77B46LA, webOS 10.3.2 (firmware 33.31.75).
While most LG OLEDs wire the eARC transceiver to HDMI 2 (B8, C9, CX, C1, C2,
C3, G3, C4, G4), the B4 series places the physical eARC port on HDMI 3.

`com.webos.service.arccontroller/getARCEDIDInfo` reports the hardware eARC port
number in its `arcHDMIPort` field (`3` on the B4, `2` on the G3). On older
firmware lacking that service (webOS 4), `com.webos.service.eim/getAllInputStatus`
identifies a connected audio system (`cecpDevType: 5`) and its port when
present, falling back to HDMI 2.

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

On an OLED55B65LA (webOS 11.2.0, firmware 43.21.88), with the TV speakers
alone, `com.webos.service.audio/master/getVolume` reported `tv_speaker` in
`volumeStatus.soundOutput`. The first report gave the current level. A press
of volume down at zero still gave a report. A change of mute could come
without a cause. With `volumeOSD` false only the Glasshouse display appeared.
Restoring the setting brought back LG's bar.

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

## App audio on a C1 (webOS 6, Sonos Arc Ultra on eARC)

On 2 January 2027 an OLED55C16LA had no `getAudioInputProperty`
(`Unknown method`). While Nuvio played, both `/proc/lgtv-driver/audio/adec.p0`
and `adec.p1` read `Start=0` and `Connect=UNKNOWN`, and `hdmi` read
`Codec=UNKNOWN`, so neither says anything of an app's sound. The sound settings
named the input `default`.

`/proc/aaudio/dsp0/dot_registry` had the decoder in use, but no port carried
`codec`, unlike webOS 9:

- Nuvio with Dolby Digital Plus and Atmos: `dec_ddp`, with `atmos=(bool)true`,
  8 channels, 32 bits and 48 kHz on out0. 731136 bytes in against 11827260 out
  gives 760 kbps.
- YouTube: `dec_opus`, shown at about 150 kbps. `dec_ddp` was gone after leaving
  Nuvio.

`passed` is reset by each read, as on webOS 9. With the Audio tab open during
Nuvio's Atmos playback no dropouts were heard over eARC.
