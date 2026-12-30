# Audio

Change how the TV sounds, and see what your soundbar or receiver is getting.

## Where the sound goes

![Simulated Dolby Digital Plus input with Dolby Atmos, six channels and an eARC connection](../screenshots/audio-path.png)

The diagram shows what the TV can report. On some older TVs, including the 55EG910V on webOS 2, you’ll see just the selected sound output.

A pulse follows incoming audio to the TV. It continues towards a soundbar or receiver when the TV reports an active ARC or eARC link and an outgoing format. Check the receiver’s display to confirm what arrived. The waveform is an illustration.

HDMI channel information can stay on screen when playback pauses. When the source identifies individual speakers, the small seating diagram shows their positions.

![MP3 audio at 44.1 kHz sent to the headphone output with a 35 ms TV audio delay](../screenshots/audio-headphones.png)

## Sound

![Audio tab on a G3: sound output, digital format, balance, automatic volume and eARC](../screenshots/audio-g3-sound.png)

LG's own sound settings in one place. You see only the ones your TV has.

| Group | What is in it |
| :-- | :-- |
| **Sound** | Output, sound mode, digital format, Dolby Atmos, balance and automatic volume |
| **Tuning & volume** | Acoustic tuning, installation type, volume steps, Bluetooth and sound test |
| **AV sync** | Bring the sound in line with the picture, for each output |
| **HDMI inputs** | Each input's audio format, while it is on screen |

For Dolby and DTS through a soundbar or receiver, choose **Pass Through** or **Bitstream**. **PCM** makes the source decode the sound first.

### Keep one sound output

* **Preferred sound output** goes back to the output you choose, such as HDMI ARC, whenever the TV switches away from it.
* **Pause while using headphones** leaves headphones and Bluetooth alone while you use them.

### Equaliser

Five bands from bass to treble. It works only in the **Standard** sound mode, on the TV's own speakers.

![Equaliser: five sliders, from 100 Hz to 10 kHz](../screenshots/audio-equaliser.png)

## Volume display

