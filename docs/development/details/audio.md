---
search:
  exclude: true
---

# Audio in detail

How this part of Glasshouse behaves, in full: limits, defaults, fallbacks and special cases. It is for people and agents who work on the code, and where the two disagree, the code is right. To use the feature, read [Audio](../../dashboard/audio.md).

## Overview

The Audio tab gathers the TV's sound settings, what the TV and its receiver
report about audio formats, and, on the few TVs it is offered on, the
experimental DTS forwarding switch. The web dashboard shows sound settings
and paired Bluetooth devices while the receiver diagnostics load in the
background.

**Preferred sound output** can restore an output such as HDMI ARC. It is off by default. If the TV switches output, Glasshouse waits two seconds and checks again before restoring the preference. Select **Off** when you want to switch freely between outputs.

**Pause while using headphones** is off by default. Choose a preferred output to enable the switch. While sound goes to wired headphones or Bluetooth audio, including speakers and combined TV outputs, Glasshouse leaves the route alone. Pairing a device has no effect. When that route ends, Glasshouse waits two seconds before restoring the preferred output if needed. Home Assistant can trigger on **Preferred Sound Output Restored** after Glasshouse confirms the output has changed. The event includes the previous and restored output.

## Sound

LG's own sound settings: sound output, sound mode, digital sound output,
Dolby Atmos, balance and automatic volume levelling, followed by **Tuning &
volume** (Adaptive sound control, Acoustic tuning, TV installation type, Volume
increase amount, DTV audio setting, TV Sound Mode Share, LG Sound Sync,
Simultaneous Bluetooth devices, TV power sound and **Sound test**), **AV sync**
(AV sync bypass, AV sync adjustment and per-output delay sliders) and each
HDMI input's audio format, each shown only where the TV offers it. With
**TV Sound Mode Share** on, **Sound mode** can show **AI Sound Pro** for a
compatible HDMI ARC soundbar. Both dashboards show **Sound mode (Sound Bar)**
when the TV reports that it is controlling the soundbar's mode over HDMI ARC
or WOWCAST. Soundbar mode control depends on the soundbar model and audio
format. Balance applies to the TV speakers.
Pass Through and Bitstream request encoded audio; PCM requests decoded audio.
As in LG's menu, only the input on screen can have its audio format changed.

The web dashboard's **Sound output** card lists **WOW Orchestra** in the
details below the output name while the TV reports that mode over HDMI
ARC or wireless WOWCAST. On the TV dashboard, the badge appears before **On**
in the **Also use TV speakers** row. If that switch is unavailable, the badge
appears beside the output name. Press OK on **Sound output** or **Sound mode**
to cycle through available choices. The TV applies the last choice after a
short pause or when the selection moves away.
When LG offers both modes for the selected output, **Also use TV speakers**
switches between that output alone and the combined mode, including Optical.
When switching between outputs that offer both modes, the TV speakers stay on
if they were on before.

Pair a new soundbar in LG's **Sound Out** settings to see WOWCAST in
**Sound output** and **Preferred sound output**. Both selectors disable
the wireless choices if LG reports a blocker, such as a DFS Wi-Fi channel.
On both dashboards, LG's reason appears below **Sound output**. While LG is
connecting or registering a soundbar, the same row shows connection progress.
A saved WOWCAST preference can be cleared while it is unavailable. Glasshouse can
reconnect a paired soundbar when the wireless connection is available.

A Wi-Fi 7 router can offer a 6 GHz band. LG WOWCAST is unavailable over
6 GHz Wi-Fi or on a 5 GHz DFS channel. If LG reports either reason, connect
the TV to 5 GHz Wi-Fi on a non-DFS channel.

### Equaliser

LG's five-band equaliser, from deep bass at 100 Hz to treble at 10 kHz, each from -10 to +10. LG uses it only in the **Standard** sound mode with sound on the TV's own speakers, so it is greyed out otherwise. A TV whose own menu has a switch for it, such as a B8, has it switched on by the first change; all five at 0 is the same as off.

