# Audio

Change how the TV sounds, and see what your soundbar or receiver is getting.

## Where the sound goes

![Simulated Dolby Digital Plus input with Dolby Atmos, six channels and an eARC connection](../screenshots/audio-path.png)

The diagram shows what the TV can report. **TV speakers** means the built-in speakers, as on the Control tab. On some older TVs, including the 55EG910V on webOS 2, you’ll see just the selected sound output.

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

![Volume display on the Audio tab: the sound system's volume and dimming the picture while muted](../screenshots/audio-volume-display.png)

| Setting | What it does |
| :-- | :-- |
| **Show the sound system's volume** | Shows your soundbar's or receiver's real level |
| **Dim the picture while muted** | Darkens the screen while the sound is muted, such as during adverts |

Choose how the volume looks on the [Appearance tab](appearance.md).

### Show the sound system's volume

On dedicated HDMI ARC output the dashboard keeps the number and slider when the TV synchronizes volume with the sound system. Otherwise it shows a dash until the receiver level is available. You can still use the volume buttons.

With a soundbar or receiver on HDMI ARC or eARC, the TV's volume bar often shows the wrong number. This setting shows the real one.

It works where your sound system tells the TV its level, or with a [Sonos](#sonos-soundbars) or [Bose](#bose-soundbars) soundbar you have connected here. The experimental receiver add-on can also read the level over the local network when neither option is available. On supported TVs, Glasshouse asks for the volume when the ARC reader starts. If the sound system doesn’t reply, press a volume button to get the first reading.

On webOS 5 and later with a supported remote, a receiver add-on can also send Volume Up, Volume Down and Mute over the local network. Grant control when installing it, enter the receiver’s address and switch on both reading and control in the add-on. If the add-on offers a volume step, choose how far each press moves the volume in its settings. Keep **Show the sound system's volume** on. LG handles the buttons until the receiver answers and takes them back if it stops responding.

With receiver control and **Dim the picture while muted** on, the picture darkens when the receiver confirms mute. Glasshouse checks every two seconds while muted so the picture also brightens if you unmute on the receiver. Switching away from ARC or losing the receiver clears its mute state.

??? note "Good to know"

    * On webOS 11, Glasshouse shows a display of its own, and hides LG's. Choose its look on the [Appearance tab](appearance.md).
    * On webOS 4, the TV's bar can't be changed, but the dashboard shows the right level.
    * With a [Sonos](#sonos-soundbars), the volume buttons move the soundbar by 1 instead of 2, and changes made in the Sonos app show too. If a firewall is between them, let the soundbar reach port 8083 on the TV. Set the firewall to reject the soundbar's other connections to the TV, not just drop (silently block) them. A rejected connection fails at once, but with a dropped one the soundbar waits about 15 seconds for an answer, and changes show late.
    * With a [Bose](#bose-soundbars), the volume buttons set the soundbar over your network, and changes made in the Bose app show too.
    * If a Sonos or Bose stops answering, presses do nothing for about two seconds, and then work as they did before.
    * The dashboard shows a dash until the first reading, and **−** and **+** in place of the slider. With a Sonos or Bose it has both.
    * Home Assistant's volume shows the TV's own count, except with a Sonos or Bose, where it shows the soundbar's level.
    * If the sound system never reports its level, switch this off to get the slider back.

## Bluetooth audio

Connect or remove headphones and speakers. To add one, put it in pairing mode and press **Find devices**, then **Pair**. On most devices, hold the Bluetooth or power button until a light flashes. A card shows each step, and says what to try if it does not connect.

![Bluetooth audio with a speaker paired, and a card pairing new headphones: a signal runs between drawings of the TV and the headphones](../screenshots/audio-bluetooth.png)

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
    | **DTS Enabler installed** | [DTS Enabler](https://github.com/josippapez/dts_restore_plus) is on this TV. It can play DTS in the TV's own apps, even where the table says DTS isn't advertised. |
    | **HDMI audio device detected** | A soundbar is plugged in. It doesn't confirm that ARC or eARC works. |

??? note "C9: only stereo from a Blu-ray player"

    A player that decodes DTS-HD itself, such as a Panasonic UB820, may send only stereo to a C9. elforeign's [C9 HAWK2 audio helper](https://github.com/elforeign/c9-hawk2-audio-helper) can change that. It is experimental, only for some firmware, and not part of Glasshouse. Read its instructions and back up the TV's calibration first.

## Network soundbar

Under **Network soundbar**, choose the make of the soundbar connected to the TV: [Bose](#bose-soundbars), [LG](#lg-wi-fi-soundbar), [Sonos](#sonos-soundbars) or **None**. Expand the section to load the selected soundbar. Dashboard updates stop when the section is closed or the page is hidden. Independent volume and sign-in services keep their existing settings.

After pairing, **Connect** becomes **Reconnect**. Use it to try again or to connect at a new IP address.

Only the one chosen is used. If it doesn't answer, the volume buttons go over HDMI-CEC, never to another make. Changing the choice keeps what you connected before, so you can go back to it. **Remove** deletes a connection.

### LG Wi-Fi soundbar

Control an LG soundbar from the web dashboard: volume, listening mode, speaker levels, tone and more. Choose **LG**, enter its IP address and press **Connect**. It can stay on HDMI eARC.

![LG Wi-Fi soundbar settings on a DS90TR](../screenshots/audio-ds90tr.png)

Tested with the DS90TR, SK10Y, SN8Y and SP8A. Other LG Wi-Fi soundbars may work.

??? note "Wireless sound with WOWCAST"

    * Pair the soundbar in LG's **Sound Out** settings first. It then appears under **Sound output**.
    * It doesn't work over 6 GHz Wi-Fi, or on a 5 GHz DFS channel. If LG gives either reason, move the TV to another 5 GHz channel.
    * A **WOW Orchestra** badge shows when the TV's speakers play along.

### Sonos soundbars

Works with the Arc, Arc SL, Arc Ultra, Beam and Ray. Choose **Sonos**. Glasshouse looks for the soundbar on your network and fills in its address: press **Connect**. If there are several, choose the one connected to the TV first. You can also enter its IP address. If the address changes later, Glasshouse finds the soundbar again.

You can then change **Night Sound**, **Speech Enhancement** and **Loudness**, and see the format it is playing. Local UPnP access must be switched on for the soundbar.

### Bose soundbars

For a soundbar set up in the Bose app, such as the Soundbar 700. SoundTouch models do not work.

**Internet access.** Volume control stays on your network. While Bose is selected, the TV contacts Bose to sign in and renew the session. Choose **None** or another make to pause renewal. Choose **Remove** under Bose to delete the saved sign-in from the TV.

Under the speaker’s name, **Status** shows the model, input, audio format and how many paired speakers are available. **Sound settings** shows the controls the soundbar and its accessories support. Press **Refresh** after changing the setup in the Bose app.

1. Choose **Bose** and press **Connect**. If several speakers appear, choose the soundbar by name, model and IP address, then press **Connect** again. You can also enter its IP address manually.
2. Press **Sign in at Bose** and use the account the soundbar is set up with. This is Bose's own website, so Glasshouse never sees the password.
3. The page the sign-in ends on can be blank or show an error. Copy its whole address, paste it in the Bose section and press **Finish**, within 15 minutes.

Then switch on [**Show the sound system's volume**](#show-the-sound-systems-volume).

You sign in once. If the sign-in goes 90 days without renewal, or the password changes, you may have to connect again. The TV then shows a message once, after it switches on, and the volume goes on over HDMI-CEC.

**Status** shows the model, whether the soundbar answers, how the volume is controlled and whether the sign-in is valid. If the model is missing, press **Reconnect** to read it. It keeps up by itself while it shows. A soundbar that was unplugged comes back without signing in again, also at a new address; **Refresh** tries at once. If the TV is waiting to renew the Bose sign-in, **Refresh** and **Reconnect** both retry the renewal immediately.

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
