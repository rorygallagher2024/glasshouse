# Experimental Linux CEC reader

The optional helper reads the TV's own HDMI-CEC hardware, which the kernel offers as `/dev/cec0`, and needs it to support monitor mode. The helper opens the adapter read-only in `CEC_MODE_MONITOR` alongside LG's EIM. It forwards volume keys and audio reports. With `--initial`, a separate non-exclusive initiator sends one Give Audio Status (`05 71`) from the TV to the audio system. The monitor receives the reply like any other Report Audio Status. If the request fails or goes unanswered, monitoring continues without a retry.

The Homebrew Channel IPK includes `bin/cecvolume`, a static 32-bit ARM executable. The TV kernel must support 32-bit ARM programs and CEC ioctls. The build checks that the ioctl numbers match the AArch64 probes. A matching number alone does not establish that the driver accepts a 32-bit caller.

Without LG's log, Glasshouse runs `bin/cecvolume --probe` when the helper and device exist. The probe sends nothing and returns `R` for monitoring alone or `Q` when the adapter also supports transmission. Glasshouse checks for a late log or adapter every ten seconds and waits a minute after failure before retrying. A reader that keeps stopping within a minute of its start is tried after a minute three times, then after twice as long each time, up to an hour.

Turn on **Show the sound system's volume** under **Audio**. Glasshouse prefers the LG log, then a paired Sonos, then the monitor. Switch to TV speakers and return to ARC. Before pressing a key, check that a receiver that answers shows its level on the dashboard without opening the volume bar or changing volume or mute. Then test a volume key and mute.

## Deploying from source

For an SSH deployment without the packaged helper, run these commands from the checkout root after deploying the server. Replace `TV` with the TV's address. The temporary filename lets a running reader finish with the old binary. Reopen the Audio tab once Glasshouse detects the helper.

```sh
python3 -m pip install ziglang==0.14.1
python3 native/cecvolume/build.py
ssh root@TV 'mkdir -p /var/lib/tvweb/bin'
scp -O dist/cecvolume root@TV:/var/lib/tvweb/bin/cecvolume.new
ssh root@TV 'cd /var/lib/tvweb/bin && chmod 755 cecvolume.new && mv -f cecvolume.new cecvolume'
```