## Volume display

**Volume display**, on the [Appearance tab](../../dashboard/appearance.md), changes how the TV's volume looks when you turn it up or down: **LG's own** bar, a **Dial** at the right edge, a **Slim bar** low on the screen, or a **Glass pill** at the top, in the **Colour** set there, as Glasshouse's brightness bar is. LG's mute icon stays as it is. With a sound system's volume shown, it uses the same look. **Dimmer in HDR** draws the dial or slim bar darker while HDR video plays, where white is much brighter; it is on unless you switch it off. Shown only on TVs where it can take the place of LG's volume bar, which the TV is checked for; not on webOS 4 or 11.

On supported TVs, Glasshouse's looks show the **WOW Orchestra** badge when LG's own bar would show it. WOW Orchestra uses the volume level LG reports. **Show the sound system's volume** follows the receiver or soundbar when it is selected as the sole output over HDMI ARC.

### The TV speakers on webOS 11

On webOS 11, where Glasshouse cannot draw in the TV's volume bar, **Volume display** offers **LG's own** bar, the default, or a display of Glasshouse's own: an upright **Pill** or a **Dial** at the right edge, or a **Dial, bottom right**. It is used while the sound goes to the TV's own speakers, alone or together with wired headphones. Bluetooth, headphones alone and optical keep LG's bar. A sound system's volume has [its own switch](#show-the-sound-systems-volume) and the same look. With LG's own chosen it keeps the last look, which the setting names.

LG's bar and mute icon are hidden once the display is ready, and come back if the display cannot be opened, the output changes or LG's own is chosen, unless the sound system's volume takes over. The display follows changes in volume and mute. At 0 or 100, another press in the same direction shows it only if the TV identifies the button in its report. The choice is in the settings backup.

### Show the sound system's volume

With a receiver or soundbar on HDMI ARC or eARC, the TV's own volume bar can keep showing the level the sound system first reported. **Show the sound system's volume** shows its real level in the TV's volume bar instead, as it changes, whichever remote changes it. It takes effect only while the TV's sound goes out over ARC, and only where the sound system reports its volume to the TV. Some TVs that keep no record of those reports, such as the C1, can be [read directly](#on-a-tv-read-directly), with nothing to buy or connect. On the others, connect a [Sonos](#with-a-sonos-soundbar) or [Bose](#with-a-bose-soundbar) soundbar. Either way, the TV's volume bar must be one Glasshouse can draw in. Between its reports, the TV's own volume buttons move the level by the sound system's step, which Glasshouse learns, such as half a level on a Denon receiver.

On webOS 11, where Glasshouse cannot draw in the TV's volume bar, the level is shown in a display of Glasshouse's own instead, with a speaker icon that is crossed while the sound system is muted. It is drawn as an upright **Pill** at the right edge, unless a **Dial** has been chosen under **Volume display** on the Appearance tab. The TV's own volume bar and mute icon are hidden once the sound system reports its level and a volume button has been pressed, for as long as the sound goes out over ARC, and come back when it no longer does or the setting is switched off. A sound system that never reports its level leaves the TV's own bar as it is, and so does a TV that keeps no record of its volume buttons being sent to the sound system, as with an LG SC9S soundbar. The remote's other keys go to what is on the screen while the bar is up. Its window stays open, unseen, while the sound goes out over ARC and the TV is on, so that a press shows at once. On a TV where that window takes a button all the same, it is opened only for each change from then on, until Glasshouse restarts, and the arrows, **OK** and **Back** it takes are passed on. Once Glasshouse has learned the sound system's step, after four presses, each press is shown at once rather than when the sound system reports it; while a key is held, the sound system's later reports do not take the bar back, and its last one is shown once the key is let go. The level and the step are taken from the TV's record of earlier reports as Glasshouse starts, so the first press shows the bar. A press of **Mute** shows the speaker icon at once, as some sound systems report few of them (a Sonos Arc). Muted from the sound system's own app or remote with no report, the icon can be the wrong way round until the next report or volume press.

The volume display keeps half steps reported by a receiver, such as 20.5. Whole levels still appear as 20 or 21.

![Horizontal volume bar showing 99.5](../../screenshots/volume-half-step.png)

#### On a TV read directly

On a TV such as the C1 that keeps no record, and where no Sonos or Bose is connected or the one that is does not answer, Glasshouse listens to the TV's own HDMI-CEC connection for the volume the sound system reports. The setting appears by itself where the TV allows it ([technical details](../native-cec.md)). The Linux reader waits for the TV to be on. Standby clears the level and stops the reader. Each time it starts on ARC, including after wake, it asks for the level once if the TV allows it. For five seconds after the request, the first reading and repeats of the same volume and mute state update the dashboard without opening the bar. A volume key ends this early. Without a reply, the first reading may come only after a volume key is pressed. Switching away from ARC stops the reader and clears its level. On webOS 4 the setting is unavailable because Glasshouse cannot draw the bar.

When the Linux reader can see key releases, rapid taps on **+** or **−** wait for the previous key to be released. Up to four taps can wait. The dashboard silently ignores extra taps while the queue is full. Switching away from ARC cancels them. Once Glasshouse learns that a tap moves one level, it estimates the new volume as soon as the TV sends the key. Each dashboard refresh reads the latest sound system level, even when other statistics are cached. This can show an estimate before the receiver replies.

#### With a Sonos soundbar

Connect the soundbar under [**Sonos**](#sonos-soundbars) and switch on **Show the sound system's volume**. The volume buttons on the TV's remote and on the dashboards then move the soundbar by 1 instead of 2, and the bar follows each press at once. A change made in the Sonos app or on the soundbar shows too, as soon as the soundbar tells the TV of it: a Sonos Arc took up to 30 seconds. With a firewall between them, it has to let the soundbar reach TCP port 8083 on the TV (the dashboard's port plus three). Opening that port is not enough where the firewall drops the rest: LG's own `upnpd` can subscribe to the soundbar too, on other ports that change. The soundbar tells its subscribers in turn, and waits about 15 seconds for one whose connection is dropped before it goes on to the next. The firewall therefore has to reject the soundbar's other connections to the TV, so that they are refused at once. They do not need to be let through. Where port 8083 is taken the system picks another, and the server's log says so. Where no event has come within a minute, the log says that a firewall may be in the way, and the TV asks again only when it next wakes: a soundbar waits for one it cannot reach before it tells the others, such as Home Assistant. For the same reason the TV stops following the changes in standby. If changes show late, another device or app the soundbar cannot reach may be the cause. Muted, the speaker is crossed and the level is fainter, and turning the volume up or down unmutes it.

If the soundbar stops answering, presses do nothing for about two seconds, and the TV's remote then controls it as it did before, until it answers again. Its level then comes from the TV's record of the sound system's reports, or on a TV [read directly](#on-a-tv-read-directly) from there. A soundbar that takes the TV's keys but reports nothing over CEC shows no level meanwhile, and the TV's own volume bar is back. Either way the soundbar is asked again by itself while the TV is on, after 11 seconds and then less often, up to once a minute, and at once as the TV's network comes up or back, and at a volume press. Once it answers, its level is read and the network takes over with no button pressed. It is not offered on webOS 4, where the bar cannot be drawn. The remote's buttons need a TV with the Magic Remote's two input devices; elsewhere they move the soundbar as before. They also need `bin/homerelay`, which installs made with `deploy.sh` lacked up to 0.198.2: there the dashboard moved the soundbar by 1 and the remote by 2. A standard remote's do too where the TV has no `LGE Simple Premium` device.

#### With a Bose soundbar

Connect the soundbar under [**Bose**](#bose-soundbars) and switch on **Show the sound system's volume**. It works as with a Sonos: the volume buttons on the TV's remote and on the dashboards step the soundbar over the network, by 1, and a level or mute changed in the Bose app shows as the soundbar tells of it. That comes over the connection the TV opens to it, so no port has to be let through a firewall. The connection is kept while the sound goes out over ARC and closed in standby.

The volume goes over HDMI-CEC, as with no soundbar connected here, whenever the soundbar cannot be asked: after the TV switches on until its network is up, with no Internet to renew a sign-in that has run out, and once the soundbar is found not to answer, which takes up to a second and a half. The volume buttons are then the TV's own, and the level is what the soundbar reports over CEC. Glasshouse goes back to the network by itself, as the sign-in is renewed or once the soundbar answers again. This is the same on a TV with LG's record of the reports and on one read directly. With the sign-in still valid, no Internet is needed. A press made in the second and a half before a soundbar is found not to answer is lost. With another make connected too, only the [one chosen](#network-soundbar) is used.

#### On the dashboards

While the setting follows a sound system over ARC, on any webOS, the volume on the dashboards is the sound system's own level rather than the TV's count of its keys, which moves one for each press whatever the sound system moves (a Sonos Beam moves two). Until the sound system has reported its level, a dash shows instead: after the TV switches on, or its sound comes back to ARC, some report it by themselves and others at the next press of a volume button. The level comes with **−** and **+** to step it in place of the slider, which would set the TV's count instead. A Sonos or Bose connected this way has the slider too, as its own level can be set; one that has stopped answering since the slider was drawn is not set, and neither is the TV. With a sound system that never reports its level, switch the setting off to see the TV's count and its slider. Home Assistant's volume shows the TV's count, except with a Sonos or Bose connected this way: there it shows and sets the soundbar's level, and mute the soundbar's.

### Dim the picture while muted

**Dim the picture while muted**, off by default, darkens the screen when the sound is muted, so commercials take less attention, and brings the brightness back with the sound. It lowers the TV's own panel brightness to 1, so everything on screen dims, LG's menus included, and the dashboards and Home Assistant show the lowered value meanwhile. Set the brightness while it is dimmed and yours is kept. In the TV app it is on the Picture tab.

## Bluetooth audio

The headphones and speakers paired with the TV, each with whether it is
connected. **Connect** or **Disconnect** one, or **Remove** it from the TV; a
removed device has to be paired again before it can be used.

To add a new one, put it in pairing mode, then press **Find devices**. Devices
found nearby are listed within a few seconds, and **Pair** adds one and
switches the sound to it. If a device doesn't connect, the dashboard says so:
check it is switched on and nearby.

A card under the list shows where this has got to, for a new device and for
**Connect**. It uses the tab's own drawings of the TV and headphones, joined by
the Bluetooth sign: rings spread from the sign while it searches, a green light
runs to the headphones while they pair or connect, and the line ends solid
green, or red with the reason below it. Bluetooth does not say whether a device
is headphones or a speaker, so the card draws both. It is closed with
**Close**, and goes by itself when the device is disconnected. With reduced
motion set, the drawing keeps still.

On a C9 the active output reads **Bluetooth** when the TV sends sound to
the headphones.

While Bluetooth audio is connected, LG takes Game Optimizer out of the picture
modes and may switch the picture mode, with its own message on screen. Game
Optimizer comes back when the device disconnects.

Paired devices can also be connected and disconnected under **Sound** on the
[Control tab](../../dashboard/control.md). The section isn't shown on TVs without Bluetooth
audio, or in the TV app.

The TV app's **Audio** page has the settings, the sound test and DTS forwarding.
The readings on this page, such as the incoming format and what the receiver
supports, are only on the web dashboard.

## Network soundbar

**Network soundbar** under Audio in the web dashboard holds one choice: **None**,
**Bose**, **LG** or **Sonos**, with only the chosen one's section
below. The TV app shows a Sonos's settings only while it is chosen. The volume is
set over the network for a Bose or a Sonos, and over HDMI-CEC with an LG, with none, or while the chosen one
cannot be asked. Another make paired earlier is never used in its place.

**Connect** becomes **Reconnect** while a pairing is saved. An address that is refused is marked, with the
reason under it, and the soundbar connected before stays.

With the soundbar removed, or **None** chosen, **Show the sound system's volume** goes
on over HDMI-CEC only where the TV keeps LG's record of the reports or has the
[reader](#on-a-tv-read-directly). `deploy.sh` does not install the reader
([how to build it](../native-cec.md)): without either, the setting goes away and the
dashboards show the TV's own count.

Changing the choice keeps every pairing. Choosing **None** or another make
stops Bose renewal, including at startup and wake. If Bose has already
returned a replacement refresh token, the TV saves it for next time.
Selecting Bose again resumes renewal. Until a choice is made, a soundbar already connected is
the one chosen: a Bose, then a Sonos, then an LG.

The Audio tab reads the selected soundbar once, even with **Network soundbar** collapsed. Opening it during that read shares the request. Collapsing the section stops the dashboard polls or LG event stream but keeps the last readings until the make changes or the user leaves Audio. Reopening shows those readings immediately and resumes updates.

## LG Wi-Fi soundbar

On the web dashboard, choose **LG** under **Network soundbar**, enter the local IPv4 address of the soundbar and choose **Connect**. The bar can keep playing over HDMI eARC. **Playback** holds input, volume, mute and audio delay. **Sound processing** holds the listening mode, Night mode and volume processing. **Speaker levels** adjusts individual channels and **Tone controls** adjusts bass, midrange and treble. **Device settings** holds power, display and voice feedback. The slider and mute switch use the bar’s own readings. On HDMI ARC/eARC, **TV-reported volume** appears below the slider label when the TV reports a different numeric level. It updates with the regular Glasshouse remote every two seconds. A setting the bar does not confirm returns to its last reported value. **Remove** forgets the saved connection. Use ThinQ for AI Room Calibration.

When the soundbar is playing TV audio over WOWCAST, **Input** shows
**LG WOWCAST**. Choose the wireless route under the TV's **Sound output**.

The DS90TR, SK10Y, SN8Y and SP8A have been tested. Other LG Wi-Fi soundbars that answer the same local protocol are untested.

## Soundbar and receiver

Whether a soundbar or receiver is connected over HDMI ARC or eARC, and which
audio formats the TV and the receiver say they support: useful when Dolby Atmos
or DTS doesn't come through. On the web tab, the live audio signal path sits
above **Soundbar and receiver**, below sound settings and Bluetooth audio.
Open **Soundbar and receiver** for the format support table and DTS status.
**DTS Enabler installed** beside the TV's model means that tool is on the TV and
has run since the TV started. It does not check that DTS plays, and the table
still shows what the TV advertises over HDMI.
The audio coming in, where the TV sends it, and the return channel it has
negotiated with the receiver (ARC, eARC or none). The negotiated link is
separate from the eARC setting.

Some older TVs, such as a C9, cannot say which return channel they use. When
one soundbar or receiver is connected over HDMI, the tab then shows **HDMI
audio device detected**, with its name and HDMI port. That says it is plugged
in, not that ARC or eARC is working or which formats it takes.

A TV that reports none of this, such as a 55EG910V on webOS 2, does not show the
section, and lists only where its sound goes.

For Dolby and DTS playback, **Incoming audio** can show the format without
a channel count. Some TVs report only how many channels they use internally
or for the connection to the receiver.

**No audio** means nothing is playing that the TV can see. **Playing (format
not reported)** means an audio pipeline is active but the TV did not report a
codec name for it. **Live
audio status unavailable** means the TV cannot report what audio comes in; it
does not mean the sound has stopped. webOS 6 names no codec for an app's sound.
There the TV's decoder is used instead: Opus and Dolby Digital Plus with Atmos
are named, other decoders show **Playing (format not reported)**, and an app
with no decoder loaded shows **Live audio status unavailable**. Dolby without
Atmos is not named, as one decoder plays both Dolby Digital and Dolby Digital
Plus. Where the TV reports how many channels
come in, **Incoming audio** gives the number (and on webOS 6 and webOS 9+ TVs with
`/proc/aaudio`, an approximate compressed bitrate such as `~127 kbps`, measured
on demand when the Audio tab opens). Where the HDMI source also says
which speakers they are for, it draws them and names the layout, such as
**5.1 Surround**.

For native PCM playback, including LPCM in a transport stream, **Incoming
audio** can show the source count and rate, such as **PCM · 6 channels ·
48 kHz**. The TV can convert the signal before sending it to the receiver.
If the TV doesn't identify a unique app input, its original format label
may remain visible.

On a 55NANO916NA running webOS 5.6.2, the active HDMI decoder reports PCM
layouts in `SrcChannel`. Incoming audio counts 5.1 as six channels and 7.1
as eight. This describes the source only. The receiver may play fewer channels.

An app can hand the TV TrueHD in a MAT stream after declaring another format,
as Plyn does on webOS 11. Where the TV's audio driver shows that stream,
**Incoming audio** says **Dolby TrueHD / MAT** in place of the declared
Dolby Digital Plus or PCM, and so do Home Assistant and Prometheus. It gives no
Atmos, channel count or rate then: the driver has only the stream's own. The driver
is asked once as a stream starts, not while it plays, since each look can hold up
the sound for a moment.

On the B8 (webOS 4.4), with the sound on the TV speakers or headphones,
**Sound output** also shows **TV audio delay**: how long the TV holds back its
own sound, AV sync included. It is not the whole delay: the picture's
processing and a receiver's own delay are not part of it.

Below it, each format as the TV advertises it to the current HDMI source (or, when no HDMI input is active, what all HDMI inputs agree on, keeping differing ports unknown), and
as the ARC or eARC receiver advertises it. Unknown stays unknown when the TV
does not report a value. DTS:X is shown when explicitly advertised by the
receiver or when the HDMI declaration includes the DTS:X Profile 1 bit;
a DTS-HD entry alone does not establish DTS:X. A listed
format is not proof of working pass-through; the receiver's incoming-signal
display confirms what arrives.

On a C9 with a HAWK2 HDMI switch, the input declaration comes from LG's
native switch readback. The lower HDMI driver buffer and the `TrueHD` family
name do not describe that switch's current source-facing EDID. A failed native
read remains unknown.

A C9 owner with a player that decodes DTS-HD to PCM, such as a Panasonic UB820, may get only stereo PCM where the receiver can take 5.1. elforeign's separate [C9 HAWK2 audio helper](https://github.com/elforeign/c9-hawk2-audio-helper) changes what HDMI 1 tells the player so it sends 5.1. It is experimental, firmware-specific and not part of Glasshouse: read its README, and back up the TV's calibration first.

**HDMI channel information**, where available on HAWK2, shows the source's
Audio InfoFrame channel count and an explicitly reported sample rate. An
unspecified rate stays blank. Metadata can remain during a pause; it does not
identify the codec, establish active playback or confirm the receiver's audio.

**TV playback declarations** lists the formats and channel limits in LG's
media configuration for apps on the TV. They describe playback, not what
reaches a receiver.

## Experimental DTS forwarding

The section shows only on a TV with one of the helpers below installed, or the
exact TV and firmware the native package was qualified on. Every other TV has
no forwarding section.

Controls a separately installed
[lg-g5-dts helper](https://github.com/dakenf/lg-g5-dts/tree/ac5f3e3e1d7f034ad1f35c43ae7c722aeae798ae).
It is offered only for the pinned prebuilt package on an OLED77G5RLA with
firmware 33.30.80 and kernel `5.4.268-329.ptl4tv.5`, forwarding HDMI 3 over
eARC. Before enabling it, Glasshouse checks the model, firmware, kernel, the
helper's manifest, runtime files and boot hook, that the output is HDMI ARC
with Pass Through, and that the receiver advertises DTS and DTS-HD. The helper
handles both; a receiver with DTS alone needs a separately qualified helper.
Other TVs and builds are refused. Glasshouse does not download or install the
helper.

Enabled and active are separate states: the switch shows whether the helper is
running, and its description whether it reports an active forwarding route.
Switching off runs the helper's full restoration, which can interrupt HDMI
audio briefly. Enabling takes two presses; disabling takes one.

A separate native-app profile is available on OLED83G54LW.BEKYLJP firmware
33.31.68 with the matching native forwarding package installed. The default
mode forwards 48 kHz DTS core. An opt-in HD mode forwards complete DTS-HD MA
and DTS:X frames on an eight-channel 192 kHz HBR carrier. The mode is selected
with the package's `control.py mode core|hd` command before playback; the
switch enables or disables the selected mode for the shared TV media service.
It requires HDMI ARC output with an active eARC link, Pass Through and
receiver DTS support. HD mode also requires receiver DTS-HD support. Enabling
restarts TV media playback.

The description distinguishes preparation, active HD payload and a core-only
source. It reports the TV's forwarding state; the receiver's incoming-signal
display confirms reception. HD starts and recovers with silence until the
output has settled. Frames that exceed the carrier capacity stop playback
rather than silently dropping the HD extensions.

While forwarding is enabled it replaces LG's DTS handling in TV apps, so a DTS
stream that starts without the eARC set-up above (TV speakers selected, Pass
Through off, or the receiver on plain ARC) is refused and does not play. The
description then gives the reason for the last refused stream.

Switching to another app releases the DTS route. The DTS app takes it back
when playback resumes; an ordinary app switch is not reported as an error.

Both modes are qualified on the OLED83G54LW with a Denon AVC-A10H, through
Plex and LG's media service, including seek, pause, notifications, end of
stream, player-crash recovery and disabling and re-enabling. Ordinary ARC and
other firmware remain unqualified.

This capture is from the OLED83G54LW during native HD playback. The status
describes frames sent by the TV; receiver identification was checked
separately.

The helper's upstream trial recorded DTS and DTS:X on the OLED77G5RLA,
with a Ugoos SK1 source and Samsung HW-Q950A receiver. That result does not
qualify the Glasshouse integration or a different G5 size, firmware or kernel.
The forwarding route uses the TV's existing DSP; it does not add a TV-app DTS
decoder. A G5 model name alone does not enable the switch.

This G5 screenshot uses illustrative data to show the control. It is not a
capture from a G5 or evidence of DTS reaching a receiver.

A failed reading removes the web tab's controls until a successful refresh.
Readings started before a forwarding change cannot replace its result.

## Sonos soundbars

Choose **Sonos** under [**Network soundbar**](#network-soundbar). With none connected, Glasshouse
searches the network for three seconds each time the section is opened and after **Remove**. The only one found is
named and its address filled in. Several are listed with their room, model and IP address. Other Sonos
speakers are left out, and none is connected before **Connect** is pressed. **Connect** with the address left empty
searches too, and connects the only one found at once.
**Connect** works during the search too, for an address already known.
Where the network does not pass the search on, enter the soundbar's
private IPv4 address instead. Local UPnP access must be enabled on the soundbar.
Glasshouse recognizes the Arc, Arc SL, Arc Ultra, Beam and Ray. It saves the
address and checks the device identity before each command.

Both dashboards show the TV audio format the soundbar reports. **Night Sound**,
**Speech Enhancement** and **Loudness** appear when the device reports an
on/off value. Use the Sonos app for the Arc Ultra's four speech levels.

With the soundbar connected, [**Show the sound system's volume**](#show-the-sound-systems-volume)
can show its level on the TV as the
volume buttons are pressed, also where the TV itself is not told the level.

If the soundbar stops answering while it is in use or its settings are shown, it is searched for by its
ID, and a new address is saved. The next search waits 15 seconds, then twice as long each time up to
5 minutes, until the soundbar answers again. **Reconnect** at the old address looks for it
too. **Remove** forgets the connection.

## Bose soundbars

For a soundbar set up in the Bose app, such as the Soundbar 700. SoundTouch
models use another protocol and do not work.

1. Choose **Bose** under [**Network soundbar**](#network-soundbar), then **Connect**. The
   TV looks for speakers over mDNS. If several answer, choose one and press
   **Connect** again. The list shows the service instance name and the model
   (`PNAME`) when available, plus the IP address. Choosing a speaker fills in
   the address. It can also be entered manually.
2. Choose **Sign in at Bose** and sign in with the account the soundbar is set
   up with. This is Bose's own website: Glasshouse never sees the password.
3. The sign-in ends on a page that can be blank or show an error. Copy its whole
   address, paste it in the Bose section and choose **Finish**. A sign-in has to
   be finished within 15 minutes.

The sign-in is done once. While Bose is selected, the TV renews it as it starts, as it wakes and every
few hours while it is on. Bose ends it after 90 days without a renewal, as when
the TV is off or offline that long, and can end it sooner, such as after a
password change. The section then asks to connect again, and the
TV shows a message, once for each sign-in and only between 20 seconds and two
minutes after a wake. A sign-in is taken to have ended only where Bose refuses
it, not while Bose cannot be reached.

The model in **Status** comes from the mDNS `PNAME` saved at pairing.
**Reconnect** can add it to an older pairing. The heading keeps the name
chosen in the Bose app.

**Status** asks the soundbar when the Audio tab opens, every five seconds while it
shows and at **Refresh**. It tells
apart a soundbar that does not answer, one that refuses the sign-in, a sign-in
that Bose has ended and one that is waiting to be renewed, and says when the
volume is not set over the network because **Show the sound system's volume** is
off or the sound does not go out over ARC.

A soundbar unplugged from the network is noticed within about 20 seconds, or at the
next press, and tried again after 5 seconds, then 10, 20 and so on up to once a
minute, or from 11 seconds up where HDMI-CEC has taken over. One that is not reached is also looked for by its ID over mDNS, at most every
15 seconds, and followed to a new address. Its certificate still has to match.
**Refresh** and **Reconnect** bring a delayed sign-in renewal forward. Status
polls leave the retry schedule alone. While renewal is pending, **Reconnect**
saves a new address once the device ID and certificate match. If a volume
probe at a new address fails, the field stays marked even if the saved address
answers the next poll. **Reconnect** asks for a new sign-in when
Bose rejects renewal, even while the old access token still works, or when
the soundbar refuses the token. A timeout keeps the pairing.
Opening Audio with Bose selected, refreshing or connecting reads capabilities, accessories and supported settings. The dashboard keeps the displayed values. The TV remembers only which input and format endpoints the paired bar supports. Every five seconds while visible, the panel checks the connection and reads only those supported endpoints. If the soundbar left part of the full read unanswered, up to three of those checks repeat it, and settings already read stay. A change rechecks the capability, the setting’s choices or range and any required speakers, then reads back the value. The EQ switch is available only for bars offering both EQ_OFF and EQ_AIQ_A. Retail profiles are excluded.

The connection is not in settings backups. **Remove** deletes it from the TV.

Bose's certificates are checked against the roots built into the TV's Node, and where
those refuse them, against the TV's own list in `/etc/ssl/certs`.

Bose publishes no interface for this. Glasshouse signs in as the Bose app does,
so a change at Bose can stop it working.