![Volume display on the Audio tab: the look of the volume bar, the sound system's volume and dimming the picture while muted](../screenshots/audio-volume-display.png)

| Setting | What it does |
| :-- | :-- |
| **Look** | LG's own volume bar, a **Dial**, a **Slim bar** or a **Glass pill**. Not on webOS 4. On webOS 11 it is for a sound system's volume only, with [looks of its own](#show-the-sound-systems-volume). |
| **Dimmer in HDR** | Makes Glasshouse's looks darker while HDR plays |
| **Show the sound system's volume** | Shows your soundbar's or receiver's real level |
| **Dim the picture while muted** | Darkens the screen while the sound is muted, such as during adverts |

### Show the sound system's volume

With a soundbar or receiver on HDMI ARC or eARC, the TV's volume bar often shows the wrong number. This setting shows the real one.

It works where your sound system tells the TV its level, or with a [Sonos soundbar](#sonos-soundbars) you have connected here. Where the TV exposes no ARC volume reading, connect a Denon receiver by its local IP address or hostname in the volume section. On supported TVs, Glasshouse asks for the volume when the ARC reader starts. If the sound system doesn’t reply, press a volume button to get the first reading.

??? note "Good to know"

    * On webOS 11, Glasshouse shows a display of its own, and hides LG's. **Look** makes it an upright **Pill** or a **Dial** at the right edge, or a **Dial, bottom right**.
    * On webOS 4, the TV's bar can't be changed, but the dashboard shows the right level.
    * With a [Sonos](#sonos-soundbars), the volume buttons move the soundbar by 1 instead of 2, and changes made in the Sonos app show too. If a firewall is between them, let the soundbar reach port 8083 on the TV. Set the firewall to reject the soundbar's other connections to the TV, not just drop (silently block) them. A rejected connection fails at once, but with a dropped one the soundbar waits about 15 seconds for an answer, and changes show late. The remote's buttons need the Homebrew Channel package.
    * A connected Denon receiver is read from its Telnet volume stream and shown to one decimal place; HTTP on local port 8080 is used if the stream is unavailable.
    * If a Sonos stops answering, presses do nothing for about two seconds, and then work as they did before.
    * The dashboard shows a dash until the first reading, and **−** and **+** in place of the slider.
    * Home Assistant's volume shows the TV's own count, except with a Sonos, where it shows the soundbar's level.
    * If the sound system never reports its level, switch this off to get the slider back.

## Bluetooth audio

Connect or remove headphones and speakers. To add one, put it in pairing mode and press **Find devices**, then **Pair**.

![Bluetooth audio on a B8: a paired pair of headphones, with Find devices, Connect and Remove](../screenshots/audio-bluetooth.png)

While Bluetooth is connected, LG makes Game Optimizer unavailable. It comes back afterwards.

## Soundbar and receiver

Find out why Dolby Atmos or DTS isn't coming through. This is on the web dashboard only.

![Formats the TV and the receiver say they support, on a G3](../screenshots/audio-g3-formats.png)

* **Incoming audio** is what the TV is getting now.
* The table shows which formats the TV and your receiver say they support. Your receiver's own display shows what really arrives.
* **Unknown** means the TV doesn't say.

??? note "What the messages mean"

    | Message | Meaning |
    | :-- | :-- |
    | **No audio** | Nothing is playing that the TV can see |
    | **Playing (format not reported)** | Sound is playing, but the TV doesn't name the format |
    | **Live audio status unavailable** | This TV can't say what is coming in. The sound still works. |
    | **HDMI audio device detected** | A soundbar is plugged in. It doesn't confirm that ARC or eARC works. |

??? note "C9: only stereo from a Blu-ray player"

    A player that decodes DTS-HD itself, such as a Panasonic UB820, may send only stereo to a C9. elforeign's [C9 HAWK2 audio helper](https://github.com/elforeign/c9-hawk2-audio-helper) can change that. It is experimental, only for some firmware, and not part of Glasshouse. Read its instructions and back up the TV's calibration first.

## LG Wi-Fi soundbar

Control an LG soundbar from the web dashboard: volume, listening mode, speaker levels, tone and more. Enter its IP address under **LG Wi-Fi soundbar** and press **Connect**. It can stay on HDMI eARC.

![LG Wi-Fi soundbar settings on a DS90TR](../screenshots/audio-ds90tr.png)

Tested with the DS90TR, SK10Y and SN8Y. Other LG Wi-Fi soundbars may work.

??? note "Wireless sound with WOWCAST"

    * Pair the soundbar in LG's **Sound Out** settings first. It then appears under **Sound output**.
    * It doesn't work over 6 GHz Wi-Fi, or on a 5 GHz DFS channel. If LG gives either reason, move the TV to another 5 GHz channel.
    * A **WOW Orchestra** badge shows when the TV's speakers play along.

## Sonos soundbars

Works with the Arc, Arc SL, Arc Ultra, Beam and Ray. Enter the soundbar's IP address under **Sonos** and press **Connect**.

You can then change **Night Sound**, **Speech Enhancement** and **Loudness**, and see the format it is playing. Local UPnP access must be switched on for the soundbar.

## Experimental DTS forwarding

Sends DTS from the TV to a receiver, on two TVs only: an OLED77G5RLA and an OLED83G54LW, each with exact firmware and a separately installed helper. No other TV shows this section.

??? note "Requirements"

    | | OLED77G5RLA | OLED83G54LW |
    | :-- | :-- | :-- |
    | **Firmware** | 33.30.80 | 33.31.68 |
    | **Helper** | [lg-g5-dts](https://github.com/dakenf/lg-g5-dts/tree/ac5f3e3e1d7f034ad1f35c43ae7c722aeae798ae) | The matching native forwarding package |
    | **What it forwards** | HDMI 3 | DTS in the TV's apps |

    * The output must be HDMI ARC with **Pass Through**, over eARC, to a receiver that supports DTS.
    * On the OLED83G54LW, switching it on restarts whatever is playing.
    * While it is on, DTS doesn't play in apps without that setup. The dashboard says why.
    * [Audio in detail](../development/details/audio.md) has the modes and what was tested.
